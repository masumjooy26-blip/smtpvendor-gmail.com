import AdmZip from 'adm-zip';
import crypto from 'crypto';
import { parse as parseCsvSync } from 'csv-parse/sync';
import dns from 'dns/promises';
import fs from 'fs';
import { type Browser } from 'playwright-core';
import {
  checkGmailAccountWithBrowser,
  launchGmailBrowser,
} from './gmailBrowser.ts';
import { testSmtpAuthentication } from './smtp.ts';
import { type AccountSecurityProfile, addHistoryLog, loadState, saveState } from './store.ts';
import { resolveSafePath } from './workspace.ts';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type TotpHashAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

function decodeBase32(rawSecret: string): Buffer {
  const cleaned = rawSecret.toUpperCase().replace(/[\s\-=]+/g, '');
  if (!cleaned) {
    throw new Error('Base32 2FA secret key cannot be empty.');
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error('Invalid Base32 2FA secret key. Use A-Z and 2-7 characters only.');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  if (bytes.length === 0) {
    throw new Error('Base32 2FA secret key is too short.');
  }
  return Buffer.from(bytes);
}

function normalizeTotpAlgorithmServer(raw?: string): TotpHashAlgorithm {
  const up = String(raw || 'SHA1').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (up === 'SHA256') return 'SHA256';
  if (up === 'SHA512') return 'SHA512';
  return 'SHA1';
}

function hotpServerAtCounter(
  key: Buffer,
  counter: number,
  digits: 6 | 7 | 8,
  algorithm: TotpHashAlgorithm
): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const nodeAlgo = algorithm === 'SHA256' ? 'sha256' : algorithm === 'SHA512' ? 'sha512' : 'sha1';
  const hmac = crypto.createHmac(nodeAlgo, key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(binary % Math.pow(10, digits)).padStart(digits, '0');
}

export function generateTotpFromBase32(
  secretOrUri: string,
  stepSeconds = 30,
  digitsInput = 6,
  algorithmInput: TotpHashAlgorithm = 'SHA1'
): {
  code: string;
  previousCode: string;
  nextCode: string;
  secondsRemaining: number;
  periodSeconds: number;
  algorithm: TotpHashAlgorithm;
  digits: 6 | 7 | 8;
  epochSeconds: number;
  parsedLabel?: string;
  parsedIssuer?: string;
} {
  let effectiveSecret = String(secretOrUri || '').trim();
  let effectiveStep = Math.min(300, Math.max(5, Math.floor(Number(stepSeconds) || 30)));
  let effectiveDigits: 6 | 7 | 8 = digitsInput === 7 ? 7 : digitsInput === 8 ? 8 : 6;
  let effectiveAlgo = normalizeTotpAlgorithmServer(algorithmInput);
  let parsedLabel: string | undefined;
  let parsedIssuer: string | undefined;

  if (effectiveSecret.toLowerCase().startsWith('otpauth://')) {
    try {
      const parsed = new URL(effectiveSecret);
      const uriSecret = parsed.searchParams.get('secret') || '';
      if (!uriSecret.trim()) throw new Error('otpauth:// URI is missing ?secret=');
      effectiveSecret = uriSecret;
      const uriAlgo = parsed.searchParams.get('algorithm');
      const uriDigits = Number(parsed.searchParams.get('digits'));
      const uriPeriod = Number(parsed.searchParams.get('period'));
      if (uriAlgo) effectiveAlgo = normalizeTotpAlgorithmServer(uriAlgo);
      if (uriDigits === 7 || uriDigits === 8 || uriDigits === 6) effectiveDigits = uriDigits;
      if (Number.isFinite(uriPeriod) && uriPeriod >= 5 && uriPeriod <= 300) {
        effectiveStep = Math.floor(uriPeriod);
      }
      const rawPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
      parsedIssuer = parsed.searchParams.get('issuer') || undefined;
      if (rawPath.includes(':')) {
        const [iss, lbl] = rawPath.split(':', 2);
        if (!parsedIssuer && iss) parsedIssuer = iss.trim();
        parsedLabel = lbl?.trim() || rawPath;
      } else if (rawPath) {
        parsedLabel = rawPath;
      }
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Invalid otpauth:// URI');
    }
  }

  const key = decodeBase32(effectiveSecret);
  const epochSeconds = Math.floor(Date.now() / 1000);
  const counter = Math.floor(epochSeconds / effectiveStep);
  const secondsRemaining = effectiveStep - (epochSeconds % effectiveStep);

  return {
    code: hotpServerAtCounter(key, counter, effectiveDigits, effectiveAlgo),
    previousCode: hotpServerAtCounter(key, Math.max(0, counter - 1), effectiveDigits, effectiveAlgo),
    nextCode: hotpServerAtCounter(key, counter + 1, effectiveDigits, effectiveAlgo),
    secondsRemaining,
    periodSeconds: effectiveStep,
    algorithm: effectiveAlgo,
    digits: effectiveDigits,
    epochSeconds,
    parsedLabel,
    parsedIssuer,
  };
}

export function generateStrongPassword(
  requestedLength = 20,
  includeSymbols = true
): { password: string; length: number; entropyBits: number; includeSymbols: boolean } {
  const length = Math.min(64, Math.max(12, Math.floor(Number(requestedLength) || 20)));
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_=+?';

  const sets = includeSymbols ? [lower, upper, digits, symbols] : [lower, upper, digits];
  const fullPool = sets.join('');
  const chars: string[] = [];

  for (const set of sets) {
    chars.push(set[crypto.randomInt(0, set.length)]);
  }
  while (chars.length < length) {
    chars.push(fullPool[crypto.randomInt(0, fullPool.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  const entropyBits = Math.round(length * Math.log2(fullPool.length));
  return {
    password: chars.join(''),
    length,
    entropyBits,
    includeSymbols,
  };
}

export function buildGoogleSecurityLinks(email: string) {
  const cleanEmail = email.trim();
  const makeChooser = (continueUrl: string) =>
    `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(
      cleanEmail
    )}&continue=${encodeURIComponent(continueUrl)}`;

  return {
    signInCheck: makeChooser('https://myaccount.google.com/'),
    passwordChange: makeChooser('https://myaccount.google.com/signinoptions/password'),
    twoFactor: makeChooser('https://myaccount.google.com/signinoptions/two-step-verification'),
    appPasswords: makeChooser('https://myaccount.google.com/apppasswords'),
    securityActivity: makeChooser('https://myaccount.google.com/notifications'),
  };
}

const GOOGLE_ALLOWLIST_HOSTS = new Set(['accounts.google.com', 'myaccount.google.com']);

export function isAllowlistedGoogleUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && GOOGLE_ALLOWLIST_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

export function detectDelimiter(sampleLines: string | string[]): string {
  const lines = Array.isArray(sampleLines) ? sampleLines.slice(0, 10) : [sampleLines];
  const joined = lines.join('\n');
  const primary: Array<{ d: string; count: number }> = [',', '\t', '|', ';'].map((d) => ({
    d,
    count: joined.split(d).length - 1,
  }));
  primary.sort((a, b) => b.count - a.count);
  if (primary[0].count > 0) return primary[0].d;

  // Support colon-separated credential dumps (email:pass:totp) if no URL scheme is present
  const colonLines = lines.filter((l) => l.includes(':') && !l.includes('://'));
  if (colonLines.length > 0) return ':';

  return ',';
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function looksLikeBase32Secret(val: string): boolean {
  const clean = val.replace(/[\s\-=]+/g, '').toUpperCase();
  return clean.length >= 16 && clean.length <= 64 && /^[A-Z2-7]+$/.test(clean);
}

function looksLikeAppPassword(val: string): boolean {
  const clean = val.replace(/\s+/g, '');
  return /^[a-zA-Z]{16}$/.test(clean);
}

function parseRowsSafely(lines: string[], delimiter: string): string[][] {
  const joined = lines.join('\n');
  try {
    return parseCsvSync(joined, {
      delimiter,
      skip_empty_lines: true,
      relax_column_count: true,
      relax_quotes: true,
      trim: true,
    }) as string[][];
  } catch {
    return lines.map((line) =>
      line.split(delimiter).map((cell) => cell.trim().replace(/^"(.*)"$/, '$1').trim())
    );
  }
}

export interface ImportedSessionSecret {
  password?: string;
  appPassword?: string;
  totpSecret?: string;
}

export function parseAndImportBulkAccountsText(
  rawText: string,
  sourceLabel = 'bulk_import'
): {
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
  profiles: AccountSecurityProfile[];
  sessionSecrets: Record<string, ImportedSessionSecret>;
} {
  const cleanedText = rawText.replace(/^\uFEFF/, '');
  const lines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('#'));

  if (lines.length === 0) {
    throw new Error('The uploaded file or text has no data rows.');
  }

  const delimiter = detectDelimiter(lines);
  let records = parseRowsSafely(lines, delimiter);

  // If whitespace-delimited single columns contain multiple tokens (e.g. email pass 2fa), split on spaces
  if (
    records.length > 0 &&
    records.every((r) => r.length === 1) &&
    lines.some((l) => /\s{2,}|\S+@\S+\s+\S+/.test(l))
  ) {
    records = lines.map((l) => l.split(/\s+/).filter(Boolean));
  }

  const state = loadState();
  const byEmail = new Map<string, AccountSecurityProfile>(
    state.accountProfiles.map((p) => [p.email.toLowerCase(), p])
  );

  const sessionSecrets: Record<string, ImportedSessionSecret> = {};
  let addedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  let emailIdx = -1;
  let labelIdx = -1;
  let recoveryIdx = -1;
  let totpIdx = -1;
  let passwordIdx = -1;
  let appPwIdx = -1;
  let hostIdx = -1;
  let portIdx = -1;
  let challengeIdx = -1;
  let hasExplicitHeader = false;
  let startRow = 0;

  const knownHeaders = new Set([
    'email',
    'e_mail',
    'gmail',
    'mail',
    'user',
    'username',
    'account',
    'account_id',
    'app_password',
    'app_pass',
    'apppassword',
    'app_pw',
    'smtp_password',
    'password',
    'pass',
    'pw',
    'gmail_password',
    'login_password',
    'totp_secret',
    '2fa_secret',
    'two_fa_secret',
    'totp',
    'secret',
    '2fa',
    '2fa_key',
    'recovery_email',
    'recovery_mail',
    'recovery',
    'smtp_host',
    'host',
    'smtp_port',
    'port',
    'challenge_flag',
    'challenge',
    'no',
    'status',
  ]);

  const headerScanLimit = Math.min(5, records.length);
  for (let rIdx = 0; rIdx < headerScanLimit; rIdx++) {
    const candidate = records[rIdx].map((c) => normalizeHeaderKey(String(c || '')));
    const headerHits = candidate.filter((h) => knownHeaders.has(h) && !EMAIL_REGEX.test(h)).length;
    if (headerHits >= 1 && !candidate.some((c) => EMAIL_REGEX.test(c))) {
      hasExplicitHeader = true;
      startRow = rIdx + 1;
      emailIdx = candidate.findIndex((h) =>
        ['email', 'e_mail', 'gmail', 'mail', 'user', 'username', 'account'].includes(h)
      );
      if (emailIdx === -1) {
        emailIdx = candidate.findIndex((h) => h.includes('email') && !h.includes('recovery'));
      }
      labelIdx = candidate.findIndex((h) =>
        ['label', 'name', 'note', 'notes', 'role', 'account_id'].includes(h)
      );
      recoveryIdx = candidate.findIndex((h) => h.includes('recovery'));
      totpIdx = candidate.findIndex((h) =>
        ['totp_secret', '2fa_secret', 'two_fa_secret', '2fa_key', 'totp', 'secret', '2fa'].includes(h)
      );
      appPwIdx = candidate.findIndex((h) =>
        ['app_password', 'app_pass', 'apppassword', 'app_pw', 'smtp_password'].includes(h)
      );
      passwordIdx = candidate.findIndex((h) =>
        ['password', 'pass', 'pw', 'gmail_password', 'login_password'].includes(h)
      );
      hostIdx = candidate.findIndex((h) => h === 'smtp_host' || h === 'host');
      portIdx = candidate.findIndex((h) => h === 'smtp_port' || h === 'port');
      challengeIdx = candidate.findIndex((h) => h.includes('challenge'));
      break;
    }
  }

  for (let i = startRow; i < records.length; i++) {
    const row = records[i].map((c) => String(c || '').trim());

    let email = emailIdx >= 0 ? (row[emailIdx] || '').toLowerCase() : '';
    let recoveryEmail = '';
    let totpRaw = totpIdx >= 0 ? row[totpIdx] || '' : '';
    let passwordRaw = passwordIdx >= 0 ? row[passwordIdx] || '' : '';
    let appPwRaw = appPwIdx >= 0 ? row[appPwIdx] || '' : '';

    // Smart auto-detection per row if column was missing or file had no headers
    if (!EMAIL_REGEX.test(email)) {
      const emailCols = row
        .map((val, colIdx) => ({ val: val.toLowerCase(), colIdx }))
        .filter((item) => EMAIL_REGEX.test(item.val));
      if (emailCols.length > 0) {
        email = emailCols[0].val;
        if (recoveryIdx < 0 && emailCols.length > 1) {
          recoveryEmail = emailCols[1].val;
        }
      }
    }

    if (!EMAIL_REGEX.test(email)) {
      skippedCount++;
      continue;
    }

    if (!recoveryEmail && recoveryIdx >= 0) {
      const candidateRec = (row[recoveryIdx] || '').toLowerCase();
      if (EMAIL_REGEX.test(candidateRec)) recoveryEmail = candidateRec;
    }

    // Headerless or missing-column fallback scan for Base32 TOTP secret, App Password & regular Password
    if (!hasExplicitHeader) {
      const nonEmailCells = row.filter(
        (c) => c.length > 0 && !EMAIL_REGEX.test(c) && !/^\d{1,5}$/.test(c)
      );
      for (const cell of nonEmailCells) {
        if (!totpRaw && looksLikeBase32Secret(cell)) {
          totpRaw = cell;
        } else if (!appPwRaw && looksLikeAppPassword(cell)) {
          appPwRaw = cell;
        } else if (!passwordRaw && !['true', 'false', 'yes', 'no', 'enabled', 'unknown'].includes(cell.toLowerCase())) {
          passwordRaw = cell;
        }
      }
    } else if (!appPwRaw && passwordRaw && looksLikeAppPassword(passwordRaw)) {
      // If CSV only had "password" containing a 16-letter App Password, mirror to appPwRaw cleanly
      appPwRaw = passwordRaw;
    }

    const labelRaw = labelIdx >= 0 ? row[labelIdx] || '' : '';
    const hostRaw = hostIdx >= 0 ? row[hostIdx] || 'smtp.gmail.com' : 'smtp.gmail.com';
    const portParsed = portIdx >= 0 ? Number(row[portIdx]) : 587;
    const smtpPort = portParsed === 465 ? 465 : 587;
    const challengeRaw = challengeIdx >= 0 ? (row[challengeIdx] || 'false').toLowerCase() : 'false';
    const challengeFlag = ['1', 'true', 'yes', 'y', 'challenge'].includes(challengeRaw);

    const existing = byEmail.get(email);
    if (existing) {
      if (recoveryEmail) existing.recoveryEmail = recoveryEmail;
      if (labelRaw) existing.label = labelRaw;
      if (hostRaw) existing.smtpHost = hostRaw;
      existing.smtpPort = smtpPort;
      if (challengeIdx >= 0) existing.challengeFlag = challengeFlag;
      if (totpRaw) existing.twoFactorStatus = 'enabled';
      if (passwordRaw || totpRaw || appPwRaw) {
        sessionSecrets[existing.id] = {
          ...(passwordRaw ? { password: passwordRaw } : {}),
          ...(appPwRaw ? { appPassword: appPwRaw } : {}),
          ...(totpRaw ? { totpSecret: totpRaw } : {}),
        };
      }
      updatedCount++;
      continue;
    }

    const id = `acc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${i}`;
    const profile: AccountSecurityProfile = {
      id,
      email,
      label: labelRaw || email.split('@')[0],
      ...(recoveryEmail ? { recoveryEmail } : {}),
      twoFactorStatus: totpRaw ? 'enabled' : 'unknown',
      smtpHost: hostRaw || 'smtp.gmail.com',
      smtpPort,
      challengeFlag,
      lastStatus: challengeFlag ? 'challenge_required' : 'untested',
      appPasswordVerified: false,
      createdAt: new Date().toISOString(),
    };

    state.accountProfiles.unshift(profile);
    byEmail.set(email, profile);

    if (passwordRaw || totpRaw || appPwRaw) {
      sessionSecrets[id] = {
        ...(passwordRaw ? { password: passwordRaw } : {}),
        ...(appPwRaw ? { appPassword: appPwRaw } : {}),
        ...(totpRaw ? { totpSecret: totpRaw } : {}),
      };
    }
    addedCount++;
  }

  saveState(state);
  addHistoryLog({
    category: 'security',
    action: `Bulk Account Import (${sourceLabel})`,
    detail: `Added ${addedCount}, updated ${updatedCount}, skipped ${skippedCount}. Passwords & 2FA secrets kept in active browser session only (not saved to disk).`,
    status: addedCount + updatedCount > 0 ? 'success' : 'warning',
  });

  return {
    addedCount,
    updatedCount,
    skippedCount,
    profiles: state.accountProfiles,
    sessionSecrets,
  };
}

export function importEmailsFromWorkspaceCsv(relPath: string) {
  const fullPath = resolveSafePath(relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`CSV file not found in workspace: ${relPath}`);
  }
  const raw = fs.readFileSync(fullPath, 'utf-8');
  return parseAndImportBulkAccountsText(raw, relPath);
}

export type AccountCheckMode = 'auto' | 'gmail_login' | 'smtp_only' | 'change_password';

export interface BatchVerificationInput {
  id: string;
  password?: string;
  appPassword?: string;
  totpSecret?: string;
  smtpHost?: string;
  smtpPort?: number;
  challengeFlag?: boolean;
  newPassword?: string;
}

export interface BatchVerificationResult {
  accountId: string;
  email: string;
  status: 'login_verified' | 'smtp_verified' | 'ready_for_login' | 'challenge_required' | 'failed';
  totpCode: string;
  totpValid: boolean;
  mxValid: boolean;
  mxHost?: string;
  smtpAuthOk: boolean;
  accountHealth?: 'good' | 'bad' | 'challenge' | 'unknown';
  loginVerified?: boolean;
  passwordStatus?: 'valid' | 'wrong' | 'changed_previously' | 'updated_now' | 'missing' | 'unknown';
  passwordChangeInfo?: string;
  twoFaVerified?: boolean;
  twoFaCheckDetail?: string;
  updatedPassword?: string;
  attempts: number;
  latencyMs: number;
  detail: string;
  stageLabel: string;
  checkedAt: string;
  errors: string[];
}

export interface BatchVerificationSummary {
  verifiedCount: number;
  readyCount: number;
  challengeCount: number;
  failedCount: number;
}

export type BatchStreamEvent =
  | { type: 'start'; total: number; startedAt: string }
  | {
      type: 'checking';
      index: number;
      total: number;
      accountId: string;
      email: string;
      stage: string;
    }
  | {
      type: 'result';
      index: number;
      total: number;
      result: BatchVerificationResult;
      profile: AccountSecurityProfile & { links: ReturnType<typeof buildGoogleSecurityLinks> };
      summary: BatchVerificationSummary;
    }
  | {
      type: 'complete';
      aborted: boolean;
      checkedCount: number;
      total: number;
      summary: BatchVerificationSummary;
      profiles: Array<
        AccountSecurityProfile & { links: ReturnType<typeof buildGoogleSecurityLinks> }
      >;
    };

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runAccountVerificationPipeline(params: {
  items: BatchVerificationInput[];
  maxRetries?: number;
  delaySeconds?: number;
  limit?: number;
  checkMode?: AccountCheckMode;
  signal?: AbortSignal;
  onEvent?: (event: BatchStreamEvent) => void;
}): Promise<{
  aborted: boolean;
  results: BatchVerificationResult[];
  summary: BatchVerificationSummary;
  profiles: AccountSecurityProfile[];
}> {
  const maxRetries = Math.min(3, Math.max(1, Math.floor(Number(params.maxRetries) || 2)));
  const delayMs = Math.min(10000, Math.max(0, Math.round((Number(params.delaySeconds) || 0) * 1000)));
  const limit = Math.min(
    2000,
    Math.max(1, Math.floor(Number(params.limit) || params.items.length || 100))
  );
  const checkMode: AccountCheckMode = params.checkMode || 'auto';

  const state = loadState();
  const profileMap = new Map(state.accountProfiles.map((p) => [p.id, p]));
  const queue = params.items.slice(0, limit).filter((item) => profileMap.has(item.id));
  const results: BatchVerificationResult[] = [];
  const mxCache = new Map<string, { valid: boolean; host?: string; error?: string }>();
  let aborted = false;
  let sharedBrowser: Browser | null = null;

  const summary: BatchVerificationSummary = {
    verifiedCount: 0,
    readyCount: 0,
    challengeCount: 0,
    failedCount: 0,
  };

  params.onEvent?.({
    type: 'start',
    total: queue.length,
    startedAt: new Date().toISOString(),
  });

  const emitResult = (
    index: number,
    profile: AccountSecurityProfile,
    result: BatchVerificationResult
  ) => {
    if (result.status === 'login_verified' || result.status === 'smtp_verified') {
      summary.verifiedCount++;
    } else if (result.status === 'ready_for_login') {
      summary.readyCount++;
    } else if (result.status === 'challenge_required') {
      summary.challengeCount++;
    } else {
      summary.failedCount++;
    }

    results.push(result);
    params.onEvent?.({
      type: 'result',
      index,
      total: queue.length,
      result,
      profile: {
        ...profile,
        links: buildGoogleSecurityLinks(profile.email),
      },
      summary: { ...summary },
    });
  };

  const resolveDomainMx = async (email: string) => {
    const domain = (email.split('@')[1] || '').toLowerCase();
    if (!domain) return { valid: false, error: 'Invalid email domain' };
    const cached = mxCache.get(domain);
    if (cached) return cached;
    try {
      const records = await dns.resolveMx(domain);
      const sorted = [...records].sort((a, b) => a.priority - b.priority);
      const val =
        sorted.length > 0
          ? { valid: true, host: sorted[0].exchange }
          : { valid: false, error: 'No MX records found' };
      mxCache.set(domain, val);
      return val;
    } catch (err) {
      const val = {
        valid: false,
        error: err instanceof Error ? err.message : 'MX lookup failed',
      };
      mxCache.set(domain, val);
      return val;
    }
  };

  try {
    for (let i = 0; i < queue.length; i++) {
      if (params.signal?.aborted) {
        aborted = true;
        break;
      }

      const item = queue[i];
      const profile = profileMap.get(item.id)!;
      const rowStart = Date.now();

      params.onEvent?.({
        type: 'checking',
        index: i,
        total: queue.length,
        accountId: profile.id,
        email: profile.email,
        stage: 'DNS MX & 2FA Key Check',
      });

      const mxRes = await resolveDomainMx(profile.email);

      let totpCode = '';
      let totpValid = !item.totpSecret?.trim();
      let totpError = '';
      if (item.totpSecret?.trim()) {
        try {
          totpCode = generateTotpFromBase32(item.totpSecret).code;
          totpValid = true;
          profile.twoFactorStatus = 'enabled';
        } catch (err) {
          totpCode = '';
          totpValid = false;
          totpError = err instanceof Error ? err.message : 'Invalid Base32 2FA key';
        }
      }

      const isChallenge = Boolean(item.challengeFlag ?? profile.challengeFlag);
      if (isChallenge && checkMode !== 'gmail_login' && checkMode !== 'change_password') {
        profile.challengeFlag = true;
        profile.lastStatus = 'challenge_required';
        profile.accountHealth = 'challenge';
        profile.shortStatus = 'CHALLENGE FLAG';
        profile.lastDetail = 'Isolated due to security/2FA challenge flag';
        profile.lastAttempts = 0;
        profile.appPasswordVerified = false;

        emitResult(i, profile, {
          accountId: profile.id,
          email: profile.email,
          status: 'challenge_required',
          totpCode,
          totpValid,
          mxValid: mxRes.valid,
          mxHost: mxRes.host,
          smtpAuthOk: false,
          accountHealth: 'challenge',
          loginVerified: false,
          attempts: 0,
          latencyMs: Date.now() - rowStart,
          detail: profile.lastDetail,
          stageLabel: 'CHALLENGE FLAG',
          checkedAt: new Date().toISOString(),
          errors: ['challenge_required'],
        });
        continue;
      }

      if (!mxRes.valid) {
        profile.lastStatus = 'failed';
        profile.accountHealth = 'bad';
        profile.loginVerified = false;
        profile.shortStatus = 'BAD DOMAIN MX';
        profile.lastDetail = `Domain MX failed (${mxRes.error || 'unreachable'})`;
        profile.lastAttempts = 0;
        profile.appPasswordVerified = false;

        emitResult(i, profile, {
          accountId: profile.id,
          email: profile.email,
          status: 'failed',
          totpCode,
          totpValid,
          mxValid: false,
          smtpAuthOk: false,
          accountHealth: 'bad',
          loginVerified: false,
          attempts: 0,
          latencyMs: Date.now() - rowStart,
          detail: profile.lastDetail,
          stageLabel: 'BAD DOMAIN MX',
          checkedAt: new Date().toISOString(),
          errors: ['mx_unreachable'],
        });
        continue;
      }

      let effectiveAppPw = String(item.appPassword || '').trim();
      const webPw = String(item.password || '').trim();
      if (!effectiveAppPw && webPw && looksLikeAppPassword(webPw)) {
        effectiveAppPw = webPw;
      }

      const shouldRunGmailBrowser =
        checkMode === 'gmail_login' ||
        checkMode === 'change_password' ||
        (checkMode === 'auto' && Boolean(webPw || !effectiveAppPw));

      if (shouldRunGmailBrowser) {
        if (!sharedBrowser) {
          params.onEvent?.({
            type: 'checking',
            index: i,
            total: queue.length,
            accountId: profile.id,
            email: profile.email,
            stage: 'Starting Headless Chrome Engine',
          });
          sharedBrowser = await launchGmailBrowser({
            onStage: (stage) => {
              params.onEvent?.({
                type: 'checking',
                index: i,
                total: queue.length,
                accountId: profile.id,
                email: profile.email,
                stage,
              });
            },
          });
        }

        let browserRes = await checkGmailAccountWithBrowser(sharedBrowser, {
          email: profile.email,
          password: webPw,
          totpSecret: item.totpSecret,
          recoveryEmail: profile.recoveryEmail,
          newPassword: checkMode === 'change_password' ? item.newPassword : undefined,
          skipPasswordPageCheck: checkMode !== 'change_password',
          signal: params.signal,
          onStage: (stage) => {
            params.onEvent?.({
              type: 'checking',
              index: i,
              total: queue.length,
              accountId: profile.id,
              email: profile.email,
              stage,
            });
          },
        });

        if (!params.signal?.aborted && browserRes.errors.includes('browser_rejected')) {
          params.onEvent?.({
            type: 'checking',
            index: i,
            total: queue.length,
            accountId: profile.id,
            email: profile.email,
            stage: 'Retrying Sign-In Check',
          });
          await sleep(1200);
          browserRes = await checkGmailAccountWithBrowser(sharedBrowser, {
            email: profile.email,
            password: webPw,
            totpSecret: item.totpSecret,
            recoveryEmail: profile.recoveryEmail,
            newPassword: checkMode === 'change_password' ? item.newPassword : undefined,
            skipPasswordPageCheck: checkMode !== 'change_password',
            signal: params.signal,
            onStage: (stage) => {
              params.onEvent?.({
                type: 'checking',
                index: i,
                total: queue.length,
                accountId: profile.id,
                email: profile.email,
                stage,
              });
            },
          });
        }

        if (params.signal?.aborted) {
          aborted = true;
          break;
        }

        // Optionally also verify SMTP if 16-char App Password was provided
        let smtpOk = false;
        if (effectiveAppPw && browserRes.accountHealth !== 'bad') {
          params.onEvent?.({
            type: 'checking',
            index: i,
            total: queue.length,
            accountId: profile.id,
            email: profile.email,
            stage: 'Verifying SMTP App Password',
          });
          const smtpRes = await testSmtpAuthentication({
            host: (item.smtpHost || profile.smtpHost || 'smtp.gmail.com').trim(),
            port: Number(item.smtpPort || profile.smtpPort || 587) === 465 ? 465 : 587,
            email: profile.email,
            appPassword: effectiveAppPw,
            skipHistoryLog: true,
          });
          smtpOk = smtpRes.authenticated;
        }

        profile.accountHealth = browserRes.accountHealth;
        profile.loginVerified = browserRes.loginVerified;
        profile.passwordStatus = browserRes.passwordStatus;
        profile.passwordChangeInfo = browserRes.passwordChangeInfo;
        profile.twoFaVerified = browserRes.twoFaVerified;
        profile.twoFaCheckDetail = browserRes.twoFaCheckDetail;
        profile.shortStatus = browserRes.stageLabel;
        profile.appPasswordVerified = smtpOk;
        profile.lastAttempts = 1;
        profile.lastDetail = smtpOk
          ? `${browserRes.detail} · SMTP Verified`
          : browserRes.detail;

        if (browserRes.passwordStatus === 'updated_now') {
          profile.passwordUpdatedAt = new Date().toISOString();
        }
        if (browserRes.loginVerified) {
          profile.lastVerifiedAt = new Date().toISOString();
          profile.challengeFlag = false;
        } else if (browserRes.accountHealth === 'challenge') {
          profile.challengeFlag = true;
        }

        const mappedStatus: BatchVerificationResult['status'] = browserRes.loginVerified
          ? 'login_verified'
          : smtpOk
          ? 'smtp_verified'
          : browserRes.accountHealth === 'challenge'
          ? 'challenge_required'
          : 'failed';
        profile.lastStatus = mappedStatus;

        saveState(state);

        emitResult(i, profile, {
          accountId: profile.id,
          email: profile.email,
          status: mappedStatus,
          totpCode: browserRes.totpCode || totpCode,
          totpValid: browserRes.totpValid,
          mxValid: true,
          mxHost: mxRes.host,
          smtpAuthOk: smtpOk,
          accountHealth: browserRes.accountHealth,
          loginVerified: browserRes.loginVerified,
          passwordStatus: browserRes.passwordStatus,
          passwordChangeInfo: browserRes.passwordChangeInfo,
          twoFaVerified: browserRes.twoFaVerified,
          twoFaCheckDetail: browserRes.twoFaCheckDetail,
          updatedPassword: browserRes.updatedPassword,
          attempts: 1,
          latencyMs: browserRes.latencyMs,
          detail: profile.lastDetail,
          stageLabel: browserRes.stageLabel,
          checkedAt: new Date().toISOString(),
          errors: browserRes.errors,
        });

        if (delayMs > 0 && i < queue.length - 1) {
          await sleep(delayMs);
        }
        continue;
      }

      // SMTP-only mode
      if (item.totpSecret?.trim() && !totpValid) {
        profile.lastStatus = 'failed';
        profile.lastDetail = `2FA Secret Error: ${totpError}`;
        profile.lastAttempts = 0;
        profile.appPasswordVerified = false;

        emitResult(i, profile, {
          accountId: profile.id,
          email: profile.email,
          status: 'failed',
          totpCode: '',
          totpValid: false,
          mxValid: mxRes.valid,
          mxHost: mxRes.host,
          smtpAuthOk: false,
          attempts: 0,
          latencyMs: Date.now() - rowStart,
          detail: profile.lastDetail,
          stageLabel: 'Invalid 2FA Key',
          checkedAt: new Date().toISOString(),
          errors: ['invalid_totp_secret'],
        });
        continue;
      }

      if (!effectiveAppPw) {
        profile.lastStatus = 'failed';
        profile.lastDetail = 'Missing 16-char App Password for SMTP check';
        profile.lastAttempts = 0;
        profile.appPasswordVerified = false;

        emitResult(i, profile, {
          accountId: profile.id,
          email: profile.email,
          status: 'failed',
          totpCode,
          totpValid,
          mxValid: true,
          mxHost: mxRes.host,
          smtpAuthOk: false,
          attempts: 0,
          latencyMs: Date.now() - rowStart,
          detail: profile.lastDetail,
          stageLabel: 'No App PW',
          checkedAt: new Date().toISOString(),
          errors: ['missing_app_password'],
        });
        continue;
      }

      params.onEvent?.({
        type: 'checking',
        index: i,
        total: queue.length,
        accountId: profile.id,
        email: profile.email,
        stage: `SMTP STARTTLS (${profile.smtpHost || 'smtp.gmail.com'}:${profile.smtpPort || 587})`,
      });

      const host = (item.smtpHost || profile.smtpHost || 'smtp.gmail.com').trim();
      const port = Number(item.smtpPort || profile.smtpPort || 587) === 465 ? 465 : 587;
      const errors: string[] = [];
      let attemptsUsed = 0;
      let verifiedOk = false;
      let webChallengeDetected = false;
      let lastLatency = 0;
      let finalDetail = 'SMTP verification failed';

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        if (params.signal?.aborted) {
          aborted = true;
          break;
        }
        attemptsUsed = attempt;
        const authRes = await testSmtpAuthentication({
          host,
          port,
          email: profile.email,
          appPassword: effectiveAppPw,
          skipHistoryLog: true,
        });
        lastLatency = authRes.latencyMs;
        if (authRes.authenticated) {
          verifiedOk = true;
          finalDetail = `SMTP AUTH OK via ${host}:${port} (${authRes.latencyMs}ms)`;
          break;
        }
        errors.push(`attempt_${attempt}: ${authRes.message}`);
        finalDetail = authRes.message;

        const lower = authRes.message.toLowerCase();
        if (
          lower.includes('webloginrequired') ||
          lower.includes('534-5.7.14') ||
          lower.includes('application-specific password') ||
          lower.includes('534-5.7.9')
        ) {
          webChallengeDetected = true;
          break;
        }
        if (
          lower.includes('535') ||
          lower.includes('username and password') ||
          lower.includes('invalid login')
        ) {
          break;
        }
      }

      if (aborted) break;

      profile.smtpHost = host;
      profile.smtpPort = port;
      profile.lastAttempts = attemptsUsed;
      profile.lastDetail = finalDetail;

      const finalStatus: BatchVerificationResult['status'] = verifiedOk
        ? 'smtp_verified'
        : webChallengeDetected
        ? 'challenge_required'
        : 'failed';

      profile.lastStatus = finalStatus;
      profile.appPasswordVerified = verifiedOk;
      if (verifiedOk) {
        profile.lastVerifiedAt = new Date().toISOString();
      } else if (webChallengeDetected) {
        profile.challengeFlag = true;
      }

      emitResult(i, profile, {
        accountId: profile.id,
        email: profile.email,
        status: finalStatus,
        totpCode,
        totpValid,
        mxValid: true,
        mxHost: mxRes.host,
        smtpAuthOk: verifiedOk,
        attempts: attemptsUsed,
        latencyMs: lastLatency || Date.now() - rowStart,
        detail: finalDetail,
        stageLabel: verifiedOk
          ? 'SMTP Verified'
          : webChallengeDetected
          ? 'Web Challenge'
          : 'Auth Failed',
        checkedAt: new Date().toISOString(),
        errors,
      });

      if (delayMs > 0 && i < queue.length - 1) {
        await sleep(delayMs);
      }
    }
  } finally {
    if (sharedBrowser) {
      await sharedBrowser.close().catch(() => {});
    }
  }

  saveState(state);

  addHistoryLog({
    category: 'security',
    action: `${aborted ? 'Stopped ' : ''}Gmail Account Check (${results.length} checked · mode=${checkMode})`,
    detail: `Verified/Good: ${summary.verifiedCount} · Challenge: ${summary.challengeCount} · Failed/Bad: ${summary.failedCount}`,
    status: summary.verifiedCount > 0 ? 'success' : 'warning',
  });

  const enrichedProfiles = state.accountProfiles.map((p) => ({
    ...p,
    links: buildGoogleSecurityLinks(p.email),
  }));

  params.onEvent?.({
    type: 'complete',
    aborted,
    checkedCount: results.length,
    total: queue.length,
    summary: { ...summary },
    profiles: enrichedProfiles,
  });

  return {
    aborted,
    results,
    summary,
    profiles: state.accountProfiles,
  };
}

export function buildBulkExportPayload(params: {
  format: 'csv' | 'json';
  verifiedOnly?: boolean;
  maskTotp?: boolean;
  sessionTotpSecrets?: Record<string, string>;
}): { filename: string; mimeType: string; content: string } {
  const state = loadState();
  const maskTotp = params.maskTotp !== false;
  const secrets = params.sessionTotpSecrets || {};

  let rows = state.accountProfiles.map((p) => {
    let computedTotp = '';
    const sec = secrets[p.id];
    if (sec?.trim()) {
      try {
        computedTotp = generateTotpFromBase32(sec).code;
      } catch {
        computedTotp = '';
      }
    }
    const totpOut = computedTotp ? (maskTotp ? '***MASKED***' : computedTotp) : '';
    const smtpAuthOk = p.lastStatus === 'smtp_verified' || Boolean(p.appPasswordVerified);
    const loginOk = p.lastStatus === 'login_verified' || Boolean(p.loginVerified);

    return {
      account_id: p.id,
      email: p.email,
      label: p.label,
      recovery_email: p.recoveryEmail || '',
      account_health: p.accountHealth || (loginOk ? 'good' : 'unknown'),
      login_verified: loginOk,
      password_status: p.passwordStatus || 'unknown',
      password_change_info: p.passwordChangeInfo || '',
      two_fa_verified: Boolean(p.twoFaVerified),
      two_factor_status: p.twoFactorStatus,
      smtp_host: p.smtpHost || 'smtp.gmail.com',
      smtp_port: p.smtpPort || 587,
      challenge_flag: Boolean(p.challengeFlag),
      status: p.lastStatus || (loginOk ? 'login_verified' : smtpAuthOk ? 'smtp_verified' : 'untested'),
      short_status:
        p.shortStatus ||
        (loginOk ? 'GOOD (LOGIN OK)' : smtpAuthOk ? 'SMTP VERIFIED' : p.lastStatus || 'UNTESTED'),
      totp_code: totpOut,
      smtp_auth_ok: smtpAuthOk,
      attempts: p.lastAttempts ?? 0,
      detail: p.lastDetail || '',
    };
  });

  if (params.verifiedOnly) {
    rows = rows.filter((r) => r.login_verified || r.smtp_auth_ok || r.account_health === 'good');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const prefix = params.verifiedOnly ? 'verified_accounts' : 'elis_accounts_report';

  if (params.format === 'json') {
    return {
      filename: `${prefix}_${stamp}.json`,
      mimeType: 'application/json; charset=utf-8',
      content: JSON.stringify(rows, null, 2),
    };
  }

  const headers = [
    'account_id',
    'email',
    'label',
    'recovery_email',
    'account_health',
    'login_verified',
    'password_status',
    'password_change_info',
    'two_fa_verified',
    'two_factor_status',
    'smtp_host',
    'smtp_port',
    'challenge_flag',
    'status',
    'short_status',
    'totp_code',
    'smtp_auth_ok',
    'attempts',
    'detail',
  ] as const;

  const esc = (val: unknown) => {
    let s = String(val ?? '');
    if (s && ['=', '+', '-', '@', '\t', '\r'].includes(s[0])) {
      s = `'${s}`;
    }
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const csvLines = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => esc(r[h])).join(',')),
  ];

  return {
    filename: `${prefix}_${stamp}.csv`,
    mimeType: 'text/csv; charset=utf-8',
    content: csvLines.join('\n') + '\n',
  };
}

export function buildPythonSmtpBotZipBuffer(): Buffer {
  const zip = new AdmZip();

  const files: Record<string, string> = {
    'requirements.txt': 'pyotp>=2.9.0\npytest>=8.0.0\n',
    'bot_core/__init__.py': '"""Core modules for high_level_gmail_smtp_bot."""\n',
    'bot_core/models.py': `from dataclasses import dataclass, field
from typing import List


@dataclass
class AccountRecord:
    account_id: str
    email: str
    app_password: str = ""
    totp_secret: str = ""
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    challenge_flag: bool = False


@dataclass
class VerificationResult:
    account_id: str
    email: str
    status: str
    totp_code: str = ""
    smtp_auth_ok: bool = False
    attempts: int = 0
    detail: str = ""
    errors: List[str] = field(default_factory=list)
`,
    'bot_core/totp_helper.py': `import re
import warnings
import pyotp


def normalize_secret(secret: str) -> str:
    return re.sub(r"[^A-Za-z2-7]", "", (secret or "").strip()).upper()


def generate_totp_code(secret: str) -> str:
    cleaned = normalize_secret(secret)
    if not cleaned:
        return ""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            return pyotp.TOTP(cleaned).now()
    except Exception:
        return ""
`,
    'bot_core/smtp_verifier.py': `import smtplib
import socket
import time
from .models import AccountRecord, VerificationResult
from .totp_helper import generate_totp_code


def verify_account(
    account: AccountRecord,
    max_retries: int = 2,
    timeout: float = 8.0,
    delay_seconds: float = 0.0,
) -> VerificationResult:
    totp = generate_totp_code(account.totp_secret)

    if account.challenge_flag:
        return VerificationResult(
            account_id=account.account_id,
            email=account.email,
            status="challenge_required",
            totp_code=totp,
            smtp_auth_ok=False,
            attempts=0,
            detail="Isolated due to security/2FA challenge flag",
            errors=["challenge_required"],
        )

    if not account.email or not account.app_password:
        return VerificationResult(
            account_id=account.account_id,
            email=account.email,
            status="failed",
            totp_code=totp,
            smtp_auth_ok=False,
            attempts=0,
            detail="Missing email or app password",
            errors=["missing_credentials"],
        )

    errors = []
    attempts_used = 0
    clean_password = account.app_password.replace(" ", "")

    for attempt in range(1, max_retries + 1):
        attempts_used = attempt
        try:
            if int(account.smtp_port) == 465:
                with smtplib.SMTP_SSL(account.smtp_host, int(account.smtp_port), timeout=timeout) as server:
                    server.login(account.email, clean_password)
            else:
                with smtplib.SMTP(account.smtp_host, int(account.smtp_port), timeout=timeout) as server:
                    server.ehlo()
                    server.starttls()
                    server.ehlo()
                    server.login(account.email, clean_password)

            if delay_seconds > 0:
                time.sleep(delay_seconds)

            return VerificationResult(
                account_id=account.account_id,
                email=account.email,
                status="smtp_verified",
                totp_code=totp,
                smtp_auth_ok=True,
                attempts=attempts_used,
                detail=f"Authenticated via {account.smtp_host}:{account.smtp_port}",
                errors=[],
            )
        except smtplib.SMTPAuthenticationError as exc:
            errors.append(f"auth_error_attempt_{attempt}: {exc}")
            break
        except (smtplib.SMTPException, socket.timeout, OSError) as exc:
            errors.append(f"net_error_attempt_{attempt}: {exc}")

    if delay_seconds > 0:
        time.sleep(delay_seconds)

    return VerificationResult(
        account_id=account.account_id,
        email=account.email,
        status="failed",
        totp_code=totp,
        smtp_auth_ok=False,
        attempts=attempts_used,
        detail=errors[-1] if errors else "SMTP verification failed",
        errors=errors,
    )
`,
    'bot_core/io_handler.py': `import csv
import json
import os
from dataclasses import asdict
from typing import List
from .models import AccountRecord, VerificationResult


def detect_delimiter(line: str) -> str:
    for delim in [",", "\\t", "|", ";"]:
        if delim in line:
            return delim
    return ","


def load_accounts_from_csv(csv_path: str) -> List[AccountRecord]:
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"Input CSV not found: {csv_path}")

    records: List[AccountRecord] = []
    with open(csv_path, "r", encoding="utf-8-sig", newline="") as f:
        lines = [ln for ln in f.read().splitlines() if ln.strip()]

    if not lines:
        return records

    delim = detect_delimiter(lines[0])
    reader = csv.DictReader(lines, delimiter=delim)

    for idx, row in enumerate(reader, start=1):
        norm = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        acc_id = norm.get("account_id") or norm.get("id") or f"acc_{idx:03d}"
        email = norm.get("email") or norm.get("user") or ""
        app_pw = norm.get("app_password") or norm.get("password") or norm.get("pass") or ""
        totp = norm.get("totp_secret") or norm.get("2fa_secret") or norm.get("secret") or ""
        host = norm.get("smtp_host") or norm.get("host") or "smtp.gmail.com"
        port_raw = norm.get("smtp_port") or norm.get("port") or "587"
        try:
            port = int(port_raw)
        except ValueError:
            port = 587
        chal_raw = (norm.get("challenge_flag") or norm.get("challenge") or "false").lower()
        challenge = chal_raw in {"1", "true", "yes", "y", "challenge"}

        records.append(
            AccountRecord(
                account_id=acc_id,
                email=email,
                app_password=app_pw,
                totp_secret=totp,
                smtp_host=host,
                smtp_port=port,
                challenge_flag=challenge,
            )
        )

    return records


def save_reports(
    results: List[VerificationResult],
    csv_out: str,
    json_out: str,
    verified_csv_out: str = "",
    mask_totp: bool = True,
) -> None:
    os.makedirs(os.path.dirname(csv_out), exist_ok=True)
    os.makedirs(os.path.dirname(json_out), exist_ok=True)

    fieldnames = ["account_id", "email", "status", "totp_code", "smtp_auth_ok", "attempts", "detail", "errors"]
    prepared = []

    for r in results:
        row = asdict(r)
        if mask_totp and row.get("totp_code"):
            row["totp_code"] = "***MASKED***"
        row["errors"] = " | ".join(r.errors)
        prepared.append(row)

    with open(csv_out, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(prepared)

    with open(json_out, "w", encoding="utf-8") as f:
        json.dump(prepared, f, indent=2, ensure_ascii=False)

    if verified_csv_out:
        os.makedirs(os.path.dirname(verified_csv_out), exist_ok=True)
        verified_rows = [item for item in prepared if item.get("smtp_auth_ok") is True]
        with open(verified_csv_out, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(verified_rows)
`,
    'bot_core/pipeline.py': `from typing import List
from .models import AccountRecord, VerificationResult
from .smtp_verifier import verify_account


def run_pipeline(
    accounts: List[AccountRecord],
    max_retries: int = 2,
    timeout: float = 8.0,
    delay_seconds: float = 0.0,
) -> List[VerificationResult]:
    output: List[VerificationResult] = []
    for acc in accounts:
        output.append(
            verify_account(
                acc,
                max_retries=max_retries,
                timeout=timeout,
                delay_seconds=delay_seconds,
            )
        )
    return output
`,
    'main.py': `import argparse
import os
from datetime import datetime
from bot_core.io_handler import load_accounts_from_csv, save_reports
from bot_core.pipeline import run_pipeline


def main() -> None:
    base_dir = os.path.dirname(os.path.abspath(__file__))
    parser = argparse.ArgumentParser(description="High-Level Gmail / 2FA / App Password / SMTP Pipeline")
    parser.add_argument("--input", default=os.path.join(base_dir, "data", "sample_accounts.csv"), help="Input CSV path")
    parser.add_argument("--retries", type=int, default=2, help="Max SMTP retries")
    parser.add_argument("--timeout", type=float, default=8.0, help="SMTP socket timeout in seconds")
    parser.add_argument("--delay", type=float, default=0.5, help="Delay in seconds between accounts")
    parser.add_argument("--show-totp", action="store_true", help="Include raw TOTP codes in saved reports")
    args = parser.parse_args()

    accounts = load_accounts_from_csv(args.input)
    results = run_pipeline(
        accounts,
        max_retries=args.retries,
        timeout=args.timeout,
        delay_seconds=args.delay,
    )

    verified_count = sum(1 for r in results if r.smtp_auth_ok)
    challenge_count = sum(1 for r in results if r.status == "challenge_required")
    failed_count = sum(1 for r in results if not r.smtp_auth_ok and r.status != "challenge_required")

    print("=== High-Level Gmail / 2FA / App Password / SMTP Pipeline ===")
    for r in results:
        print(
            f"{r.account_id} | {r.email} | status={r.status} | TOTP={r.totp_code} | "
            f"smtp_auth_ok={r.smtp_auth_ok} | attempts={r.attempts}"
        )

    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    reports_dir = os.path.join(base_dir, "reports")
    csv_out = os.path.join(reports_dir, f"run_{stamp}.csv")
    json_out = os.path.join(reports_dir, f"run_{stamp}.json")
    verified_out = os.path.join(reports_dir, f"verified_{stamp}.csv")

    save_reports(
        results=results,
        csv_out=csv_out,
        json_out=json_out,
        verified_csv_out=verified_out,
        mask_totp=not args.show_totp,
    )

    print(f"\\nSummary -> Verified: {verified_count} | Challenge: {challenge_count} | Failed: {failed_count}")
    print(f"Saved CSV report      : {csv_out}")
    print(f"Saved JSON report     : {json_out}")
    print(f"Saved Verified CSV    : {verified_out}")


if __name__ == "__main__":
    main()
`,
    'data/sample_accounts.csv': `account_id,email,app_password,totp_secret,smtp_host,smtp_port,challenge_flag
acc_001,operator.alpha@example.com,abcd efgh ijkl mnop,JBSWY3DPEHPK3PXP,smtp.gmail.com,587,false
acc_002,operator.beta@example.com,wrongpassword1234,JBSWY3DPEHPK3PXP,smtp.gmail.com,587,false
acc_003,operator.gamma@example.com,abcd efgh ijkl mnop,JBSWY3DPEHPK3PXP,smtp.gmail.com,587,true
`,
    '1_install.bat': `@echo off
cd /d "%~dp0"
if not exist ".venv" python -m venv .venv
call .venv\\Scripts\\activate.bat
python -m pip install --upgrade pip --retries 5 --timeout 60
pip install -r requirements.txt --retries 5 --timeout 60
echo Setup complete.
pause
`,
    '1_click_run.bat': `@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "INPUT_CSV=%~1"
if "%INPUT_CSV%"=="" set "INPUT_CSV=data\\sample_accounts.csv"
if exist ".venv\\Scripts\\activate.bat" call .venv\\Scripts\\activate.bat
echo Running secure SMTP pipeline on: "%INPUT_CSV%"
python main.py --input "%INPUT_CSV%" --retries 2 --timeout 8 --delay 0.5
echo.
pause
`,
  };

  for (const [relPath, content] of Object.entries(files)) {
    zip.addFile(relPath, Buffer.from(content, 'utf-8'));
  }
  return zip.toBuffer();
}
