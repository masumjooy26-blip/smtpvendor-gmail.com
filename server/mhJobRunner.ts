import crypto from 'crypto';
import dns from 'dns';
import fs from 'fs';
import net from 'net';
import path from 'path';
import {
  csvSafeCell,
  fetchSingleImapAccountContacts,
  parseImapAccountLine,
  parseSmtpLine,
  testSingleSmtpEntry,
  WORKSPACE_REPORTS_DIR,
} from './mhItSuite.ts';
import { addHistoryLog } from './store.ts';
import { dispatchToWindowsBridge } from './system.ts';
import { WORKSPACE_ROOT } from './workspace.ts';
import { reliabilityEngine, type LiveDashboardMetrics } from './reliabilityEngine.ts';

export type RunnerJobState =
  | 'IDLE'
  | 'RUNNING'
  | 'PAUSED_OFFLINE'
  | 'STOPPED'
  | 'COMPLETED';

export interface SmtpRecentRow {
  status: 'VALID' | 'FAIL';
  host: string;
  username: string;
  port: number | string;
  solution: string;
  raw: string;
  testedAt: string;
}

export interface ImapRecentLog {
  status: 'OK' | 'FAIL';
  account: string;
  server: string;
  found: number;
  detail: string;
  raw: string;
  checkedAt: string;
}

export interface SmtpPersistentJobSnapshot {
  kind: 'smtp';
  runId: string;
  state: RunnerJobState;
  networkOnline: boolean;
  retryInSec: number;
  statusMessage: string;
  total: number;
  done: number;
  ok: number;
  fail: number;
  pending: number;
  workers: number;
  timeoutSec: number;
  ratePerSec: number;
  dryRun: boolean;
  mailTo: string;
  rawLines: string[];
  completedIndices: number[];
  validRawLines: string[];
  validUserPassLines: string[];
  invalidLines: string[];
  marketplaceRows: Array<{
    host: string;
    username: string;
    port: string;
    status: string;
    testedAt: string;
  }>;
  recentRows: SmtpRecentRow[];
  outputFiles: string[];
  sessionLog: string[];
  updatedAt: string;
}

export interface ImapPersistentJobSnapshot {
  kind: 'imap';
  runId: string;
  state: RunnerJobState;
  networkOnline: boolean;
  retryInSec: number;
  statusMessage: string;
  total: number;
  done: number;
  okAccs: number;
  failAccs: number;
  pending: number;
  workers: number;
  folderMode: 'BOTH' | 'INBOX' | 'SENT';
  maxMsgsPerFolder: number;
  domainFilter: string;
  lowercaseEmails: boolean;
  autosave: boolean;
  rawAccountLines: string[];
  completedIndices: number[];
  validImapRawLines: string[];
  contacts: Array<{ idx: number; email: string; name: string; domain: string }>;
  recentLogs: ImapRecentLog[];
  outputFiles: string[];
  sessionLog: string[];
  updatedAt: string;
}

const BASE_DIR = WORKSPACE_REPORTS_DIR;
const STATE_DIR = path.join(BASE_DIR, 'state');
const OUTPUT_DIR = path.join(BASE_DIR, 'output');
const ALL_DATA_DIR = path.join(OUTPUT_DIR, 'ALL_DATA');
const SESSIONS_DIR = path.join(BASE_DIR, 'sessions');

const SMTP_STATE_FILE = path.join(STATE_DIR, 'smtp_job_state.json');
const IMAP_STATE_FILE = path.join(STATE_DIR, 'imap_job_state.json');

function ensureJobDirs(): void {
  fs.mkdirSync(BASE_DIR, { recursive: true });
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(ALL_DATA_DIR, { recursive: true });
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
}

export function atomicWriteFileSync(targetPath: string, content: string): void {
  ensureJobDirs();
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeSync(fd, content, null, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, targetPath);
}

function redactSecretFromLine(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (s.includes('|')) {
    const parts = s.split('|');
    if (parts.length >= 2 && parts[0].includes('@')) {
      return `${parts[0].trim()}|***`;
    }
    if (parts.length >= 3) {
      return `${parts[0].trim()}|${parts[1].trim()}|***`;
    }
  }
  if (s.includes(':')) {
    const idx = s.indexOf(':');
    return `${s.slice(0, idx).trim()}:***`;
  }
  return s.slice(0, 24) + '***';
}

function appendSessionLogLine(
  jobLogs: string[],
  level: 'INFO' | 'WARN' | 'ERROR',
  message: string
): void {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const line = `[${ts}] [${level}] ${message}`;
  jobLogs.unshift(line);
  if (jobLogs.length > 200) jobLogs.length = 200;

  try {
    const dayTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const logPath = path.join(SESSIONS_DIR, `mh_it_session_${dayTag}.log`);
    ensureJobDirs();
    fs.appendFileSync(logPath, line + '\n', 'utf-8');
    // Mirror latest summary log into top-level Desktop Reports list too
    atomicWriteFileSync(
      path.join(BASE_DIR, 'mh_it_session_latest.log'),
      jobLogs.slice(0, 200).join('\n') + '\n'
    );
  } catch {
    // non-fatal log error
  }
}

function isLikelyNetworkDropError(msg: string): boolean {
  const lower = String(msg || '').toLowerCase();
  if (!lower) return false;
  if (
    lower.includes('authentication error') ||
    lower.includes('auth failed') ||
    lower.includes('535') ||
    lower.includes('invalid login') ||
    lower.includes('wrong password')
  ) {
    return false;
  }
  return (
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('enetunreach') ||
    lower.includes('ehostunreach') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('timed out') ||
    lower.includes('network') ||
    lower.includes('getaddrinfo') ||
    lower.includes('socket')
  );
}

function tcpProbe(host: string, port: number, timeoutMs = 2400): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

export async function probeInternetConnectivity(): Promise<boolean> {
  const [p1, p2, dnsOk] = await Promise.all([
    tcpProbe('1.1.1.1', 443, 2200),
    tcpProbe('8.8.8.8', 53, 2200),
    dns.promises
      .lookup('gmail.com')
      .then(() => true)
      .catch(() => false),
  ]);
  return p1 || p2 || dnsOk;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createDefaultSmtpState(): SmtpPersistentJobSnapshot {
  return {
    kind: 'smtp',
    runId: '',
    state: 'IDLE',
    networkOnline: true,
    retryInSec: 0,
    statusMessage: 'IDLE (Ready)',
    total: 0,
    done: 0,
    ok: 0,
    fail: 0,
    pending: 0,
    workers: 6,
    timeoutSec: 12,
    ratePerSec: 0,
    dryRun: true,
    mailTo: 'yourmail@mail.com',
    rawLines: [],
    completedIndices: [],
    validRawLines: [],
    validUserPassLines: [],
    invalidLines: [],
    marketplaceRows: [],
    recentRows: [],
    outputFiles: [],
    sessionLog: [],
    updatedAt: new Date().toISOString(),
  };
}

function createDefaultImapState(): ImapPersistentJobSnapshot {
  return {
    kind: 'imap',
    runId: '',
    state: 'IDLE',
    networkOnline: true,
    retryInSec: 0,
    statusMessage: 'IDLE (Ready)',
    total: 0,
    done: 0,
    okAccs: 0,
    failAccs: 0,
    pending: 0,
    workers: 6,
    folderMode: 'BOTH',
    maxMsgsPerFolder: 10000,
    domainFilter: '',
    lowercaseEmails: true,
    autosave: true,
    rawAccountLines: [],
    completedIndices: [],
    validImapRawLines: [],
    contacts: [],
    recentLogs: [],
    outputFiles: [],
    sessionLog: [],
    updatedAt: new Date().toISOString(),
  };
}

function loadJsonState<T>(filePath: string, kind: 'smtp' | 'imap', fallbackFactory: () => T): T {
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<T>;
      const base = fallbackFactory();
      const merged = { ...base, ...parsed } as T & { state?: RunnerJobState };
      // Recover safely if process crashed while RUNNING or PAUSED_OFFLINE
      if (merged.state === 'RUNNING' || merged.state === 'PAUSED_OFFLINE') {
        merged.state = 'STOPPED';
      }
      return merged;
    }
  } catch (err) {
    console.warn(`[MH.it] Checkpoint read issue on ${filePath}, attempting self-healing restore:`, err);
  }

  // Attempt self-healing from reliability backups
  try {
    const backupRes = reliabilityEngine.readAndVerifyCheckpoint<T>(kind);
    if (backupRes.valid && backupRes.data) {
      const base = fallbackFactory();
      const merged = { ...base, ...backupRes.data } as T & { state?: RunnerJobState };
      if (merged.state === 'RUNNING' || merged.state === 'PAUSED_OFFLINE') {
        merged.state = 'STOPPED';
      }
      return merged;
    }
  } catch {
    // fallback
  }

  return fallbackFactory();
}

let smtpState: SmtpPersistentJobSnapshot = loadJsonState(SMTP_STATE_FILE, 'smtp', createDefaultSmtpState);
let imapState: ImapPersistentJobSnapshot = loadJsonState(IMAP_STATE_FILE, 'imap', createDefaultImapState);

let smtpRunToken = 0;
let smtpActivePromises: Set<Promise<void>> = new Set();
let imapRunToken = 0;
let imapActivePromises: Set<Promise<void>> = new Set();
let shuttingDown = false;

function writeSmtpOutputsAtomic(state: SmtpPersistentJobSnapshot): void {
  const validFull = Array.from(new Set(state.validRawLines));
  const validUserPass = Array.from(new Set(state.validUserPassLines));
  const invalidList = Array.from(new Set(state.invalidLines));

  const fullText = validFull.join('\n') + (validFull.length ? '\n' : '');
  const userPassText = validUserPass.join('\n') + (validUserPass.length ? '\n' : '');
  const invalidText = invalidList.join('\n') + (invalidList.length ? '\n' : '');

  const csvHeader = 'host,username,port,status,tested_at';
  const seenCsv = new Set<string>();
  const csvLines = [csvHeader];
  for (const row of state.marketplaceRows) {
    const key = `${row.host}|${row.username}|${row.port}|${row.status}`.toLowerCase();
    if (seenCsv.has(key)) continue;
    seenCsv.add(key);
    csvLines.push(
      [
        csvSafeCell(row.host),
        csvSafeCell(row.username),
        csvSafeCell(row.port),
        csvSafeCell(row.status),
        csvSafeCell(row.testedAt),
      ].join(',')
    );
  }
  const csvText = csvLines.join('\n') + '\n';

  // Organized output/ files
  atomicWriteFileSync(path.join(OUTPUT_DIR, 'working_smtp_full.txt'), fullText);
  atomicWriteFileSync(path.join(OUTPUT_DIR, 'working_user_pass.txt'), userPassText);
  atomicWriteFileSync(path.join(OUTPUT_DIR, 'invalid_smtp.txt'), invalidText);
  atomicWriteFileSync(path.join(OUTPUT_DIR, 'marketplace_smtp.csv'), csvText);

  // Also mirror cleanly into MH_it_Reports/ flat list so Desktop Reports tab shows & downloads them directly
  atomicWriteFileSync(path.join(BASE_DIR, 'working_smtp_full.txt'), fullText);
  atomicWriteFileSync(path.join(BASE_DIR, 'working_user_pass.txt'), userPassText);
  atomicWriteFileSync(path.join(BASE_DIR, 'invalid_smtp.txt'), invalidText);
  atomicWriteFileSync(path.join(BASE_DIR, 'marketplace_smtp.csv'), csvText);

  state.outputFiles = [
    'working_smtp_full.txt',
    'working_user_pass.txt',
    'invalid_smtp.txt',
    'marketplace_smtp.csv',
  ];
}

function writeImapOutputsAtomic(state: ImapPersistentJobSnapshot): void {
  const uniqueEmails = Array.from(new Set(state.contacts.map((c) => c.email)));
  const emailsText = uniqueEmails.join('\n') + (uniqueEmails.length ? '\n' : '');

  const csvLines = ['email,name,domain'];
  for (const c of state.contacts) {
    csvLines.push(
      [csvSafeCell(c.email), csvSafeCell(c.name), csvSafeCell(c.domain)].join(',')
    );
  }
  const contactsCsv = csvLines.join('\n') + '\n';

  const validAccountsText =
    Array.from(new Set(state.validImapRawLines)).join('\n') +
    (state.validImapRawLines.length ? '\n' : '');

  atomicWriteFileSync(path.join(ALL_DATA_DIR, 'all_extracted_emails.txt'), emailsText);
  atomicWriteFileSync(path.join(ALL_DATA_DIR, 'all_extracted_contacts.csv'), contactsCsv);
  atomicWriteFileSync(path.join(OUTPUT_DIR, 'working_imap_accounts.txt'), validAccountsText);

  atomicWriteFileSync(path.join(BASE_DIR, 'all_extracted_emails.txt'), emailsText);
  atomicWriteFileSync(path.join(BASE_DIR, 'all_extracted_contacts.csv'), contactsCsv);
  if (state.validImapRawLines.length > 0) {
    atomicWriteFileSync(path.join(BASE_DIR, 'working_imap_accounts.txt'), validAccountsText);
  }

  state.outputFiles = [
    'all_extracted_emails.txt',
    'all_extracted_contacts.csv',
    ...(state.validImapRawLines.length > 0 ? ['working_imap_accounts.txt'] : []),
  ];
}

function persistSmtpCheckpointAtomic(withOutputs = false): void {
  smtpState.updatedAt = new Date().toISOString();
  smtpState.pending = Math.max(0, smtpState.total - smtpState.completedIndices.length);
  if (withOutputs) {
    writeSmtpOutputsAtomic(smtpState);
  }
  // Cap rawLines only if absurdly huge, keeping full resumable state up to 100k lines cleanly
  atomicWriteFileSync(SMTP_STATE_FILE, JSON.stringify(smtpState));

  // Mirror into Reliability Engine with SHA-256 and rolling backup snapshots
  try {
    reliabilityEngine.createCheckpointAtomic({
      kind: 'smtp',
      jobId: smtpState.runId || 'smtp_active',
      total: smtpState.total,
      done: smtpState.done,
      ok: smtpState.ok,
      fail: smtpState.fail,
      pending: smtpState.pending,
      currentTask: smtpState.recentRows[0]?.username || 'Processing',
      completedIds: smtpState.completedIndices.map(String),
      state: smtpState.state,
      payload: smtpState,
    });
  } catch {
    // non-fatal
  }
}

function persistImapCheckpointAtomic(withOutputs = false): void {
  imapState.updatedAt = new Date().toISOString();
  imapState.pending = Math.max(0, imapState.total - imapState.completedIndices.length);
  if (withOutputs) {
    writeImapOutputsAtomic(imapState);
  }
  atomicWriteFileSync(IMAP_STATE_FILE, JSON.stringify(imapState));

  // Mirror into Reliability Engine with SHA-256 and rolling backup snapshots
  try {
    reliabilityEngine.createCheckpointAtomic({
      kind: 'imap',
      jobId: imapState.runId || 'imap_active',
      total: imapState.total,
      done: imapState.done,
      ok: imapState.okAccs,
      fail: imapState.failAccs,
      pending: imapState.pending,
      currentTask: imapState.recentLogs[0]?.account || 'Processing',
      completedIds: imapState.completedIndices.map(String),
      state: imapState.state,
      payload: imapState,
    });
  } catch {
    // non-fatal
  }
}

async function waitForNetworkRecovery(
  getIsCancelled: () => boolean,
  onTick: (online: boolean, retryInSec: number) => void,
  onLog: (msg: string) => void
): Promise<boolean> {
  let backoffSec = 5;
  onLog('Network drop detected — pausing queue safely without marking accounts invalid.');

  while (!getIsCancelled() && !shuttingDown) {
    for (let s = backoffSec; s >= 1; s--) {
      if (getIsCancelled() || shuttingDown) return false;
      onTick(false, s);
      await sleep(1000);
    }
    if (getIsCancelled() || shuttingDown) return false;

    const online = await probeInternetConnectivity();
    if (online) {
      onTick(true, 0);
      onLog('Internet connectivity restored — auto-resuming pending items.');
      return true;
    }
    backoffSec = Math.min(20, backoffSec + 3);
  }
  return false;
}

export function getPersistentJobsStatus(): {
  smtp: Omit<SmtpPersistentJobSnapshot, 'rawLines' | 'invalidLines' | 'marketplaceRows'> & {
    rawTextSampleCount: number;
  };
  imap: Omit<ImapPersistentJobSnapshot, 'rawAccountLines'> & {
    rawTextSampleCount: number;
  };
  reliability: LiveDashboardMetrics;
} {
  const activeKind: 'smtp' | 'imap' | 'none' =
    smtpState.state === 'RUNNING' || smtpState.state === 'PAUSED_OFFLINE'
      ? 'smtp'
      : imapState.state === 'RUNNING' || imapState.state === 'PAUSED_OFFLINE'
      ? 'imap'
      : 'none';

  const jobData =
    activeKind === 'smtp'
      ? {
          total: smtpState.total,
          done: smtpState.done,
          ok: smtpState.ok,
          fail: smtpState.fail,
          pending: smtpState.pending,
          currentTask: smtpState.recentRows[0]?.username || 'Processing SMTP items',
          activeJobKind: 'smtp' as const,
        }
      : activeKind === 'imap'
      ? {
          total: imapState.total,
          done: imapState.done,
          ok: imapState.okAccs,
          fail: imapState.failAccs,
          pending: imapState.pending,
          currentTask: imapState.recentLogs[0]?.account || 'Extracting IMAP contacts',
          activeJobKind: 'imap' as const,
        }
      : {
          total: smtpState.total || imapState.total || 0,
          done: smtpState.done || imapState.done || 0,
          ok: smtpState.ok || imapState.okAccs || 0,
          fail: smtpState.fail || imapState.failAccs || 0,
          pending: smtpState.pending || imapState.pending || 0,
          currentTask: 'System Idle',
          activeJobKind: 'none' as const,
        };

  return {
    smtp: {
      kind: smtpState.kind,
      runId: smtpState.runId,
      state: smtpState.state,
      networkOnline: smtpState.networkOnline,
      retryInSec: smtpState.retryInSec,
      statusMessage: smtpState.statusMessage,
      total: smtpState.total,
      done: smtpState.done,
      ok: smtpState.ok,
      fail: smtpState.fail,
      pending: smtpState.pending,
      workers: smtpState.workers,
      timeoutSec: smtpState.timeoutSec,
      ratePerSec: smtpState.ratePerSec,
      dryRun: smtpState.dryRun,
      mailTo: smtpState.mailTo,
      completedIndices: smtpState.completedIndices.slice(-50),
      validRawLines: smtpState.validRawLines.slice(0, 5000),
      validUserPassLines: smtpState.validUserPassLines.slice(0, 5000),
      recentRows: smtpState.recentRows.slice(0, 300),
      outputFiles: smtpState.outputFiles,
      sessionLog: smtpState.sessionLog.slice(0, 60),
      updatedAt: smtpState.updatedAt,
      rawTextSampleCount: smtpState.rawLines.length,
    },
    imap: {
      kind: imapState.kind,
      runId: imapState.runId,
      state: imapState.state,
      networkOnline: imapState.networkOnline,
      retryInSec: imapState.retryInSec,
      statusMessage: imapState.statusMessage,
      total: imapState.total,
      done: imapState.done,
      okAccs: imapState.okAccs,
      failAccs: imapState.failAccs,
      pending: imapState.pending,
      workers: imapState.workers,
      folderMode: imapState.folderMode,
      maxMsgsPerFolder: imapState.maxMsgsPerFolder,
      domainFilter: imapState.domainFilter,
      lowercaseEmails: imapState.lowercaseEmails,
      autosave: imapState.autosave,
      completedIndices: imapState.completedIndices.slice(-50),
      validImapRawLines: imapState.validImapRawLines.slice(0, 5000),
      contacts: imapState.contacts.slice(-5000),
      recentLogs: imapState.recentLogs.slice(0, 300),
      outputFiles: imapState.outputFiles,
      sessionLog: imapState.sessionLog.slice(0, 60),
      updatedAt: imapState.updatedAt,
      rawTextSampleCount: imapState.rawAccountLines.length,
    },
    reliability: reliabilityEngine.getLiveDashboardMetrics(jobData),
  };
}

export function autoResumeInterruptedJobsIfNeeded(): { resumedSmtp: boolean; resumedImap: boolean } {
  let resumedSmtp = false;
  let resumedImap = false;
  const config = reliabilityEngine.getConfig();
  if (!config.autoResumeOnCrash) return { resumedSmtp, resumedImap };

  if (smtpState.total > 0 && smtpState.completedIndices.length < smtpState.total && smtpState.state === 'STOPPED') {
    try {
      startSmtpBackgroundJob({
        lines: smtpState.rawLines,
        mailTo: smtpState.mailTo,
        workers: smtpState.workers,
        timeoutSec: smtpState.timeoutSec,
        ratePerSec: smtpState.ratePerSec,
        dryRun: smtpState.dryRun,
        resume: true,
      });
      resumedSmtp = true;
      appendSessionLogLine(smtpState.sessionLog, 'INFO', 'Auto-resumed interrupted SMTP job from checkpoint.');
    } catch (err) {
      console.warn('Auto-resume SMTP job failed:', err);
    }
  }

  if (imapState.total > 0 && imapState.completedIndices.length < imapState.total && imapState.state === 'STOPPED') {
    try {
      startImapBackgroundJob({
        accountLines: imapState.rawAccountLines,
        folderMode: imapState.folderMode,
        maxMsgsPerFolder: imapState.maxMsgsPerFolder,
        workers: imapState.workers,
        domainFilter: imapState.domainFilter,
        lowercaseEmails: imapState.lowercaseEmails,
        autosave: imapState.autosave,
        resume: true,
      });
      resumedImap = true;
      appendSessionLogLine(imapState.sessionLog, 'INFO', 'Auto-resumed interrupted IMAP job from checkpoint.');
    } catch (err) {
      console.warn('Auto-resume IMAP job failed:', err);
    }
  }

  return { resumedSmtp, resumedImap };
}

export function startSmtpBackgroundJob(params: {
  lines: string[];
  mailTo: string;
  workers: number;
  timeoutSec: number;
  ratePerSec: number;
  dryRun: boolean;
  resume?: boolean;
}): ReturnType<typeof getPersistentJobsStatus>['smtp'] {
  const cleanLines = Array.from(
    new Set(
      params.lines
        .map((l) => l.trim())
        .filter((l) => Boolean(l) && !l.startsWith('#'))
    )
  ).slice(0, 100000);

  if (cleanLines.length === 0) {
    throw new Error('Provide at least one SMTP line.');
  }

  // Cancel any previous run token cleanly
  const myToken = ++smtpRunToken;
  const runId = `smtp_${Date.now().toString(36)}`;
  const relCfg = reliabilityEngine.getConfig();
  const maxConc = Math.max(1, Math.min(20, Number(relCfg.maxWorkerConcurrency) || 8));
  const workers = Math.max(1, Math.min(maxConc, Number(params.workers) || 6));
  const timeoutSec = Math.max(3, Math.min(60, Number(params.timeoutSec) || 12));
  const ratePerSec = Number.isFinite(params.ratePerSec) && params.ratePerSec > 0 ? params.ratePerSec : 0;

  const canResume =
    Boolean(params.resume) &&
    smtpState.rawLines.length > 0 &&
    smtpState.completedIndices.length < cleanLines.length &&
    smtpState.rawLines.length === cleanLines.length;

  if (!canResume) {
    smtpState = {
      ...createDefaultSmtpState(),
      runId,
      state: 'RUNNING',
      networkOnline: true,
      retryInSec: 0,
      statusMessage: `RUNNING (${workers} workers · 0/${cleanLines.length})`,
      total: cleanLines.length,
      pending: cleanLines.length,
      workers,
      timeoutSec,
      ratePerSec,
      dryRun: params.dryRun,
      mailTo: params.mailTo || 'yourmail@mail.com',
      rawLines: cleanLines,
    };
  } else {
    smtpState.runId = runId;
    smtpState.state = 'RUNNING';
    smtpState.networkOnline = true;
    smtpState.retryInSec = 0;
    smtpState.workers = workers;
    smtpState.timeoutSec = timeoutSec;
    smtpState.ratePerSec = ratePerSec;
    smtpState.dryRun = params.dryRun;
    smtpState.mailTo = params.mailTo || smtpState.mailTo;
    smtpState.statusMessage = `RESUMED (${smtpState.done}/${smtpState.total})`;
  }

  appendSessionLogLine(
    smtpState.sessionLog,
    'INFO',
    `${canResume ? 'Resumed' : 'Started'} decoupled SMTP job (${smtpState.done}/${smtpState.total}, workers=${workers}, timeout=${timeoutSec}s)`
  );
  persistSmtpCheckpointAtomic(true);

  const completedSet = new Set(smtpState.completedIndices);
  const pendingQueue: number[] = [];
  for (let i = 0; i < smtpState.rawLines.length; i++) {
    if (!completedSet.has(i)) pendingQueue.push(i);
  }

  const intervalMs = ratePerSec > 0 ? 1000 / ratePerSec : 0;
  let nextRateSlot = Date.now();
  let networkPausePromise: Promise<boolean> | null = null;
  let flushCounter = 0;

  const acquireRateSlot = async () => {
    // Dynamic anti-lag protection: if RAM/CPU pressure exceeds threshold, inject pacing delay
    const antiLagMs = reliabilityEngine.getAntiLagDelayMs();
    if (antiLagMs > 0) {
      await sleep(antiLagMs);
    }

    if (intervalMs <= 0) return;
    const now = Date.now();
    const waitMs = Math.max(0, nextRateSlot - now);
    nextRateSlot = Math.max(now, nextRateSlot) + intervalMs;
    if (waitMs > 0) await sleep(waitMs);
  };

  const coordinateNetworkPause = async (): Promise<boolean> => {
    if (networkPausePromise) return networkPausePromise;
    networkPausePromise = (async () => {
      const actuallyOnline = await probeInternetConnectivity();
      if (actuallyOnline) {
        return true;
      }
      smtpState.state = 'PAUSED_OFFLINE';
      smtpState.networkOnline = false;
      smtpState.statusMessage = 'OFFLINE — Auto-retrying connectivity...';
      persistSmtpCheckpointAtomic(true);

      const recovered = await waitForNetworkRecovery(
        () => smtpRunToken !== myToken || shuttingDown,
        (online, retrySec) => {
          if (smtpRunToken !== myToken) return;
          smtpState.networkOnline = online;
          smtpState.retryInSec = retrySec;
          smtpState.statusMessage = online
            ? `RESUMING (${smtpState.done}/${smtpState.total})`
            : `OFFLINE — Auto-resume check in ${retrySec}s (Pending: ${smtpState.pending})`;
        },
        (msg) => {
          appendSessionLogLine(smtpState.sessionLog, 'WARN', msg);
        }
      );

      if (recovered && smtpRunToken === myToken && !shuttingDown) {
        smtpState.state = 'RUNNING';
        smtpState.networkOnline = true;
        smtpState.retryInSec = 0;
        smtpState.statusMessage = `RUNNING (${smtpState.done}/${smtpState.total})`;
        persistSmtpCheckpointAtomic(false);
      }
      return recovered;
    })().finally(() => {
      networkPausePromise = null;
    });
    return networkPausePromise;
  };

  const runWorker = async () => {
    while (smtpRunToken === myToken && !shuttingDown) {
      reliabilityEngine.recordWatchdogHeartbeat();
      if (smtpState.state === 'PAUSED_OFFLINE') {
        await sleep(350);
        continue;
      }
      const antiLag = reliabilityEngine.getAntiLagDelayMs();
      if (antiLag > 0) {
        await sleep(antiLag);
      }

      const idx = pendingQueue.shift();
      if (idx === undefined) break;

      const rawLine = smtpState.rawLines[idx];
      try {
        const parsed = parseSmtpLine(rawLine);
        if (!parsed) {
          smtpState.completedIndices.push(idx);
          smtpState.done++;
          smtpState.fail++;
          smtpState.invalidLines.push(`${redactSecretFromLine(rawLine)} # Invalid format`);
          smtpState.marketplaceRows.push({
            host: '-',
            username: '-',
            port: '-',
            status: 'INVALID_FORMAT',
            testedAt: new Date().toISOString(),
          });
          smtpState.recentRows.unshift({
            status: 'FAIL',
            host: '-',
            username: redactSecretFromLine(rawLine),
            port: '-',
            solution: 'Invalid line format (expected host|user|pass or user|pass|)',
            raw: rawLine,
            testedAt: new Date().toISOString(),
          });
        } else {
          await acquireRateSlot();
          if (smtpRunToken !== myToken || shuttingDown) {
            pendingQueue.unshift(idx);
            break;
          }

          const res = await testSingleSmtpEntry({
            host: parsed.host,
            username: parsed.username,
            password: parsed.password,
            mailFrom: parsed.mailFrom,
            mailTo: smtpState.mailTo,
            timeoutSec: smtpState.timeoutSec,
            dryRun: smtpState.dryRun,
          });

          if (smtpRunToken !== myToken || shuttingDown) {
            pendingQueue.unshift(idx);
            break;
          }

          if (!res.success && isLikelyNetworkDropError(res.error)) {
            const recovered = await coordinateNetworkPause();
            if (!recovered || smtpRunToken !== myToken || shuttingDown) {
              // Put back into queue cleanly so it isn't marked failed!
              pendingQueue.unshift(idx);
              break;
            }
            // Retry this item once immediately after internet returns
            pendingQueue.unshift(idx);
            continue;
          }

          if (res.success) {
            smtpState.completedIndices.push(idx);
            smtpState.done++;
            smtpState.ok++;
            const fullFmt = `${parsed.host}|${parsed.username}|${parsed.password}`;
            const userPassFmt = `${parsed.username}|${parsed.password}`;
            smtpState.validRawLines.push(fullFmt);
            smtpState.validUserPassLines.push(userPassFmt);
            smtpState.marketplaceRows.push({
              host: parsed.host,
              username: parsed.username,
              port: String(res.usedPort ?? 587),
              status: 'WORKING',
              testedAt: new Date().toISOString(),
            });
            smtpState.recentRows.unshift({
              status: 'VALID',
              host: parsed.host,
              username: parsed.username,
              port: res.usedPort ?? '-',
              solution: smtpState.dryRun ? 'Login OK (Dry-Run)' : 'Test Email Sent',
              raw: rawLine,
              testedAt: new Date().toISOString(),
            });
            appendSessionLogLine(
              smtpState.sessionLog,
              'INFO',
              `VALID ${parsed.username} via ${parsed.host}:${res.usedPort ?? '-'}`
            );
          } else {
            const retryDecision = reliabilityEngine.handleTaskFailure({
              kind: 'smtp',
              taskId: `${smtpState.runId}:smtp:${idx}`,
              rawLine: redactSecretFromLine(rawLine),
              error: res.error || 'SMTP verification failed',
            });
            if (retryDecision.shouldRetry && smtpRunToken === myToken && !shuttingDown) {
              appendSessionLogLine(
                smtpState.sessionLog,
                'WARN',
                `RETRY #${retryDecision.attempts} (${retryDecision.retryDelayMs}ms) ${parsed.username}: ${res.error.slice(0, 100)}`
              );
              await sleep(Math.min(retryDecision.retryDelayMs, 15000));
              if (smtpRunToken !== myToken || shuttingDown) {
                pendingQueue.unshift(idx);
                break;
              }
              pendingQueue.push(idx);
              continue;
            }

            smtpState.completedIndices.push(idx);
            smtpState.done++;
            smtpState.fail++;
            smtpState.invalidLines.push(`${redactSecretFromLine(rawLine)} # ${res.error}`);
            smtpState.marketplaceRows.push({
              host: parsed.host,
              username: parsed.username,
              port: String(res.usedPort ?? '-'),
              status: 'INVALID',
              testedAt: new Date().toISOString(),
            });
            smtpState.recentRows.unshift({
              status: 'FAIL',
              host: parsed.host,
              username: parsed.username,
              port: res.usedPort ?? '-',
              solution: res.error || 'Failed',
              raw: rawLine,
              testedAt: new Date().toISOString(),
            });
            appendSessionLogLine(
              smtpState.sessionLog,
              'WARN',
              `FAIL ${parsed.username} via ${parsed.host} (attempts=${retryDecision.attempts}): ${res.error.slice(0, 120)}`
            );
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isLikelyNetworkDropError(msg)) {
          const recovered = await coordinateNetworkPause();
          if (recovered && smtpRunToken === myToken && !shuttingDown) {
            pendingQueue.unshift(idx);
            continue;
          }
          pendingQueue.unshift(idx);
          break;
        }
        const retryDecision = reliabilityEngine.handleTaskFailure({
          kind: 'smtp',
          taskId: `${smtpState.runId}:smtp:${idx}`,
          rawLine: redactSecretFromLine(rawLine),
          error: msg,
        });
        if (retryDecision.shouldRetry && smtpRunToken === myToken && !shuttingDown) {
          await sleep(Math.min(retryDecision.retryDelayMs, 15000));
          if (smtpRunToken !== myToken || shuttingDown) {
            pendingQueue.unshift(idx);
            break;
          }
          pendingQueue.push(idx);
          continue;
        }
        smtpState.completedIndices.push(idx);
        smtpState.done++;
        smtpState.fail++;
        smtpState.invalidLines.push(`${redactSecretFromLine(rawLine)} # ${msg}`);
        appendSessionLogLine(smtpState.sessionLog, 'ERROR', `Item error (${redactSecretFromLine(rawLine)}): ${msg}`);
      }

      if (smtpState.recentRows.length > 350) smtpState.recentRows.length = 350;
      smtpState.pending = Math.max(0, smtpState.total - smtpState.completedIndices.length);
      if (smtpState.state === 'RUNNING') {
        smtpState.statusMessage = `RUNNING (${smtpState.done}/${smtpState.total})`;
      }

      flushCounter++;
      if (flushCounter >= 3 || pendingQueue.length === 0) {
        flushCounter = 0;
        persistSmtpCheckpointAtomic(true);
      }
    }
  };

  const workerCount = Math.min(workers, Math.max(1, pendingQueue.length));
  const runPromise = Promise.all(
    Array.from({ length: workerCount }, () => runWorker())
  ).then(async () => {
    if (smtpRunToken === myToken) {
      if (smtpState.completedIndices.length >= smtpState.total && smtpState.total > 0) {
        smtpState.state = 'COMPLETED';
        smtpState.statusMessage = `COMPLETED (${smtpState.ok} Valid · ${smtpState.fail} Failed)`;
        appendSessionLogLine(
          smtpState.sessionLog,
          'INFO',
          `SMTP run completed: ${smtpState.ok}/${smtpState.total} working.`
        );
        addHistoryLog({
          category: 'smtp',
          action: `MH.it Persistent SMTP Job (${smtpState.ok}/${smtpState.total} Valid)`,
          detail: `Outputs saved atomically to MH_it_Reports/output/`,
          status: smtpState.ok > 0 ? 'success' : 'warning',
        });
      } else if (smtpState.state === 'RUNNING' || smtpState.state === 'PAUSED_OFFLINE') {
        smtpState.state = 'STOPPED';
        smtpState.statusMessage = `STOPPED (Checkpoint: ${smtpState.done}/${smtpState.total})`;
      }
      persistSmtpCheckpointAtomic(true);
      try {
        await dispatchToWindowsBridge(
          {
            action: 'save_report_files',
            files: [
              {
                filename: 'working_smtp_full.txt',
                content: smtpState.validRawLines.join('\n') + (smtpState.validRawLines.length ? '\n' : ''),
              },
              {
                filename: 'working_user_pass.txt',
                content:
                  smtpState.validUserPassLines.join('\n') +
                  (smtpState.validUserPassLines.length ? '\n' : ''),
              },
            ],
          },
          4000
        );
      } catch {
        // Windows bridge optional
      }
    }
  });

  smtpActivePromises.add(runPromise);
  void runPromise.finally(() => smtpActivePromises.delete(runPromise));

  return getPersistentJobsStatus().smtp;
}

export function stopSmtpBackgroundJob(): ReturnType<typeof getPersistentJobsStatus>['smtp'] {
  smtpRunToken++;
  if (smtpState.state === 'RUNNING' || smtpState.state === 'PAUSED_OFFLINE') {
    smtpState.state = 'STOPPED';
    smtpState.networkOnline = true;
    smtpState.retryInSec = 0;
    smtpState.statusMessage = `STOPPED (Checkpoint: ${smtpState.done}/${smtpState.total})`;
    appendSessionLogLine(
      smtpState.sessionLog,
      'WARN',
      `User stopped SMTP job cleanly at ${smtpState.done}/${smtpState.total}.`
    );
    persistSmtpCheckpointAtomic(true);
  }
  return getPersistentJobsStatus().smtp;
}

export function startImapBackgroundJob(params: {
  accountLines: string[];
  folderMode: 'BOTH' | 'INBOX' | 'SENT';
  maxMsgsPerFolder: number;
  workers: number;
  domainFilter: string;
  lowercaseEmails: boolean;
  autosave: boolean;
  resume?: boolean;
}): ReturnType<typeof getPersistentJobsStatus>['imap'] {
  const cleanAccounts = Array.from(
    new Set(
      params.accountLines
        .map((l) => l.trim())
        .filter((l) => Boolean(l) && !l.startsWith('#'))
    )
  ).slice(0, 50000);

  if (cleanAccounts.length === 0) {
    throw new Error('Provide at least one IMAP account line.');
  }

  const myToken = ++imapRunToken;
  const runId = `imap_${Date.now().toString(36)}`;
  const relCfg = reliabilityEngine.getConfig();
  const maxConc = Math.max(1, Math.min(15, Number(relCfg.maxWorkerConcurrency) || 6));
  const workers = Math.max(1, Math.min(maxConc, Number(params.workers) || 6));
  const maxMsgs = Math.max(50, Math.min(100000, Number(params.maxMsgsPerFolder) || 10000));

  const canResume =
    Boolean(params.resume) &&
    imapState.rawAccountLines.length > 0 &&
    imapState.completedIndices.length < cleanAccounts.length &&
    imapState.rawAccountLines.length === cleanAccounts.length;

  if (!canResume) {
    imapState = {
      ...createDefaultImapState(),
      runId,
      state: 'RUNNING',
      networkOnline: true,
      retryInSec: 0,
      statusMessage: `RUNNING (${workers} workers · 0/${cleanAccounts.length})`,
      total: cleanAccounts.length,
      pending: cleanAccounts.length,
      workers,
      folderMode: params.folderMode,
      maxMsgsPerFolder: maxMsgs,
      domainFilter: params.domainFilter || '',
      lowercaseEmails: params.lowercaseEmails,
      autosave: params.autosave,
      rawAccountLines: cleanAccounts,
    };
  } else {
    imapState.runId = runId;
    imapState.state = 'RUNNING';
    imapState.networkOnline = true;
    imapState.retryInSec = 0;
    imapState.workers = workers;
    imapState.folderMode = params.folderMode;
    imapState.maxMsgsPerFolder = maxMsgs;
    imapState.domainFilter = params.domainFilter || '';
    imapState.lowercaseEmails = params.lowercaseEmails;
    imapState.autosave = params.autosave;
    imapState.statusMessage = `RESUMED (${imapState.done}/${imapState.total})`;
  }

  appendSessionLogLine(
    imapState.sessionLog,
    'INFO',
    `${canResume ? 'Resumed' : 'Started'} decoupled IMAP extraction (${imapState.done}/${imapState.total}, workers=${workers})`
  );
  persistImapCheckpointAtomic(true);

  const completedSet = new Set(imapState.completedIndices);
  const pendingQueue: number[] = [];
  for (let i = 0; i < imapState.rawAccountLines.length; i++) {
    if (!completedSet.has(i)) pendingQueue.push(i);
  }
  const seenEmails = new Set(imapState.contacts.map((c) => c.email.toLowerCase()));
  let networkPausePromise: Promise<boolean> | null = null;
  let flushCounter = 0;

  const coordinateNetworkPause = async (): Promise<boolean> => {
    if (networkPausePromise) return networkPausePromise;
    networkPausePromise = (async () => {
      const online = await probeInternetConnectivity();
      if (online) return true;

      imapState.state = 'PAUSED_OFFLINE';
      imapState.networkOnline = false;
      imapState.statusMessage = 'OFFLINE — Auto-retrying connectivity...';
      persistImapCheckpointAtomic(true);

      const recovered = await waitForNetworkRecovery(
        () => imapRunToken !== myToken || shuttingDown,
        (isOnline, retrySec) => {
          if (imapRunToken !== myToken) return;
          imapState.networkOnline = isOnline;
          imapState.retryInSec = retrySec;
          imapState.statusMessage = isOnline
            ? `RESUMING (${imapState.done}/${imapState.total})`
            : `OFFLINE — Auto-resume check in ${retrySec}s (Pending: ${imapState.pending})`;
        },
        (msg) => appendSessionLogLine(imapState.sessionLog, 'WARN', msg)
      );

      if (recovered && imapRunToken === myToken && !shuttingDown) {
        imapState.state = 'RUNNING';
        imapState.networkOnline = true;
        imapState.retryInSec = 0;
        imapState.statusMessage = `RUNNING (${imapState.done}/${imapState.total})`;
        persistImapCheckpointAtomic(false);
      }
      return recovered;
    })().finally(() => {
      networkPausePromise = null;
    });
    return networkPausePromise;
  };

  const runWorker = async () => {
    while (imapRunToken === myToken && !shuttingDown) {
      reliabilityEngine.recordWatchdogHeartbeat();
      if (imapState.state === 'PAUSED_OFFLINE') {
        await sleep(350);
        continue;
      }
      const antiLag = reliabilityEngine.getAntiLagDelayMs();
      if (antiLag > 0) {
        await sleep(antiLag);
      }

      const idx = pendingQueue.shift();
      if (idx === undefined) break;

      const rawAcc = imapState.rawAccountLines[idx];
      try {
        const parsed = parseImapAccountLine(rawAcc);
        if (!parsed) {
          imapState.completedIndices.push(idx);
          imapState.done++;
          imapState.failAccs++;
          imapState.recentLogs.unshift({
            status: 'FAIL',
            account: redactSecretFromLine(rawAcc),
            server: '-',
            found: 0,
            detail: 'Invalid line format',
            raw: rawAcc,
            checkedAt: new Date().toISOString(),
          });
        } else {
          const res = await fetchSingleImapAccountContacts({
            emailAddr: parsed.email,
            password: parsed.password,
            customHost: parsed.customHost,
            folderMode: imapState.folderMode,
            maxMsgsPerFolder: imapState.maxMsgsPerFolder,
            timeoutSec: 18,
            domainFilter: imapState.domainFilter,
            lowercaseEmails: imapState.lowercaseEmails,
          });

          if (imapRunToken !== myToken || shuttingDown) {
            pendingQueue.unshift(idx);
            break;
          }

          if (!res.ok && isLikelyNetworkDropError(res.detail)) {
            const recovered = await coordinateNetworkPause();
            if (!recovered || imapRunToken !== myToken || shuttingDown) {
              pendingQueue.unshift(idx);
              break;
            }
            pendingQueue.unshift(idx);
            continue;
          }

          if (res.ok) {
            imapState.completedIndices.push(idx);
            imapState.done++;
            imapState.okAccs++;
            imapState.validImapRawLines.push(rawAcc);
            for (const p of res.pairs) {
              const key = p.email.toLowerCase();
              if (!seenEmails.has(key)) {
                seenEmails.add(key);
                const dom = p.email.includes('@') ? p.email.split('@').pop() || '' : '';
                imapState.contacts.push({
                  idx: imapState.contacts.length + 1,
                  email: p.email,
                  name: p.name || '-',
                  domain: dom,
                });
              }
            }
            appendSessionLogLine(
              imapState.sessionLog,
              'INFO',
              `IMAP OK ${parsed.email} (${res.foundCount} contacts)`
            );
            imapState.recentLogs.unshift({
              status: 'OK',
              account: parsed.email,
              server: res.serverUsed,
              found: res.foundCount,
              detail: res.detail,
              raw: rawAcc,
              checkedAt: new Date().toISOString(),
            });
          } else {
            const retryDecision = reliabilityEngine.handleTaskFailure({
              kind: 'imap',
              taskId: `${imapState.runId}:imap:${idx}`,
              rawLine: redactSecretFromLine(rawAcc),
              error: res.detail || 'IMAP check failed',
            });
            if (retryDecision.shouldRetry && imapRunToken === myToken && !shuttingDown) {
              appendSessionLogLine(
                imapState.sessionLog,
                'WARN',
                `IMAP RETRY #${retryDecision.attempts} (${retryDecision.retryDelayMs}ms) ${parsed.email}: ${res.detail.slice(0, 100)}`
              );
              await sleep(Math.min(retryDecision.retryDelayMs, 15000));
              if (imapRunToken !== myToken || shuttingDown) {
                pendingQueue.unshift(idx);
                break;
              }
              pendingQueue.push(idx);
              continue;
            }
            imapState.completedIndices.push(idx);
            imapState.done++;
            imapState.failAccs++;
            appendSessionLogLine(
              imapState.sessionLog,
              'WARN',
              `IMAP FAIL ${parsed.email} (attempts=${retryDecision.attempts}): ${res.detail.slice(0, 120)}`
            );
            imapState.recentLogs.unshift({
              status: 'FAIL',
              account: parsed.email,
              server: res.serverUsed,
              found: res.foundCount,
              detail: res.detail,
              raw: rawAcc,
              checkedAt: new Date().toISOString(),
            });
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isLikelyNetworkDropError(msg)) {
          const recovered = await coordinateNetworkPause();
          if (recovered && imapRunToken === myToken && !shuttingDown) {
            pendingQueue.unshift(idx);
            continue;
          }
          pendingQueue.unshift(idx);
          break;
        }
        const retryDecision = reliabilityEngine.handleTaskFailure({
          kind: 'imap',
          taskId: `${imapState.runId}:imap:${idx}`,
          rawLine: redactSecretFromLine(rawAcc),
          error: msg,
        });
        if (retryDecision.shouldRetry && imapRunToken === myToken && !shuttingDown) {
          await sleep(Math.min(retryDecision.retryDelayMs, 15000));
          if (imapRunToken !== myToken || shuttingDown) {
            pendingQueue.unshift(idx);
            break;
          }
          pendingQueue.push(idx);
          continue;
        }
        imapState.completedIndices.push(idx);
        imapState.done++;
        imapState.failAccs++;
        appendSessionLogLine(imapState.sessionLog, 'ERROR', `IMAP item error: ${msg}`);
      }

      if (imapState.recentLogs.length > 350) imapState.recentLogs.length = 350;
      imapState.pending = Math.max(0, imapState.total - imapState.completedIndices.length);
      if (imapState.state === 'RUNNING') {
        imapState.statusMessage = `RUNNING (${imapState.done}/${imapState.total} · ${imapState.contacts.length} contacts)`;
      }

      flushCounter++;
      if (flushCounter >= 2 || pendingQueue.length === 0) {
        flushCounter = 0;
        persistImapCheckpointAtomic(true);
      }
    }
  };

  const workerCount = Math.min(workers, Math.max(1, pendingQueue.length));
  const runPromise = Promise.all(
    Array.from({ length: workerCount }, () => runWorker())
  ).then(() => {
    if (imapRunToken === myToken) {
      if (imapState.completedIndices.length >= imapState.total && imapState.total > 0) {
        imapState.state = 'COMPLETED';
        imapState.statusMessage = `COMPLETED (${imapState.okAccs}/${imapState.total} OK · ${imapState.contacts.length} contacts)`;
        appendSessionLogLine(
          imapState.sessionLog,
          'INFO',
          `IMAP run completed: ${imapState.contacts.length} unique contacts saved atomically.`
        );
        addHistoryLog({
          category: 'security',
          action: `MH.it Persistent IMAP Job (${imapState.okAccs}/${imapState.total} OK · ${imapState.contacts.length} Contacts)`,
          detail: 'All contacts deduplicated and saved atomically to MH_it_Reports/output/ALL_DATA/',
          status: imapState.okAccs > 0 ? 'success' : 'warning',
        });
      } else if (imapState.state === 'RUNNING' || imapState.state === 'PAUSED_OFFLINE') {
        imapState.state = 'STOPPED';
        imapState.statusMessage = `STOPPED (Checkpoint: ${imapState.done}/${imapState.total})`;
      }
      persistImapCheckpointAtomic(true);
    }
  });

  imapActivePromises.add(runPromise);
  void runPromise.finally(() => imapActivePromises.delete(runPromise));

  return getPersistentJobsStatus().imap;
}

export function stopImapBackgroundJob(): ReturnType<typeof getPersistentJobsStatus>['imap'] {
  imapRunToken++;
  if (imapState.state === 'RUNNING' || imapState.state === 'PAUSED_OFFLINE') {
    imapState.state = 'STOPPED';
    imapState.networkOnline = true;
    imapState.retryInSec = 0;
    imapState.statusMessage = `STOPPED (Checkpoint: ${imapState.done}/${imapState.total})`;
    appendSessionLogLine(
      imapState.sessionLog,
      'WARN',
      `User stopped IMAP job cleanly at ${imapState.done}/${imapState.total}.`
    );
    persistImapCheckpointAtomic(true);
  }
  return getPersistentJobsStatus().imap;
}

export function scanWorkspaceInputFolder(relativeSubdir = 'MH_it_Reports/input'): {
  folder: string;
  filesScanned: number;
  totalUniqueLines: number;
  lines: string[];
} {
  const baseAbs = path.resolve(WORKSPACE_ROOT);
  const cleanRel = String(relativeSubdir || 'MH_it_Reports/input')
    .replace(/^[/\\]+/, '')
    .trim();
  const targetAbs = path.resolve(baseAbs, cleanRel);

  if (targetAbs !== baseAbs && !targetAbs.startsWith(baseAbs + path.sep)) {
    throw new Error('Folder path must stay strictly inside workspace directory.');
  }

  fs.mkdirSync(targetAbs, { recursive: true });
  const seen = new Set<string>();
  const uniqueLines: string[] = [];
  let filesScanned = 0;

  const entries = fs.readdirSync(targetAbs, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!['.txt', '.csv', '.tsv', '.log'].includes(ext)) continue;
    filesScanned++;
    const content = fs.readFileSync(path.join(targetAbs, entry.name), 'utf-8');
    for (const raw of content.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      if (!seen.has(line)) {
        seen.add(line);
        uniqueLines.push(line);
      }
      if (uniqueLines.length >= 100000) break;
    }
    if (uniqueLines.length >= 100000) break;
  }

  return {
    folder: path.relative(baseAbs, targetAbs) || '.',
    filesScanned,
    totalUniqueLines: uniqueLines.length,
    lines: uniqueLines,
  };
}

export async function shutdownMhJobsGracefully(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  smtpRunToken++;
  imapRunToken++;

  if (smtpState.state === 'RUNNING' || smtpState.state === 'PAUSED_OFFLINE') {
    smtpState.state = 'STOPPED';
    smtpState.statusMessage = `STOPPED ON SHUTDOWN (Checkpoint: ${smtpState.done}/${smtpState.total})`;
    appendSessionLogLine(smtpState.sessionLog, 'INFO', 'Graceful shutdown flushed SMTP state.');
  }
  if (imapState.state === 'RUNNING' || imapState.state === 'PAUSED_OFFLINE') {
    imapState.state = 'STOPPED';
    imapState.statusMessage = `STOPPED ON SHUTDOWN (Checkpoint: ${imapState.done}/${imapState.total})`;
    appendSessionLogLine(imapState.sessionLog, 'INFO', 'Graceful shutdown flushed IMAP state.');
  }

  await Promise.race([
    Promise.allSettled([...smtpActivePromises, ...imapActivePromises]),
    sleep(2500),
  ]);

  persistSmtpCheckpointAtomic(true);
  persistImapCheckpointAtomic(true);
  try {
    reliabilityEngine.gracefulShutdown();
  } catch {
    // ignore
  }
}
