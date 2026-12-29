import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createBackendServer } from '../server.ts';
import {
  changeStoredPassword,
  getAuthConfigurationState,
  issueSessionToken,
  verifyMasterLoginPassword,
} from '../server/auth.ts';
import {
  clampSheetCheckConcurrency,
  createCustomSheet,
  getRemainingRowIdsForJob,
  isGoodStatus,
  resolveSheetTokenMeta,
  type SheetBackgroundJob,
  unlockPublicSheet,
} from '../server/sheets.ts';

describe('Master Password Env Override, Sheet Token Persistence, Checkpoints & Real Problem Classification', () => {
  let tmpDir = '';
  let prevStateEnv: string | undefined;
  let prevLoginPassEnv: string | undefined;
  let baseUrl = '';
  let closeServer: (() => Promise<void>) | null = null;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mhit-upgrade-test-'));
    prevStateEnv = process.env.ELIS_STATE_FILE;
    prevLoginPassEnv = process.env.APP_LOGIN_PASSWORD;
    process.env.ELIS_STATE_FILE = path.join(tmpDir, 'state.json');
    process.env.APP_LOGIN_PASSWORD = 'InitialEnvPassword#2026';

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
    if (closeServer) {
      await closeServer();
    }
    if (prevStateEnv === undefined) {
      delete process.env.ELIS_STATE_FILE;
    } else {
      process.env.ELIS_STATE_FILE = prevStateEnv;
    }
    if (prevLoginPassEnv === undefined) {
      delete process.env.APP_LOGIN_PASSWORD;
    } else {
      process.env.APP_LOGIN_PASSWORD = prevLoginPassEnv;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('allows Master Admin to rotate APP_LOGIN_PASSWORD in-app via /api/auth/change-password and still respects a future env secret change', async () => {
    const beforeState = getAuthConfigurationState();
    assert.equal(beforeState.configured, true);
    assert.equal(beforeState.source, 'env');

    const initCheck = verifyMasterLoginPassword('InitialEnvPassword#2026', '198.51.100.40');
    assert.equal(initCheck.ok, true);

    const token = issueSessionToken({
      role: 'master',
      displayName: 'Master Admin',
      username: 'admin',
    });

    const changeRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        currentPassword: 'InitialEnvPassword#2026',
        newPassword: 'UpdatedMasterPass#2026',
      }),
    });
    assert.equal(changeRes.status, 200);
    const changeBody = (await changeRes.json()) as { updated?: boolean; source?: string };
    assert.equal(changeBody.updated, true);
    assert.equal(changeBody.source, 'stored');

    // Old env password no longer accepted while override is active
    const oldAttempt = verifyMasterLoginPassword('InitialEnvPassword#2026', '198.51.100.41');
    assert.equal(oldAttempt.ok, false);

    // Updated password works through HTTP login route
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'UpdatedMasterPass#2026' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as { authenticated?: boolean; token?: string };
    assert.equal(loginData.authenticated, true);
    assert.ok(loginData.token);

    // If APP_LOGIN_PASSWORD env var is changed to a brand new secret, the new env secret overrides cleanly
    process.env.APP_LOGIN_PASSWORD = 'NewEnvSecretOverride#2027';
    assert.equal(getAuthConfigurationState().source, 'env');
    assert.equal(verifyMasterLoginPassword('NewEnvSecretOverride#2027', '198.51.100.42').ok, true);

    // Direct helper can also rotate the new env secret cleanly
    const directRotate = changeStoredPassword('NewEnvSecretOverride#2027', 'FinalRotatedPass#2027');
    assert.equal(directRotate.ok, true);
    assert.equal(verifyMasterLoginPassword('FinalRotatedPass#2027', '198.51.100.43').ok, true);
  });

  it('persists public sheet unlock tokens on disk and handles check-status / check-captcha / check-stop APIs', async () => {
    const created = createCustomSheet({
      title: 'Reload & CAPTCHA Test Sheet',
      password: 'SheetPass#88',
      allowEdit: true,
      allowCheck: true,
      rows: [
        { email: 'acc1@gmail.com', password: 'pw1', recoveryEmail: 'rec1@gmail.com' },
        { email: 'acc2@gmail.com', password: 'pw2', recoveryEmail: 'rec2@gmail.com' },
      ],
    });

    const unlocked = unlockPublicSheet(created.id, 'SheetPass#88', '198.51.100.50');
    assert.equal(unlocked.ok, true);
    assert.ok(unlocked.sheetToken);

    const tokenStorePath = path.join(tmpDir, '.sheet_tokens.json');
    assert.equal(fs.existsSync(tokenStorePath), true);
    const tokenPayload = JSON.parse(fs.readFileSync(tokenStorePath, 'utf-8')) as {
      tokens?: Record<string, { sheetId: string }>;
    };
    assert.equal(tokenPayload.tokens?.[unlocked.sheetToken!]?.sheetId, created.id);

    // Verify token works across HTTP routes (surviving browser reload)
    const rowsRes = await fetch(`${baseUrl}/api/sheets/public/${created.id}/rows`, {
      headers: { Authorization: `Bearer ${unlocked.sheetToken}` },
    });
    assert.equal(rowsRes.status, 200);

    const statusRes = await fetch(`${baseUrl}/api/sheets/public/${created.id}/check-status`, {
      headers: { Authorization: `Bearer ${unlocked.sheetToken}` },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { ok: boolean; job: SheetBackgroundJob | null };
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.job, null);

    // CAPTCHA submit without pending prompt returns 400 honestly
    const captchaRes = await fetch(`${baseUrl}/api/sheets/public/${created.id}/check-captcha`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${unlocked.sheetToken}`,
      },
      body: JSON.stringify({ action: 'submit', captchaText: 'ABCDE' }),
    });
    assert.equal(captchaRes.status, 400);

    // CAPTCHA refresh action is accepted by schema validation and returns 400 when no active prompt
    const refreshRes = await fetch(`${baseUrl}/api/sheets/public/${created.id}/check-captcha`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${unlocked.sheetToken}`,
      },
      body: JSON.stringify({ action: 'refresh' }),
    });
    assert.equal(refreshRes.status, 400);
    const refreshJson = (await refreshRes.json()) as { error?: string };
    assert.match(refreshJson.error || '', /No active CAPTCHA prompt/i);

    const stopRes = await fetch(`${baseUrl}/api/sheets/public/${created.id}/check-stop`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${unlocked.sheetToken}` },
    });
    assert.equal(stopRes.status, 200);
    assert.equal(resolveSheetTokenMeta(unlocked.sheetToken!, created.id).valid, true);
  });

  it('classifies real statuses honestly and calculates exact remaining checkpoint rows for resume', () => {
    assert.equal(isGoodStatus('GOOD (PW + 2FA OK)'), true);
    assert.equal(isGoodStatus('GOOD · PW CHANGED'), true);
    assert.equal(isGoodStatus('GOOD · PW + 2FA UPDATED'), true);
    assert.equal(isGoodStatus('GOOD · 2FA ADDED'), true);
    assert.equal(isGoodStatus('PW OK (2FA NOT ASKED)'), true);

    assert.equal(isGoodStatus('PW OK · 2FA SETUP BLOCKED'), false);
    assert.equal(isGoodStatus('PW OK · PW CHANGE BLOCKED'), false);
    assert.equal(isGoodStatus('PW OK · CAPTCHA REQUIRED'), false);
    assert.equal(isGoodStatus('CAPTCHA SKIPPED'), false);
    assert.equal(isGoodStatus('VERIFY REQUIRED'), false);
    assert.equal(isGoodStatus('WRONG PASSWORD'), false);
    assert.equal(isGoodStatus('PHONE VERIFICATION'), false);
    assert.equal(isGoodStatus('DISABLED (BAD)'), false);

    const job: SheetBackgroundJob = {
      jobId: 'sjob_test_1',
      sheetId: 'sh_1',
      status: 'running',
      checkMode: 'check_and_update',
      concurrency: 2,
      autoGenerateNewPassword: true,
      autoSetup2fa: true,
      targetRowIds: ['r1', 'r2', 'r3', 'r4'],
      completedRowIds: ['r1', 'r2'],
      captchaRowIds: ['r2'],
      failedRowIds: ['r2'],
      activeEmails: ['r3@gmail.com'],
      captchaQueueCount: 0,
      total: 4,
      done: 2,
      goodCount: 1,
      issueCount: 1,
      currentRowId: 'r3',
      currentEmail: 'r3@gmail.com',
      currentStage: 'Paused',
      bypassPaused: false,
      clientIp: 'local',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    assert.deepEqual(getRemainingRowIdsForJob(job), ['r3', 'r4']);

    assert.equal(clampSheetCheckConcurrency(undefined), 2);
    assert.equal(clampSheetCheckConcurrency(0), 2);
    assert.equal(clampSheetCheckConcurrency(1), 1);
    assert.equal(clampSheetCheckConcurrency(3), 3);
    assert.equal(clampSheetCheckConcurrency(99), 4);
  });
});
