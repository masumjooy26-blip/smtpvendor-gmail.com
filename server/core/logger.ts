import type express from 'express';
import fs from 'fs';
import path from 'path';
import { appConfig, type LogFormat, type LogLevel } from './config.ts';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface LogRecord {
  timestamp: string;
  level: LogLevel;
  scope: string;
  message: string;
  meta?: Record<string, unknown>;
}

const SENSITIVE_KEY_RE =
  /(password|secret|apiKey|api_key|token|authorization|appPassword|totpSecret|cookie|private_?key|credential|passphrase|smtp_?pass)/i;

export function redactSensitiveMeta(input: unknown, seen = new WeakSet<object>()): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'bigint') return input.toString();
  if (typeof input === 'string') {
    return input
      .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, '$1[REDACTED]')
      .replace(/(mh_2fa_)[A-Za-z0-9_-]+/gi, '$1[REDACTED]')
      .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza[REDACTED]')
      .replace(/([?&](?:api_key|key|token|access_token|password|secret)=)[^&\s]+/gi, '$1[REDACTED]');
  }
  if (input instanceof Date) {
    return input.toISOString();
  }
  if (input instanceof Error) {
    return {
      name: input.name,
      message: String(redactSensitiveMeta(input.message, seen)),
    };
  }
  if (Array.isArray(input)) {
    if (seen.has(input)) return '[Circular]';
    seen.add(input);
    return input.map((item) => redactSensitiveMeta(item, seen));
  }
  if (typeof input === 'object') {
    if (seen.has(input)) return '[Circular]';
    seen.add(input);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveMeta(v, seen);
      }
    }
    return out;
  }
  return input;
}

class StructuredLogger {
  private level: LogLevel;
  private format: LogFormat;
  private logDir: string;
  private writeToFile: boolean;

  constructor(options?: {
    level?: LogLevel;
    format?: LogFormat;
    logDir?: string;
    writeToFile?: boolean;
  }) {
    this.level = options?.level ?? appConfig.logLevel;
    this.format = options?.format ?? appConfig.logFormat;
    this.logDir = options?.logDir ?? appConfig.logDir;
    this.writeToFile = options?.writeToFile ?? appConfig.nodeEnv !== 'test';
  }

  public configure(options: {
    level?: LogLevel;
    format?: LogFormat;
    logDir?: string;
    writeToFile?: boolean;
  }): void {
    if (options.level) this.level = options.level;
    if (options.format) this.format = options.format;
    if (options.logDir) this.logDir = options.logDir;
    if (typeof options.writeToFile === 'boolean') this.writeToFile = options.writeToFile;
  }

  public getLogFilePath(date = new Date()): string {
    const dayTag = date.toISOString().slice(0, 10).replace(/-/g, '');
    return path.join(this.logDir, `backend-${dayTag}.log`);
  }

  private formatLine(record: LogRecord): string {
    if (this.format === 'json') {
      const severity =
        record.level === 'error'
          ? 'ERROR'
          : record.level === 'warn'
            ? 'WARNING'
            : record.level === 'debug'
              ? 'DEBUG'
              : 'INFO';
      return JSON.stringify({ severity, ...record });
    }
    const metaStr =
      record.meta && Object.keys(record.meta).length > 0 ? ` ${JSON.stringify(record.meta)}` : '';
    return `[${record.timestamp}] [${record.level.toUpperCase()}] [${record.scope}] ${record.message}${metaStr}`;
  }

  public log(level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>): LogRecord | null {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.level]) {
      return null;
    }

    const record: LogRecord = {
      timestamp: new Date().toISOString(),
      level,
      scope,
      message: String(redactSensitiveMeta(message)),
      ...(meta ? { meta: redactSensitiveMeta(meta) as Record<string, unknown> } : {}),
    };

    const line = this.formatLine(record);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }

    if (this.writeToFile) {
      try {
        fs.mkdirSync(this.logDir, { recursive: true });
        fs.appendFile(this.getLogFilePath(), line + '\n', 'utf-8', () => {
          // non-blocking async log append
        });
      } catch {
        // non-fatal file log error
      }
    }

    return record;
  }

  public debug(scope: string, message: string, meta?: Record<string, unknown>): LogRecord | null {
    return this.log('debug', scope, message, meta);
  }

  public info(scope: string, message: string, meta?: Record<string, unknown>): LogRecord | null {
    return this.log('info', scope, message, meta);
  }

  public warn(scope: string, message: string, meta?: Record<string, unknown>): LogRecord | null {
    return this.log('warn', scope, message, meta);
  }

  public error(scope: string, message: string, meta?: Record<string, unknown>): LogRecord | null {
    return this.log('error', scope, message, meta);
  }
}

export const logger = new StructuredLogger();

export function createStructuredLogger(options?: {
  level?: LogLevel;
  format?: LogFormat;
  logDir?: string;
  writeToFile?: boolean;
}): StructuredLogger {
  return new StructuredLogger(options);
}

export function requestLoggerMiddleware(): express.RequestHandler {
  return (req, res, next) => {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const status = res.statusCode;
      const lvl: LogLevel = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
      logger.log(lvl, 'http', `${req.method} ${req.path} -> ${status}`, {
        status,
        durationMs: Number(durationMs.toFixed(1)),
      });
    });
    next();
  };
}
