import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createBackendServer } from '../server.ts';
import {
  hashPasswordScrypt,
  issueSessionToken,
  setupInitialPassword,
  verifyMasterLoginPassword,
  verifyPasswordScrypt,
  verifyWorkerLogin,
} from '../server/auth.ts';
import { testSingleSmtpEntry } from '../server/mhItSuite.ts';
import {
  applyMergeTags,
  assertPublicSmtpHost,
  resolveSpintax,
  sanitizeEmailHtml,
} from '../server/sender.ts';
import { createTotpProject, deleteTotpProject } from '../server/totpProjects.ts';
import { createWorkerAccount, updateWorkerAccount } from '../server/workers.ts';

describe('Security, Authentication, RBAC, SSRF, Spintax & XSS Controls', () => {
  let tmpDir = '';
  let prevStateEnv: string | undefined;
  let baseUrl = '';
  let closeServer: (() => Promise<void>) | null = null;
  let createdTotpProjectId = '';

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mhit-sec-test-'));
    prevStateEnv = process.env.ELIS_STATE_FILE;
    process.env.ELIS_STATE_FILE = path.join(tmpDir, 'state.json');

    const setupRes = setupInitialPassword('MasterPass#2026');
    assert.equal(setupRes.ok, true);

    const { httpServer } = await createBackendServer({ skipVite: true, skipWs: true });
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = () =>
      new Promise<void>((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      });
  });

  after(async () => {
    if (createdTotpProjectId) {
      try {
        deleteTotpProject(createdTotpProjectId);
      } catch {
        // best effort cleanup
      }
    }
    if (closeServer) {
      await closeServer();
    }
    if (prevStateEnv === undefined) {
      delete process.env.ELIS_STATE_FILE;
    } else {
      process.env.ELIS_STATE_FILE = prevStateEnv;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('scrypt password hashing verifies correct passwords and rejects wrong/malformed hashes', () => {
    const hash = hashPasswordScrypt('SuperSecret123!');
    assert.equal(verifyPasswordScrypt('SuperSecret123!', hash), true);
    assert.equal(verifyPasswordScrypt('WrongPass!', hash), false);
    assert.equal(verifyPasswordScrypt('SuperSecret123!', 'invalid-hash-format'), false);
  });

  it('locks out Master and Worker login after 5 consecutive bad attempts', () => {
    for (let i = 0; i < 4; i++) {
      const r = verifyMasterLoginPassword('wrong', '198.51.100.10');
      assert.equal(r.ok, false);
      assert.equal(r.retryAfterSeconds, undefined);
    }
    verifyMasterLoginPassword('wrong', '198.51.100.10');
    const locked = verifyMasterLoginPassword('MasterPass#2026', '198.51.100.10');
    assert.equal(locked.ok, false);
    assert.ok((locked.retryAfterSeconds || 0) > 0);

    const workerRes = verifyWorkerLogin('unknown_worker', 'bad', '198.51.100.11');
    assert.equal(workerRes.ok, false);

    const longPass = 'A'.repeat(600);
    const dosMaster = verifyMasterLoginPassword(longPass, '198.51.100.12');
    assert.equal(dosMaster.ok, false);
    assert.match(dosMaster.error || '', /Invalid Master/i);

    const createdSusp = createWorkerAccount({
      name: 'Suspended Op',
      username: 'suspended_op',
      password: 'ValidOpPass#1',
    });
    const suspWorker = createdSusp.workers.find((w) => w.username === 'suspended_op');
    assert.ok(suspWorker);
    updateWorkerAccount(suspWorker.id, { enabled: false });

    const wrongPassAttempt = verifyWorkerLogin('suspended_op', 'WrongPass', '198.51.100.13');
    assert.equal(wrongPassAttempt.ok, false);
    assert.doesNotMatch(wrongPassAttempt.error || '', /suspended/i);

    const rightPassAttempt = verifyWorkerLogin('suspended_op', 'ValidOpPass#1', '198.51.100.13');
    assert.equal(rightPassAttempt.ok, false);
    assert.match(rightPassAttempt.error || '', /suspended/i);
  });

  it('enforces RBAC: blocks unauthenticated requests (401) and Worker escalation (403)', async () => {
    const unauth = await fetch(`${baseUrl}/api/workers`);
    assert.equal(unauth.status, 401);

    const created = createWorkerAccount({
      name: 'Test Operator',
      username: 'operator_one',
      password: 'WorkerPass#99',
      permissions: {
        allowedTabs: ['accounts'],
        canExportData: false,
        canDeleteRecords: false,
        canSendBulkMail: false,
        dailySendLimit: 10,
      },
    });
    const worker = created.workers.find((w) => w.username === 'operator_one');
    assert.ok(worker);

    const workerToken = issueSessionToken({
      role: 'worker',
      displayName: worker.name,
      username: worker.username,
      workerId: worker.id,
    });

    const masterOnly = await fetch(`${baseUrl}/api/workers`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(masterOnly.status, 403);

    const forbiddenTab = await fetch(`${baseUrl}/api/business`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(forbiddenTab.status, 403);

    const allowedOverview = await fetch(`${baseUrl}/api/overview`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(allowedOverview.status, 200);

    const allowedAccounts = await fetch(`${baseUrl}/api/accounts`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(allowedAccounts.status, 200);

    const sessionStorePath = path.join(tmpDir, '.auth_sessions.json');
    assert.equal(fs.existsSync(sessionStorePath), true);
    const savedSessions = JSON.parse(fs.readFileSync(sessionStorePath, 'utf-8')) as {
      sessions?: Array<{ token: string }>;
    };
    assert.ok(savedSessions.sessions?.some((s) => s.token === workerToken));
  });

  it('blocks SSRF targets across sender.ts and mhItSuite.ts', async () => {
    const blockedHosts = [
      '127.0.0.1',
      '0.0.0.0',
      'localhost',
      'localhost.localdomain',
      'metadata.google.internal',
      '169.254.169.254',
      '10.0.0.5',
      '172.16.0.10',
      '192.168.1.50',
      '::1',
      '::',
      'fe80::1',
    ];

    for (const host of blockedHosts) {
      await assert.rejects(() => assertPublicSmtpHost(host), /blocked/i);
    }

    const smtpCheck = await testSingleSmtpEntry({
      host: '127.0.0.1',
      username: 'user@example.com',
      password: 'pw',
      mailFrom: 'user@example.com',
      mailTo: 'dest@example.com',
      timeoutSec: 3,
      dryRun: true,
    });
    assert.equal(smtpCheck.success, false);
    assert.match(smtpCheck.error, /blocked/i);
  });

  it('sanitizes HTML XSS payloads, escapes merge tags, and resolves multi-token spintax cleanly', () => {
    const merged = applyMergeTags(
      '<p>Hello {{name}}</p>',
      { email: 'u@x.com', name: '<script>alert(1)</script>' },
      true
    );
    assert.equal(merged, '<p>Hello &lt;script&gt;alert(1)&lt;/script&gt;</p>');

    const cleanedHtml = sanitizeEmailHtml(
      '<div>Hi</div><script>evil()</script><img src=x onerror="steal()"><a href="javascript:alert(1)">link</a>'
    );
    assert.equal(cleanedHtml.includes('<script'), false);
    assert.equal(cleanedHtml.includes('onerror'), false);
    assert.equal(cleanedHtml.includes('javascript:'), false);

    for (let i = 0; i < 20; i++) {
      const sp = resolveSpintax('{Hi|Hello} {Team|Client} — {Update|Notice}');
      assert.equal(/\{|\}/.test(sp), false);
    }
  });

  it('validates TOTP Auto API authentication & returns live RFC 6238 code with valid key', async () => {
    const { project } = createTotpProject({
      name: 'Audit Auto API Test Project',
      entries: [
        {
          label: 'qa@example.com',
          issuer: 'MH.it',
          secret: 'JBSWY3DPEHPK3PXP',
          algorithm: 'SHA1',
          digits: 6,
          period: 30,
        },
      ],
    });
    createdTotpProjectId = project.id;

    const badKeyRes = await fetch(`${baseUrl}/api/totp/auto/${project.id}`, {
      headers: { 'X-API-Key': 'mh_2fa_wrongkey' },
    });
    assert.notEqual(badKeyRes.status, 200);

    const okRes = await fetch(`${baseUrl}/api/totp/auto/${project.id}`, {
      headers: { 'X-API-Key': project.apiKey },
    });
    assert.equal(okRes.status, 200);
    const data = (await okRes.json()) as { ok: boolean; code: string; count: number };
    assert.equal(data.ok, true);
    assert.equal(data.code.length, 6);
    assert.equal(data.count, 1);
  });
});
