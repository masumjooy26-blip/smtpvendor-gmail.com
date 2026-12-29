import crypto from 'crypto';
import type express from 'express';
import fs from 'fs';
import path from 'path';
import { resolveWorkspaceDir } from './core/config.ts';
import {
  type AppModuleTab,
  type WorkerAccount,
  type WorkerPermissions,
  loadState,
  saveState,
} from './store.ts';

export type AuthRole = 'master' | 'worker';

export interface ActiveSessionRecord {
  token: string;
  role: AuthRole;
  displayName: string;
  username: string;
  workerId?: string;
  issuedAt: number;
  expiresAt: number;
}

export interface ResolvedAuthContext {
  role: AuthRole;
  displayName: string;
  username: string;
  workerId?: string;
  avatarImage?: string;
  permissions: WorkerPermissions;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: ResolvedAuthContext;
  }
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const ENV_SESSION_SECRET = process.env.SESSION_SECRET?.trim() || '';

let loadedStorePath = '';
let cachedSessionSecret = ENV_SESSION_SECRET;
const activeSessions = new Map<string, ActiveSessionRecord>();
const failedAttempts = new Map<string, { count: number; lockedUntil: number }>();

function getSessionStorePath(): string {
  const stateFile = process.env.ELIS_STATE_FILE?.trim();
  if (stateFile) {
    return path.join(path.dirname(path.resolve(stateFile)), '.auth_sessions.json');
  }
  return path.join(resolveWorkspaceDir(), '.auth_sessions.json');
}

function ensureSessionsLoaded(): void {
  const storePath = getSessionStorePath();
  if (loadedStorePath === storePath) return;
  loadedStorePath = storePath;
  activeSessions.clear();
  cachedSessionSecret = ENV_SESSION_SECRET;

  try {
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf-8')) as {
        secret?: string;
        sessions?: ActiveSessionRecord[];
      };
      if (!cachedSessionSecret && typeof parsed.secret === 'string' && parsed.secret.length >= 32) {
        cachedSessionSecret = parsed.secret;
      }
      const now = Date.now();
      if (Array.isArray(parsed.sessions)) {
        for (const s of parsed.sessions) {
          if (s && typeof s.token === 'string' && Number.isFinite(s.expiresAt) && s.expiresAt > now) {
            activeSessions.set(s.token, s);
          }
        }
      }
    }
  } catch {
    // ignore corrupt session store and regenerate cleanly
  }

  if (!cachedSessionSecret) {
    cachedSessionSecret = crypto.randomBytes(32).toString('hex');
    persistSessions();
  }
}

function getSigningSecret(): string {
  ensureSessionsLoaded();
  return cachedSessionSecret;
}

function persistSessions(): void {
  const storePath = getSessionStorePath();
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const now = Date.now();
    const valid = Array.from(activeSessions.values()).filter((s) => s.expiresAt > now);
    const payload = JSON.stringify({
      secret: ENV_SESSION_SECRET ? undefined : cachedSessionSecret,
      sessions: valid,
    });
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, payload, { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpPath, storePath);
  } catch {
    // non-fatal if read-only fs
  }
}

function getEnvLoginPassword(): string {
  const raw = process.env.APP_LOGIN_PASSWORD?.trim() || '';
  if (!raw || raw === 'MY_APP_LOGIN_PASSWORD') return '';
  return raw;
}

const MASTER_FULL_PERMISSIONS: WorkerPermissions = {
  allowedTabs: [
    'overview',
    'desktop',
    'files',
    'smtp',
    'accounts',
    'sender',
    'business',
    'mesh',
    'reports',
  ],
  canExportData: true,
  canDeleteRecords: true,
  canSendBulkMail: true,
  dailySendLimit: 100000,
};

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isStoredOverrideActiveForEnv(
  authConfig: { passwordHash: string; overridesEnv?: boolean; overriddenEnvHash?: string } | undefined,
  envPass: string
): boolean {
  if (!authConfig?.passwordHash) return false;
  if (!envPass) return true;
  return Boolean(
    authConfig.overridesEnv &&
      authConfig.overriddenEnvHash &&
      timingSafeCompareStrings(authConfig.overriddenEnvHash, sha256Hex(envPass))
  );
}

export function getAuthConfigurationState(): {
  configured: boolean;
  source: 'env' | 'stored' | 'unclaimed';
} {
  const envPass = getEnvLoginPassword();
  const state = loadState();
  if (isStoredOverrideActiveForEnv(state.authConfig, envPass)) {
    return { configured: true, source: 'stored' };
  }
  if (envPass) {
    return { configured: true, source: 'env' };
  }
  return { configured: false, source: 'unclaimed' };
}

export function setupInitialPassword(password: string): {
  ok: boolean;
  error?: string;
} {
  const envPass = getEnvLoginPassword();
  if (envPass) {
    return { ok: false, error: 'Password is already configured via environment secret.' };
  }
  const state = loadState();
  if (state.authConfig?.passwordHash) {
    return { ok: false, error: 'Master login password is already configured.' };
  }
  const clean = String(password || '');
  if (clean.length < 4 || clean.length > 128) {
    return { ok: false, error: 'Password must be between 4 and 128 characters.' };
  }
  state.authConfig = {
    passwordHash: hashPasswordScrypt(clean),
    updatedAt: new Date().toISOString(),
  };
  saveState(state);
  return { ok: true };
}

function recordAttemptFailure(key: string): number {
  const now = Date.now();
  if (failedAttempts.size > 5000) {
    for (const [k, entry] of failedAttempts.entries()) {
      if (entry.lockedUntil > 0 && entry.lockedUntil <= now) {
        failedAttempts.delete(k);
      }
    }
    if (failedAttempts.size > 5000) {
      const oldestKey = failedAttempts.keys().next().value;
      if (oldestKey) failedAttempts.delete(oldestKey);
    }
  }
  const attempt = failedAttempts.get(key);
  const nextCount = (attempt?.count || 0) + 1;
  const lockedUntil = nextCount >= 5 ? now + 30_000 : 0;
  failedAttempts.set(key, {
    count: nextCount >= 5 ? 0 : nextCount,
    lockedUntil,
  });
  return lockedUntil;
}

export function verifyMasterLoginPassword(
  password: string,
  clientIp = 'local'
): { ok: boolean; error?: string; retryAfterSeconds?: number } {
  const now = Date.now();
  const attempt = failedAttempts.get(`master:${clientIp}`);
  if (attempt && attempt.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((attempt.lockedUntil - now) / 1000);
    return {
      ok: false,
      error: `Too many attempts. Try again in ${retryAfterSeconds}s.`,
      retryAfterSeconds,
    };
  }

  const candidate = String(password || '');
  if (!candidate || candidate.length > 512) {
    recordAttemptFailure(`master:${clientIp}`);
    return { ok: false, error: 'Invalid Master login password.' };
  }
  const envPass = getEnvLoginPassword();
  const state = loadState();
  let matched = false;

  if (isStoredOverrideActiveForEnv(state.authConfig, envPass) && state.authConfig) {
    matched = verifyPasswordScrypt(candidate, state.authConfig.passwordHash);
  } else if (envPass) {
    matched = timingSafeCompareStrings(candidate, envPass);
  } else {
    return { ok: false, error: 'Master login password has not been set up yet.' };
  }

  if (!matched) {
    recordAttemptFailure(`master:${clientIp}`);
    return { ok: false, error: 'Invalid Master login password.' };
  }

  failedAttempts.delete(`master:${clientIp}`);
  return { ok: true };
}

export function verifyWorkerLogin(
  usernameInput: string,
  password: string,
  clientIp = 'local'
): { ok: boolean; worker?: WorkerAccount; error?: string; retryAfterSeconds?: number } {
  const now = Date.now();
  const attempt = failedAttempts.get(`worker:${clientIp}`);
  if (attempt && attempt.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((attempt.lockedUntil - now) / 1000);
    return {
      ok: false,
      error: `Too many attempts. Try again in ${retryAfterSeconds}s.`,
      retryAfterSeconds,
    };
  }

  const username = String(usernameInput || '').trim().toLowerCase();
  const candidatePass = String(password || '');
  if (!username || !candidatePass) {
    return { ok: false, error: 'Worker username and passcode are required.' };
  }
  if (candidatePass.length > 512) {
    recordAttemptFailure(`worker:${clientIp}`);
    return { ok: false, error: 'Invalid worker username or passcode.' };
  }

  const state = loadState();
  const idx = state.workers.findIndex((w) => w.username.toLowerCase() === username);
  if (idx === -1) {
    recordAttemptFailure(`worker:${clientIp}`);
    return { ok: false, error: 'Invalid worker username or passcode.' };
  }

  const worker = state.workers[idx];
  if (!verifyPasswordScrypt(candidatePass, worker.passwordHash)) {
    recordAttemptFailure(`worker:${clientIp}`);
    return { ok: false, error: 'Invalid worker username or passcode.' };
  }

  if (!worker.enabled) {
    return {
      ok: false,
      error: 'Your Worker access is currently suspended by Master Admin.',
    };
  }

  if (worker.expiresAt) {
    const expMs = Date.parse(worker.expiresAt);
    if (Number.isFinite(expMs) && expMs <= now) {
      return { ok: false, error: 'Your Worker access period has expired. Contact Master Admin.' };
    }
  }

  failedAttempts.delete(`worker:${clientIp}`);

  // Update lastLoginAt cleanly
  const nowIso = new Date().toISOString();
  state.workers[idx] = {
    ...worker,
    lastLoginAt: nowIso,
  };
  saveState(state);

  return { ok: true, worker: state.workers[idx] };
}

export function changeStoredPassword(
  currentPassword: string,
  newPassword: string
): { ok: boolean; source?: 'stored'; error?: string } {
  const envPass = getEnvLoginPassword();
  const state = loadState();
  const cleanCurrent = String(currentPassword || '');

  let currentVerified = false;
  if (isStoredOverrideActiveForEnv(state.authConfig, envPass) && state.authConfig) {
    currentVerified = verifyPasswordScrypt(cleanCurrent, state.authConfig.passwordHash);
  } else if (envPass) {
    currentVerified = timingSafeCompareStrings(cleanCurrent, envPass);
  } else {
    return { ok: false, error: 'No Master login password configured yet.' };
  }

  if (!currentVerified) {
    return { ok: false, error: 'Current Master password is incorrect.' };
  }

  const cleanNew = String(newPassword || '');
  if (cleanNew.length < 4 || cleanNew.length > 128) {
    return { ok: false, error: 'New password must be between 4 and 128 characters.' };
  }

  state.authConfig = {
    passwordHash: hashPasswordScrypt(cleanNew),
    updatedAt: new Date().toISOString(),
    ...(envPass
      ? {
          overridesEnv: true,
          overriddenEnvHash: sha256Hex(envPass),
        }
      : {}),
  };
  saveState(state);
  return { ok: true, source: 'stored' };
}

export function issueSessionToken(params: {
  role: AuthRole;
  displayName: string;
  username: string;
  workerId?: string;
}): string {
  const secret = getSigningSecret();
  const jti = crypto.randomBytes(24).toString('hex');
  const issuedAt = Date.now();
  const expiresAt = issuedAt + TOKEN_TTL_MS;
  const payload = `${jti}.${expiresAt}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const token = `${payload}.${sig}`;

  activeSessions.set(token, {
    token,
    role: params.role,
    displayName: params.displayName,
    username: params.username,
    workerId: params.workerId,
    issuedAt,
    expiresAt,
  });

  if (activeSessions.size > 150) {
    const now = Date.now();
    for (const [k, v] of activeSessions.entries()) {
      if (v.expiresAt <= now) {
        activeSessions.delete(k);
      }
    }
    while (activeSessions.size > 2000) {
      const oldestKey = activeSessions.keys().next().value;
      if (!oldestKey) break;
      activeSessions.delete(oldestKey);
    }
  }
  persistSessions();
  return token;
}

export function revokeSessionToken(token: string): void {
  ensureSessionsLoaded();
  if (activeSessions.delete(token)) {
    persistSessions();
  }
}

export function revokeWorkerSessions(workerId: string): number {
  ensureSessionsLoaded();
  let removed = 0;
  for (const [tok, sess] of activeSessions.entries()) {
    if (sess.role === 'worker' && sess.workerId === workerId) {
      activeSessions.delete(tok);
      removed++;
    }
  }
  if (removed > 0) {
    persistSessions();
  }
  return removed;
}

export function getActiveWorkerSessionCounts(): Record<string, number> {
  ensureSessionsLoaded();
  const counts: Record<string, number> = {};
  const now = Date.now();
  for (const [tok, sess] of activeSessions.entries()) {
    if (sess.expiresAt <= now) {
      activeSessions.delete(tok);
      continue;
    }
    if (sess.role === 'worker' && sess.workerId) {
      counts[sess.workerId] = (counts[sess.workerId] || 0) + 1;
    }
  }
  return counts;
}

export function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export function resolveSessionContext(token: string | null): ResolvedAuthContext | null {
  if (!token) return null;
  const secret = getSigningSecret();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [jti, expStr, sig] = parts;
  if (!jti || !expStr || !sig) return null;

  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    if (activeSessions.delete(token)) persistSessions();
    return null;
  }

  const payload = `${jti}.${expStr}`;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');

  try {
    const sigBuf = Buffer.from(sig, 'hex');
    const expBuf = Buffer.from(expectedSig, 'hex');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
  } catch {
    return null;
  }

  const sess = activeSessions.get(token);
  if (!sess || sess.expiresAt <= Date.now()) {
    if (activeSessions.delete(token)) persistSessions();
    return null;
  }

  if (sess.role === 'master') {
    return {
      role: 'master',
      displayName: sess.displayName,
      username: sess.username,
      avatarImage: loadState().branding?.avatarImage,
      permissions: MASTER_FULL_PERMISSIONS,
    };
  }

  // Live check against store so Master suspend / delete / permission edit applies immediately
  const state = loadState();
  const worker = state.workers.find((w) => w.id === sess.workerId);
  if (!worker || !worker.enabled) {
    if (activeSessions.delete(token)) persistSessions();
    return null;
  }
  if (worker.expiresAt) {
    const expMs = Date.parse(worker.expiresAt);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      if (activeSessions.delete(token)) persistSessions();
      return null;
    }
  }

  return {
    role: 'worker',
    displayName: worker.name,
    username: worker.username,
    workerId: worker.id,
    avatarImage: worker.avatarImage || state.branding?.avatarImage,
    permissions: worker.permissions,
  };
}

export function requireAuthMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const publicPaths = new Set([
    '/api/auth/status',
    '/api/auth/setup',
    '/api/auth/login',
    '/api/auth/logout',
  ]);
  const normalizedPath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
  if (publicPaths.has(normalizedPath) || (normalizedPath === '/api/branding' && req.method === 'GET')) {
    next();
    return;
  }

  const token = extractBearerToken(req);
  const ctx = resolveSessionContext(token);
  if (!ctx) {
    res.status(401).json({ error: 'Authentication required. Please log in.' });
    return;
  }
  req.auth = ctx;
  next();
}

export function requireMaster(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!req.auth || req.auth.role !== 'master') {
    res.status(403).json({
      error: 'Master Admin privileges required. Worker accounts cannot access this control.',
    });
    return;
  }
  next();
}

export function requireTabAccess(tab: AppModuleTab) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.auth.role === 'master') {
      next();
      return;
    }
    if (!req.auth.permissions.allowedTabs.includes(tab)) {
      res.status(403).json({
        error: `Access denied: Master Admin has not granted permission for "${tab}".`,
      });
      return;
    }
    next();
  };
}

export function recordWorkerAuditAction(
  auth: ResolvedAuthContext | undefined,
  action: string,
  detail: string
): void {
  if (!auth || auth.role !== 'worker' || !auth.workerId) return;
  const state = loadState();
  const nowIso = new Date().toISOString();
  const wIdx = state.workers.findIndex((w) => w.id === auth.workerId);
  if (wIdx !== -1) {
    state.workers[wIdx] = {
      ...state.workers[wIdx],
      lastActionAt: nowIso,
    };
  }
  state.workerActivity = [
    {
      id: `wact_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      workerId: auth.workerId,
      workerName: auth.displayName,
      username: auth.username,
      action: action.slice(0, 120),
      detail: detail.slice(0, 220),
      timestamp: nowIso,
    },
    ...(state.workerActivity || []),
  ].slice(0, 150);
  saveState(state);
}
