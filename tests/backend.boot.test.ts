import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { createBackendServer, parseCliNetworkFlags } from '../server.ts';
import { generateTotpFromBase32 } from '../server/accountSecurity.ts';
import { loadAppConfig, resolveWritableDirectory } from '../server/core/config.ts';
import { createStructuredLogger, redactSensitiveMeta } from '../server/core/logger.ts';
import { isPlaywrightBrowserReady } from '../server/gmailBrowser.ts';

describe('1. Configuration & Environment Management', () => {
  it('loads valid defaults and validates port/env values', () => {
    const cfg = loadAppConfig({ NODE_ENV: 'production', PORT: '4100', LOG_LEVEL: 'debug', LOG_FORMAT: 'json' });
    assert.equal(cfg.nodeEnv, 'production');
    assert.equal(cfg.port, 4100);
    assert.equal(cfg.logLevel, 'debug');
    assert.equal(cfg.logFormat, 'json');
    assert.equal(cfg.enableAutoResume, true);
  });

  it('rejects invalid PORT outside 0-65535 and trims whitespace GEMINI_API_KEY', () => {
    assert.throws(() => loadAppConfig({ PORT: '99999' }), /Invalid PORT/);
    assert.equal(loadAppConfig({ GEMINI_API_KEY: '   ' }).hasGeminiApiKey, false);
  });

  it('sanitizes invalid MAX_JSON_BODY_LIMIT values instead of crashing express.json()', () => {
    assert.equal(loadAppConfig({ MAX_JSON_BODY_LIMIT: 'rendom' }).maxJsonBodyLimit, '50mb');
    assert.equal(loadAppConfig({ MAX_JSON_BODY_LIMIT: '0' }).maxJsonBodyLimit, '50mb');
    assert.equal(loadAppConfig({ MAX_JSON_BODY_LIMIT: '-10mb' }).maxJsonBodyLimit, '50mb');
    assert.equal(loadAppConfig({ MAX_JSON_BODY_LIMIT: ' 25 MB ' }).maxJsonBodyLimit, '25mb');
    assert.equal(loadAppConfig({ MAX_JSON_BODY_LIMIT: '1048576' }).maxJsonBodyLimit, '1048576b');
  });

  it('parses CLI --port and --host flags accurately', () => {
    assert.deepEqual(parseCliNetworkFlags(['--port', '8080', '--host', '127.0.0.1']), {
      port: 8080,
      host: '127.0.0.1',
    });
    assert.deepEqual(parseCliNetworkFlags(['--port=3005', '--host=0.0.0.0']), {
      port: 3005,
      host: '0.0.0.0',
    });
    assert.deepEqual(parseCliNetworkFlags(['--port', 'invalid']), {});
  });

  it('falls back to 0.0.0.0 when external domain names are passed in HOST', () => {
    assert.equal(loadAppConfig({ HOST: 'smtp.gmail.com' }).host, '0.0.0.0');
    assert.equal(loadAppConfig({ HOST: '127.0.0.1' }).host, '127.0.0.1');
  });

  it('falls back to a writable temporary directory when preferred data/workspace dir is not writable', () => {
    const blockedPath = path.join('/dev/null', 'unwritable_dir');
    const resolved = resolveWritableDirectory(blockedPath, 'test_fallback');
    assert.notEqual(resolved, path.resolve(blockedPath));
    assert.equal(fs.existsSync(resolved), true);
  });

  it('sanitizes invalid WORKSPACE_DIR, LOG_DIR, and SHUTDOWN_TIMEOUT_MS sentinel values', () => {
    const cfg = loadAppConfig({
      WORKSPACE_DIR: 'rendom',
      LOG_DIR: 'null',
      SHUTDOWN_TIMEOUT_MS: 'rendom',
    });
    assert.equal(cfg.shutdownTimeoutMs, 3500);
    assert.notEqual(path.basename(cfg.workspaceDir), 'rendom');
    assert.notEqual(path.basename(cfg.logDir), 'null');

    const numericWsCfg = loadAppConfig({
      WORKSPACE_DIR: '123456',
      SHUTDOWN_TIMEOUT_MS: '12000',
    });
    assert.equal(numericWsCfg.shutdownTimeoutMs, 12000);
    assert.notEqual(path.basename(numericWsCfg.workspaceDir), '123456');
  });
});

describe('2. Structured Logging System', () => {
  it('redacts sensitive secrets, bearer tokens, API keys, circular refs, and Errors safely', () => {
    const circ: Record<string, unknown> = {
      apiKey: 'mh_2fa_secret123',
      password: 'my-secret-password',
      note: 'Calling Authorization Bearer abc+def/ghi= with mh_2fa_998877 and AIzaSyAbCdEfGhIjKlMnOpQrStUv',
      err: new Error('fail with ?key=secretval'),
      at: new Date('2026-12-14T00:00:00.000Z'),
    };
    circ.self = circ;

    const redacted = redactSensitiveMeta(circ) as Record<string, unknown>;

    assert.equal(redacted.apiKey, '[REDACTED]');
    assert.equal(redacted.password, '[REDACTED]');
    assert.equal(redacted.self, '[Circular]');
    assert.equal(redacted.at, '2026-12-14T00:00:00.000Z');
    assert.match(String(redacted.note), /Bearer \[REDACTED\]/);
    assert.match(String(redacted.note), /mh_2fa_\[REDACTED\]/);
    assert.match(String(redacted.note), /AIza\[REDACTED\]/);
    assert.match(String((redacted.err as Record<string, unknown>).message), /\?key=\[REDACTED\]/);
  });

  it('filters log levels and writes structured JSON lines to log directory', async () => {
    const tmpLogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mhit-logs-'));
    const testLogger = createStructuredLogger({
      level: 'warn',
      format: 'json',
      logDir: tmpLogDir,
      writeToFile: true,
    });

    const skippedInfo = testLogger.info('test', 'should be filtered out');
    assert.equal(skippedInfo, null);

    const loggedWarn = testLogger.warn('boot', 'warn message check', { token: 'secret-token' });
    assert.ok(loggedWarn);
    assert.equal(loggedWarn.level, 'warn');
    assert.equal(loggedWarn.meta?.token, '[REDACTED]');

    await new Promise((r) => setTimeout(r, 80));
    const logPath = testLogger.getLogFilePath();
    assert.equal(fs.existsSync(logPath), true);
    const content = fs.readFileSync(logPath, 'utf-8');
    assert.match(content, /"scope":"boot"/);
    fs.rmSync(tmpLogDir, { recursive: true, force: true });
  });
});

describe('3. Backend Server Boot & Core HTTP Routes', () => {
  let baseUrl = '';
  let closeServer: (() => Promise<void>) | null = null;

  before(async () => {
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
  });

  it('GET /healthz and GET /api/health respond 200 without auth for Cloud Run probes and include security headers', async () => {
    const hz = await fetch(`${baseUrl}/healthz`);
    assert.equal(hz.status, 200);
    assert.equal(hz.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(hz.headers.get('x-powered-by'), null);
    const hzData = (await hz.json()) as { ok: boolean; status: string };
    assert.equal(hzData.ok, true);
    assert.equal(hzData.status, 'healthy');

    const apiHealth = await fetch(`${baseUrl}/api/health`);
    assert.equal(apiHealth.status, 200);
    const apiData = (await apiHealth.json()) as { ok: boolean; status: string };
    assert.equal(apiData.ok, true);
    assert.equal(apiData.status, 'healthy');
  });

  it('GET /api/reliability/health boots cleanly and returns 200 JSON', async () => {
    const res = await fetch(`${baseUrl}/api/reliability/health`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as { status: string; uptimeSec: number };
    assert.equal(data.status, 'ok');
    assert.equal(typeof data.uptimeSec, 'number');
  });

  it('GET /api/branding returns public branding configuration', async () => {
    const res = await fetch(`${baseUrl}/api/branding`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as { branding?: { brandTitle?: string } };
    assert.ok(data.branding?.brandTitle);
  });

  it('GET /api/auth/status responds with auth state and allows https://mh-it-solution.ai.studio CORS origin', async () => {
    const res = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Origin: 'https://mh-it-solution.ai.studio' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://mh-it-solution.ai.studio');
    const data = (await res.json()) as { configured: boolean; authenticated: boolean };
    assert.equal(typeof data.configured, 'boolean');
    assert.equal(data.authenticated, false);
    assert.equal(typeof isPlaywrightBrowserReady(), 'boolean');
  });

  it('GET /api/totp/auto/:projectId enforces API key check (401 when missing)', async () => {
    const res = await fetch(`${baseUrl}/api/totp/auto/demo_project`);
    assert.equal(res.status, 401);
    const data = (await res.json()) as { ok: boolean; error: string };
    assert.equal(data.ok, false);
    assert.match(data.error, /Missing API Key/i);
  });

  it('RFC 6238 server generator supports SHA1/SHA256/SHA512 and otpauth:// URIs', () => {
    const totp = generateTotpFromBase32(
      'otpauth://totp/MH.it:admin@example.com?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=8&period=30'
    );
    assert.equal(totp.algorithm, 'SHA256');
    assert.equal(totp.digits, 8);
    assert.equal(totp.code.length, 8);
    assert.equal(totp.previousCode.length, 8);
    assert.equal(totp.nextCode.length, 8);
  });

  it('boots cleanly in NODE_ENV=production via native node server.ts entrypoint and serves /, /healthz, and /api/auth/status', async () => {
    const freePort = await new Promise<number>((resolve, reject) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => {
        const addr = s.address() as AddressInfo;
        const port = addr.port;
        s.close((err) => (err ? reject(err) : resolve(port)));
      });
      s.on('error', reject);
    });

    const child = spawn(process.execPath, ['server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(freePort),
        HOST: '127.0.0.1',
        ENABLE_AUTO_RESUME: 'false',
        LOG_FORMAT: 'json',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    child.stdout?.on('data', (chunk) => {
      stdoutBuf += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      stderrBuf += chunk.toString();
    });

    try {
      const deadline = Date.now() + 12000;
      let booted = false;
      while (Date.now() < deadline) {
        if (child.exitCode !== null) {
          throw new Error(`Production server exited prematurely (${child.exitCode}): ${stderrBuf || stdoutBuf}`);
        }
        try {
          const probe = await fetch(`http://127.0.0.1:${freePort}/healthz`);
          if (probe.status === 200) {
            booted = true;
            break;
          }
        } catch {
          // still starting
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.equal(booted, true, `Timed out waiting for production boot. stdout=${stdoutBuf} stderr=${stderrBuf}`);

      const rootRes = await fetch(`http://127.0.0.1:${freePort}/`);
      assert.equal(rootRes.status, 200);
      const authRes = await fetch(`http://127.0.0.1:${freePort}/api/auth/status`);
      assert.equal(authRes.status, 200);
    } finally {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 2500);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  });
});
