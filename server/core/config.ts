import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export type NodeEnvMode = 'development' | 'production' | 'test';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFormat = 'pretty' | 'json';

export interface AppConfig {
  nodeEnv: NodeEnvMode;
  port: number;
  host: string;
  logLevel: LogLevel;
  logFormat: LogFormat;
  workspaceDir: string;
  logDir: string;
  maxJsonBodyLimit: string;
  enableAutoResume: boolean;
  shutdownTimeoutMs: number;
  appUrl: string;
  hasGeminiApiKey: boolean;
  hasAppLoginPassword: boolean;
}

const resolvedDirCache = new Map<string, string>();

export function resolveWritableDirectory(preferredDir: string, tmpFallbackName: string): string {
  const absPreferred = path.resolve(preferredDir);
  const cacheKey = `${absPreferred}::${tmpFallbackName}`;
  const cached = resolvedDirCache.get(cacheKey);
  if (cached) return cached;

  try {
    fs.mkdirSync(absPreferred, { recursive: true });
    const probeFile = path.join(
      absPreferred,
      `.write_probe_${process.pid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
    );
    fs.writeFileSync(probeFile, '1', 'utf-8');
    fs.unlinkSync(probeFile);
    resolvedDirCache.set(cacheKey, absPreferred);
    return absPreferred;
  } catch (err) {
    const uidTag = typeof process.getuid === 'function' ? String(process.getuid()) : 'app';
    const tmpFallback = path.join(os.tmpdir(), `mit_control_center_${uidTag}`, tmpFallbackName);
    try {
      fs.mkdirSync(tmpFallback, { recursive: true });
    } catch {
      // ignore if os.tmpdir() fails
    }
    console.warn(
      `[config] Directory "${absPreferred}" is not writable (${err instanceof Error ? err.message : String(err)}), falling back to "${tmpFallback}".`
    );
    resolvedDirCache.set(cacheKey, tmpFallback);
    return tmpFallback;
  }
}

function parseNodeEnv(raw?: string): NodeEnvMode {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'production') return 'production';
  if (val === 'test') return 'test';
  return 'development';
}

function parseLogLevel(raw?: string, nodeEnv?: NodeEnvMode): LogLevel {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'debug' || val === 'info' || val === 'warn' || val === 'error') {
    return val;
  }
  return nodeEnv === 'test' ? 'warn' : 'info';
}

function parseLogFormat(raw?: string, nodeEnv?: NodeEnvMode): LogFormat {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'json' || val === 'pretty') return val;
  return nodeEnv === 'production' ? 'json' : 'pretty';
}

function parsePort(raw?: string): number {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return 3000;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    throw new Error(`Invalid PORT value "${raw}". Expected integer between 0 and 65535.`);
  }
  return n;
}

function parseBoolean(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw === '') return defaultValue;
  const low = raw.trim().toLowerCase();
  if (low === 'true' || low === '1' || low === 'yes') return true;
  if (low === 'false' || low === '0' || low === 'no') return false;
  return defaultValue;
}

function parseByteSizeLimit(raw: string | undefined, fallback = '50mb'): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return fallback;
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb|pb)?$/i);
  if (match) {
    const num = Number(match[1]);
    if (Number.isFinite(num) && num > 0) {
      const unit = (match[2] || 'b').toLowerCase();
      return `${match[1]}${unit}`;
    }
  }
  console.warn(`[config] Invalid MAX_JSON_BODY_LIMIT "${trimmed}", falling back to "${fallback}".`);
  return fallback;
}

function parseHost(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '0.0.0.0';
  if (
    trimmed === '0.0.0.0' ||
    trimmed === '127.0.0.1' ||
    trimmed === 'localhost' ||
    trimmed === '::' ||
    trimmed === '::1' ||
    /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(trimmed) ||
    /^\[?[0-9a-fA-F:]+\]?$/.test(trimmed)
  ) {
    return trimmed;
  }
  console.warn(`[config] Invalid or external HOST "${trimmed}", falling back to "0.0.0.0".`);
  return '0.0.0.0';
}

const INVALID_DIR_SENTINEL_RE = /^(rendom|random|null|undefined|none|nil|true|false|nan|\d+)$/i;

export function sanitizeDirectoryEnv(
  raw: string | undefined,
  envName: string,
  defaultPath: string
): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return defaultPath;
  if (INVALID_DIR_SENTINEL_RE.test(trimmed) || /[\x00-\x1f]/.test(trimmed)) {
    console.warn(`[config] Invalid ${envName} "${trimmed}", falling back to "${defaultPath}".`);
    return defaultPath;
  }
  return path.resolve(trimmed);
}

export function resolveWorkspaceDir(env: NodeJS.ProcessEnv = process.env): string {
  const defaultWorkspace = path.join(process.cwd(), 'elis_workspace');
  const preferredWorkspace = sanitizeDirectoryEnv(env.WORKSPACE_DIR, 'WORKSPACE_DIR', defaultWorkspace);
  return resolveWritableDirectory(preferredWorkspace, 'elis_workspace');
}

function parseShutdownTimeoutMs(raw?: string): number {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return 3500;
  const parsed = Number(trimmed);
  if (Number.isFinite(parsed) && parsed >= 500 && parsed <= 30000) {
    return Math.floor(parsed);
  }
  console.warn(`[config] Invalid SHUTDOWN_TIMEOUT_MS "${trimmed}", falling back to 3500ms.`);
  return 3500;
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = parseNodeEnv(env.NODE_ENV);
  const port = parsePort(env.PORT);
  const host = parseHost(env.HOST);
  const workspaceDir = resolveWorkspaceDir(env);
  const preferredLogDir = sanitizeDirectoryEnv(env.LOG_DIR, 'LOG_DIR', path.join(workspaceDir, 'logs'));
  const logDir = resolveWritableDirectory(preferredLogDir, 'logs');
  const shutdownTimeoutMs = parseShutdownTimeoutMs(env.SHUTDOWN_TIMEOUT_MS);

  const geminiKey = String(env.GEMINI_API_KEY || '').trim();
  const rawAppUrl = env.APP_URL?.trim();
  return {
    nodeEnv,
    port,
    host,
    logLevel: parseLogLevel(env.LOG_LEVEL, nodeEnv),
    logFormat: parseLogFormat(env.LOG_FORMAT, nodeEnv),
    workspaceDir,
    logDir,
    maxJsonBodyLimit: parseByteSizeLimit(env.MAX_JSON_BODY_LIMIT, '50mb'),
    enableAutoResume: parseBoolean(env.ENABLE_AUTO_RESUME, true),
    shutdownTimeoutMs,
    appUrl: rawAppUrl || `http://localhost:${port || 3000}`,
    hasGeminiApiKey: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
    hasAppLoginPassword: Boolean(env.APP_LOGIN_PASSWORD && env.APP_LOGIN_PASSWORD.trim()),
  };
}

export const appConfig: AppConfig = loadAppConfig();
