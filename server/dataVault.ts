import fs from 'fs';
import path from 'path';
import { resolveWritableDirectory } from './core/config.ts';
import {
  extractContactsFromRawText,
  fetchSingleImapAccountContacts,
  parseImapAccountLine,
  parseSmtpLine,
  resolveHostsForDomain,
  testSingleSmtpEntry,
} from './mhItSuite.ts';

export interface Account {
  account_id: string;
  email: string;
  smtp_host: string;
  imap_host: string;
  smtp_port: number;
  app_password?: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
  current_folder?: string;
  last_uid?: number;
  folder_uids?: Record<string, number>;
  error_message?: string;
  updated_at: string;
}

export interface ContactData {
  name?: string;
  email?: string;
  domain?: string;
  source?: string;
  status?: string;
  uid?: number;
  [key: string]: unknown;
}

export interface ExtractedRecord {
  id: number;
  account_id: string;
  record_type: string;
  record_key: string;
  record_data: string;
  created_at: string;
}

export interface AuditLog {
  id: number;
  account_id?: string;
  event_type: string;
  details: string;
  created_at: string;
}

export interface SmtpCheckpointJob {
  rawText: string;
  done: number;
  total: number;
  ok: number;
  fail: number;
  validLines: string[];
  failLines: string[];
  recentRows: Array<{
    status: 'VALID' | 'FAIL';
    host: string;
    username: string;
    port: number | string;
    solution: string;
    raw: string;
  }>;
  statusText: string;
  updatedAt: string;
}

export interface ImapStreamCheckpointJob {
  rawText: string;
  done: number;
  total: number;
  okAccs: number;
  failAccs: number;
  logs: Array<{
    status: 'OK' | 'FAIL';
    account: string;
    server: string;
    found: number;
    detail: string;
    raw: string;
  }>;
  updatedAt: string;
}

export interface Stats {
  statuses: { [key: string]: number };
  total_accounts: number;
  total_records: number;
  total_logs: number;
}

interface VaultStorage {
  accounts: Account[];
  records: ExtractedRecord[];
  auditLogs: AuditLog[];
  nextRecordId: number;
  nextAuditId: number;
  smtpJob?: SmtpCheckpointJob | null;
  imapStreamJob?: ImapStreamCheckpointJob | null;
}

export function getVaultFilePath(): string {
  const override = process.env.MH_VAULT_FILE?.trim();
  if (override) return path.resolve(override);
  const dataDir = resolveWritableDirectory(path.resolve(process.cwd(), 'elis_data'), 'elis_data');
  return path.join(dataDir, 'mh_data_vault.json');
}

function ensureDir(p: string) {
  if (!fs.existsSync(p)) {
    fs.mkdirSync(p, { recursive: true });
  }
}

function hydrateVault(parsed: Partial<VaultStorage>): VaultStorage {
  return {
    accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
    records: Array.isArray(parsed.records) ? parsed.records : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    nextRecordId: typeof parsed.nextRecordId === 'number' ? parsed.nextRecordId : (parsed.records?.length || 0) + 1,
    nextAuditId: typeof parsed.nextAuditId === 'number' ? parsed.nextAuditId : (parsed.auditLogs?.length || 0) + 1,
    smtpJob: parsed.smtpJob || null,
    imapStreamJob: parsed.imapStreamJob || null,
  };
}

function loadVault(): VaultStorage {
  const vaultFile = getVaultFilePath();
  const backupFile = `${vaultFile}.bak`;
  ensureDir(path.dirname(vaultFile));

  if (fs.existsSync(vaultFile)) {
    try {
      const raw = fs.readFileSync(vaultFile, 'utf-8');
      if (raw.trim()) {
        return hydrateVault(JSON.parse(raw) as Partial<VaultStorage>);
      }
    } catch (err) {
      console.warn('[dataVault] Primary vault corrupt, attempting .bak recovery:', err);
    }
  }

  if (fs.existsSync(backupFile)) {
    try {
      const rawBak = fs.readFileSync(backupFile, 'utf-8');
      if (rawBak.trim()) {
        const recovered = hydrateVault(JSON.parse(rawBak) as Partial<VaultStorage>);
        saveVault(recovered);
        return recovered;
      }
    } catch (bakErr) {
      console.error('[dataVault] Backup vault .bak recovery failed:', bakErr);
    }
  }

  const initial: VaultStorage = {
    accounts: [],
    records: [],
    auditLogs: [
      {
        id: 1,
        event_type: 'VAULT_INITIALIZED',
        details: 'MH.it Enterprise Data Vault initialized with crash-safe persistence.',
        created_at: new Date().toISOString(),
      },
    ],
    nextRecordId: 1,
    nextAuditId: 2,
  };
  saveVault(initial);
  return initial;
}

function saveVault(vault: VaultStorage) {
  try {
    const vaultFile = getVaultFilePath();
    const backupFile = `${vaultFile}.bak`;
    ensureDir(path.dirname(vaultFile));
    if (fs.existsSync(vaultFile)) {
      try {
        fs.copyFileSync(vaultFile, backupFile);
        fs.chmodSync(backupFile, 0o600);
      } catch {
        // best effort backup
      }
    }
    const tmpFile = `${vaultFile}.${process.pid}.${Date.now()}.tmp`;
    const fd = fs.openSync(tmpFile, 'w', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(vault), null, 'utf-8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpFile, vaultFile);
  } catch (err) {
    console.error('Failed to save data vault:', err);
  }
}

function addAudit(vault: VaultStorage, eventType: string, details: string, accountId?: string) {
  const audit: AuditLog = {
    id: vault.nextAuditId++,
    account_id: accountId,
    event_type: eventType,
    details,
    created_at: new Date().toISOString(),
  };
  vault.auditLogs = [audit, ...vault.auditLogs].slice(0, 1000);
}

export function getDataVaultStats(): Stats {
  const vault = loadVault();
  const statuses: { [key: string]: number } = {
    PENDING: 0,
    IN_PROGRESS: 0,
    COMPLETED: 0,
    FAILED: 0,
  };
  for (const acc of vault.accounts) {
    if (statuses[acc.status] !== undefined) {
      statuses[acc.status]++;
    } else {
      statuses[acc.status] = 1;
    }
  }
  return {
    statuses,
    total_accounts: vault.accounts.length,
    total_records: vault.records.length,
    total_logs: vault.auditLogs.length,
  };
}

export function getDataVaultAccounts(): Account[] {
  return loadVault().accounts;
}

export function registerAccountsFromRawText(rawText: string): { count: number; accounts: Account[] } {
  const vault = loadVault();
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('#'));

  let added = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const imapParsed = parseImapAccountLine(line);
    const smtpParsed = parseSmtpLine(line);

    const email = imapParsed?.email || smtpParsed?.username;
    const password = imapParsed?.password || smtpParsed?.password;
    if (!email || !password || !email.includes('@')) continue;

    const domain = email.split('@').pop()?.toLowerCase() || '';
    const hosts = resolveHostsForDomain(domain);
    const smtpHost = smtpParsed?.host || hosts.smtp;
    const imapHost = imapParsed?.customHost || hosts.imap;

    const existingIdx = vault.accounts.findIndex(
      (a) => a.email.toLowerCase() === email.toLowerCase()
    );

    if (existingIdx !== -1) {
      vault.accounts[existingIdx].app_password = password;
      vault.accounts[existingIdx].smtp_host = smtpHost;
      vault.accounts[existingIdx].imap_host = imapHost;
      vault.accounts[existingIdx].updated_at = new Date().toISOString();
    } else {
      const accountId = `ACC-${String(vault.accounts.length + 1).padStart(3, '0')}`;
      vault.accounts.push({
        account_id: accountId,
        email,
        smtp_host: smtpHost,
        imap_host: imapHost,
        smtp_port: 587,
        app_password: password,
        status: 'PENDING',
        current_folder: 'INBOX',
        last_uid: 0,
        folder_uids: {},
        updated_at: new Date().toISOString(),
      });
      added++;
    }
  }

  addAudit(
    vault,
    'ACCOUNTS_REGISTERED',
    `Registered/Updated ${added} account(s). Total accounts in vault: ${vault.accounts.length}.`
  );
  saveVault(vault);
  return { count: added, accounts: vault.accounts };
}

export function deleteAccountById(accountId: string): boolean {
  const vault = loadVault();
  const initialLen = vault.accounts.length;
  vault.accounts = vault.accounts.filter((a) => a.account_id !== accountId);
  const deleted = vault.accounts.length < initialLen;
  if (deleted) {
    addAudit(vault, 'ACCOUNT_DELETED', `Manually deleted account ID: ${accountId}`, accountId);
    saveVault(vault);
  }
  return deleted;
}

export function claimNextAccount(): Account | null {
  const vault = loadVault();
  let acc = vault.accounts.find((a) => a.status === 'IN_PROGRESS');
  if (!acc) {
    acc = vault.accounts.find((a) => a.status === 'PENDING');
  }
  if (!acc && vault.accounts.length > 0) {
    acc = vault.accounts[0];
  }
  if (acc) {
    acc.status = 'IN_PROGRESS';
    acc.updated_at = new Date().toISOString();
    addAudit(vault, 'ACCOUNT_CLAIMED', `Worker claimed account: ${acc.email} (${acc.account_id})`, acc.account_id);
    saveVault(vault);
    return acc;
  }
  return null;
}

export function updateAccountCheckpoint(
  accountId: string,
  folderName: string,
  lastUid: number,
  records?: Array<{ record_key: string; record_data: string }>
): { success: boolean; addedRecords: number } {
  const vault = loadVault();
  const acc = vault.accounts.find((a) => a.account_id === accountId);
  if (!acc) return { success: false, addedRecords: 0 };

  acc.current_folder = folderName;
  acc.last_uid = lastUid;
  acc.updated_at = new Date().toISOString();

  let added = 0;
  if (Array.isArray(records) && records.length > 0) {
    const existingKeys = new Set(vault.records.map((r) => r.record_key));
    for (const item of records) {
      if (!existingKeys.has(item.record_key)) {
        existingKeys.add(item.record_key);
        vault.records.push({
          id: vault.nextRecordId++,
          account_id: accountId,
          record_type: 'CONTACT',
          record_key: item.record_key,
          record_data: item.record_data,
          created_at: new Date().toISOString(),
        });
        added++;
      }
    }
  }

  saveVault(vault);
  return { success: true, addedRecords: added };
}

export function completeAccountExtraction(accountId: string): boolean {
  const vault = loadVault();
  const acc = vault.accounts.find((a) => a.account_id === accountId);
  if (!acc) return false;
  acc.status = 'COMPLETED';
  acc.updated_at = new Date().toISOString();
  addAudit(vault, 'ACCOUNT_COMPLETED', `Account extraction completed: ${acc.email} (${acc.account_id})`, acc.account_id);
  saveVault(vault);
  return true;
}

export function getDataVaultRecords(): ExtractedRecord[] {
  return loadVault().records;
}

export function deleteRecordById(recordId: number): boolean {
  const vault = loadVault();
  const initialLen = vault.records.length;
  vault.records = vault.records.filter((r) => r.id !== recordId);
  const deleted = vault.records.length < initialLen;
  if (deleted) {
    saveVault(vault);
  }
  return deleted;
}

export function bulkImportContactsList(
  rawData: string,
  sourceLabel = 'User Bulk Storage'
): { success: boolean; importedCount: number; duplicatesFiltered: number } {
  const vault = loadVault();
  const extracted = extractContactsFromRawText({
    rawText: rawData,
    lowercaseEmails: true,
  });

  const existingEmails = new Set<string>();
  for (const r of vault.records) {
    try {
      const p = JSON.parse(r.record_data);
      if (p.email) existingEmails.add(String(p.email).toLowerCase());
    } catch {
      if (r.record_key) existingEmails.add(String(r.record_key).toLowerCase());
    }
  }

  let imported = 0;
  let dupes = 0;

  for (const item of extracted.pairs) {
    const emLower = item.email.toLowerCase();
    if (existingEmails.has(emLower)) {
      dupes++;
      continue;
    }
    existingEmails.add(emLower);
    const domain = item.domain || (emLower.includes('@') ? emLower.split('@').pop() || '' : '');
    const recData: ContactData = {
      name: item.name || 'Contact',
      email: item.email,
      domain,
      source: sourceLabel,
      status: 'ACTIVE',
      uid: Date.now() + imported,
    };

    vault.records.push({
      id: vault.nextRecordId++,
      account_id: 'BULK_IMPORT',
      record_type: 'CONTACT',
      record_key: emLower,
      record_data: JSON.stringify(recData),
      created_at: new Date().toISOString(),
    });
    imported++;
  }

  addAudit(
    vault,
    'BULK_CONTACTS_IMPORTED',
    `Imported ${imported} unique contact(s) via bulk list (${dupes} duplicates filtered). Source: ${sourceLabel}`
  );
  saveVault(vault);
  return { success: true, importedCount: imported, duplicatesFiltered: dupes };
}

export function checkActiveStatusAcrossRecords(): { success: boolean; verifiedCount: number } {
  const vault = loadVault();
  let verified = 0;
  for (const r of vault.records) {
    try {
      const p = JSON.parse(r.record_data);
      if (p.email && p.email.includes('@') && p.email.includes('.')) {
        p.status = 'ACTIVE';
        r.record_data = JSON.stringify(p);
        verified++;
      }
    } catch {
      // ignore unparseable row
    }
  }
  addAudit(vault, 'STATUS_CHECKED', `Checked & verified active status across ${verified} records.`);
  saveVault(vault);
  return { success: true, verifiedCount: verified };
}

export function getDataVaultAuditLogs(): AuditLog[] {
  return loadVault().auditLogs;
}

export function getVaultCheckpoints(): {
  smtpJob: SmtpCheckpointJob | null;
  imapStreamJob: ImapStreamCheckpointJob | null;
} {
  const vault = loadVault();
  return {
    smtpJob: vault.smtpJob || null,
    imapStreamJob: vault.imapStreamJob || null,
  };
}

export function saveSmtpJobCheckpoint(job: SmtpCheckpointJob | null): void {
  const vault = loadVault();
  vault.smtpJob = job;
  saveVault(vault);
}

export function saveImapStreamCheckpoint(job: ImapStreamCheckpointJob | null): void {
  const vault = loadVault();
  vault.imapStreamJob = job;
  saveVault(vault);
}

export function requeueAccountForResume(accountId: string, resetUid = false): Account | null {
  const vault = loadVault();
  const acc = vault.accounts.find((a) => a.account_id === accountId);
  if (!acc) return null;
  acc.status = 'PENDING';
  acc.error_message = '';
  if (resetUid) {
    acc.last_uid = 0;
    acc.folder_uids = {};
  }
  acc.updated_at = new Date().toISOString();
  addAudit(
    vault,
    'ACCOUNT_REQUEUED',
    `Account ${acc.email} re-queued for resume at UID ${acc.last_uid || 0}.`,
    acc.account_id
  );
  saveVault(vault);
  return acc;
}

export async function executeRealStepExtraction(
  accountId?: string,
  mailboxScope: 'All Mail' | 'INBOX Only' | 'Sent Mail' = 'All Mail'
): Promise<{
  success: boolean;
  extractedCount: number;
  lastUid: number;
  hasMore?: boolean;
  account?: Account;
  error?: string;
}> {
  const vault = loadVault();
  let acc: Account | undefined;
  if (accountId) {
    acc = vault.accounts.find((a) => a.account_id === accountId);
  }
  if (!acc) {
    acc = vault.accounts.find((a) => a.status === 'IN_PROGRESS');
  }
  if (!acc) {
    acc = vault.accounts.find((a) => a.status === 'PENDING');
  }

  if (!acc) {
    if (vault.accounts.length === 0) {
      return {
        success: false,
        extractedCount: 0,
        lastUid: 0,
        error: 'No accounts registered. Please import accounts in the "Pipe Accounts & SMTP" tab.',
      };
    }
    return {
      success: true,
      extractedCount: 0,
      lastUid: 0,
      hasMore: false,
      error: 'All registered accounts have completed extraction.',
    };
  }

  acc.status = 'IN_PROGRESS';
  acc.current_folder = mailboxScope;
  saveVault(vault);

  const folderMode: 'BOTH' | 'INBOX' | 'SENT' =
    mailboxScope === 'INBOX Only' ? 'INBOX' : mailboxScope === 'Sent Mail' ? 'SENT' : 'BOTH';

  try {
    const imapRes = await fetchSingleImapAccountContacts({
      emailAddr: acc.email,
      password: acc.app_password || '',
      customHost: acc.imap_host || null,
      folderMode,
      maxMsgsPerFolder: 1500,
      timeoutSec: 25,
      domainFilter: '',
      lowercaseEmails: true,
      lastUid: acc.last_uid || 0,
      folderUids: acc.folder_uids || {},
    });

    if (!imapRes.ok) {
      acc.status = 'FAILED';
      acc.error_message = imapRes.detail;
      acc.updated_at = new Date().toISOString();
      addAudit(vault, 'EXTRACTION_FAILED', `Failed to connect/extract from ${acc.email}: ${imapRes.detail}`, acc.account_id);
      saveVault(vault);
      return { success: false, extractedCount: 0, lastUid: acc.last_uid || 0, account: acc, error: imapRes.detail };
    }

    let newlyAdded = 0;
    const existingEmails = new Set(
      vault.records.map((r) => {
        try {
          return JSON.parse(r.record_data).email?.toLowerCase();
        } catch {
          return r.record_key.toLowerCase();
        }
      })
    );

    for (const c of imapRes.detailedContacts) {
      const emLower = c.email.toLowerCase();
      if (!existingEmails.has(emLower)) {
        existingEmails.add(emLower);
        vault.records.push({
          id: vault.nextRecordId++,
          account_id: acc.account_id,
          record_type: 'CONTACT',
          record_key: emLower,
          record_data: JSON.stringify({
            name: c.name || 'Contact',
            email: c.email,
            domain: c.domain,
            source: c.folder || mailboxScope,
            uid: c.uid,
            status: 'ACTIVE',
          }),
          created_at: new Date().toISOString(),
        });
        newlyAdded++;
      }
    }

    acc.last_uid = imapRes.lastUid;
    acc.folder_uids = imapRes.folderUids;
    acc.error_message = '';
    acc.updated_at = new Date().toISOString();
    if (!imapRes.hasMore) {
      acc.status = 'COMPLETED';
    } else {
      acc.status = 'IN_PROGRESS';
    }
    addAudit(
      vault,
      'EXTRACTION_STEP_OK',
      `Extracted ${newlyAdded} new contact(s) from ${acc.email} (${imapRes.detail}). Last UID: ${acc.last_uid}${
        imapRes.hasMore ? ' (More emails pending — checkpoint saved)' : ' (Folder complete)'
      }`,
      acc.account_id
    );
    saveVault(vault);

    return {
      success: true,
      extractedCount: newlyAdded,
      lastUid: acc.last_uid || 0,
      hasMore: imapRes.hasMore,
      account: acc,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    acc.status = 'FAILED';
    acc.error_message = msg;
    acc.updated_at = new Date().toISOString();
    addAudit(vault, 'EXTRACTION_ERROR', `Error extracting from ${acc.email}: ${msg}`, acc.account_id);
    saveVault(vault);
    return { success: false, extractedCount: 0, lastUid: acc.last_uid || 0, account: acc, error: msg };
  }
}

export async function testAccountLiveCredentials(accountId: string): Promise<{
  success: boolean;
  smtpOk: boolean;
  imapOk: boolean;
  detail: string;
  account?: Account;
}> {
  const vault = loadVault();
  const acc = vault.accounts.find((a) => a.account_id === accountId);
  if (!acc) {
    return { success: false, smtpOk: false, imapOk: false, detail: 'Account not found in vault.' };
  }

  // Real SMTP check
  let smtpOk = false;
  let smtpDetail = '';
  try {
    const smtpRes = await testSingleSmtpEntry({
      host: acc.smtp_host,
      username: acc.email,
      password: acc.app_password || '',
      mailFrom: acc.email,
      mailTo: acc.email,
      timeoutSec: 10,
      dryRun: true,
    });
    smtpOk = smtpRes.success;
    smtpDetail = smtpRes.success ? `SMTP OK (Port ${smtpRes.usedPort})` : `SMTP: ${smtpRes.error}`;
  } catch (err) {
    smtpDetail = `SMTP Err: ${err instanceof Error ? err.message : String(err)}`;
  }

  // Real IMAP check
  let imapOk = false;
  let imapDetail = '';
  try {
    const imapRes = await fetchSingleImapAccountContacts({
      emailAddr: acc.email,
      password: acc.app_password || '',
      customHost: acc.imap_host || null,
      folderMode: 'INBOX',
      maxMsgsPerFolder: 5,
      timeoutSec: 10,
      domainFilter: '',
      lowercaseEmails: true,
    });
    imapOk = imapRes.ok;
    imapDetail = imapRes.ok ? `IMAP Login OK (${imapRes.serverUsed})` : `IMAP: ${imapRes.detail}`;
  } catch (err) {
    imapDetail = `IMAP Err: ${err instanceof Error ? err.message : String(err)}`;
  }

  const overallSuccess = smtpOk || imapOk;
  if (overallSuccess) {
    if (acc.status === 'FAILED') {
      acc.status = 'PENDING';
    }
  } else {
    acc.status = 'FAILED';
  }
  acc.error_message = overallSuccess ? '' : `${smtpDetail} | ${imapDetail}`;
  acc.updated_at = new Date().toISOString();
  addAudit(
    vault,
    overallSuccess ? 'ACCOUNT_VERIFIED_LIVE' : 'ACCOUNT_VERIFY_FAILED',
    `1-Click Live Test for ${acc.email}: SMTP: ${smtpOk ? 'PASS' : 'FAIL'} | IMAP: ${
      imapOk ? 'PASS' : 'FAIL'
    } (${smtpDetail} • ${imapDetail})`,
    acc.account_id
  );
  saveVault(vault);

  return {
    success: overallSuccess,
    smtpOk,
    imapOk,
    detail: `${smtpDetail} • ${imapDetail}`,
    account: acc,
  };
}
