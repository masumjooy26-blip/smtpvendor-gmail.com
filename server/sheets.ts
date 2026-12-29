import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { type Browser } from 'playwright-core';
import { generateStrongPassword } from './accountSecurity.ts';
import { hashPasswordScrypt, verifyPasswordScrypt } from './auth.ts';
import { resolveWorkspaceDir } from './core/config.ts';
import {
  checkGmailAccountWithBrowser,
  type GmailBrowserChallengeResponse,
  launchGmailBrowser,
} from './gmailBrowser.ts';
import {
  addHistoryLog,
  type AdminBrandingConfig,
  type BrandingThemeId,
  type CustomSheetRecord,
  type CustomSheetRow,
  getPublicBranding,
  loadState,
  sanitizeBrandingImage,
  sanitizeThemeId,
  saveState,
  type SheetAccessLog,
  type SheetFolderRecord,
} from './store.ts';

export interface SheetBrandingView {
  themeId: BrandingThemeId;
  brandTitle: string;
  avatarImage?: string;
  bannerImage?: string;
  bgOpacity: number;
}

export interface CustomSheetSummary {
  id: string;
  title: string;
  allowEdit: boolean;
  allowCheck: boolean;
  folderId?: string;
  assignedWorker?: string;
  enabled: boolean;
  notes?: string;
  unlockCount: number;
  failedUnlockCount: number;
  lastAccessedAt?: string;
  lastCheckAt?: string;
  themeId?: BrandingThemeId;
  bannerImage?: string;
  rowCount: number;
  goodCount: number;
  issueCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface UnlockedCustomSheet {
  id: string;
  title: string;
  allowEdit: boolean;
  allowCheck: boolean;
  themeId?: BrandingThemeId;
  bannerImage?: string;
  branding: SheetBrandingView;
  rows: CustomSheetRow[];
  updatedAt: string;
}

export interface AdminCustomSheetDetail extends UnlockedCustomSheet {
  folderId?: string;
  assignedWorker?: string;
  enabled: boolean;
  notes?: string;
  unlockCount: number;
  failedUnlockCount: number;
  lastAccessedAt?: string;
  lastCheckAt?: string;
  createdBy: string;
  createdAt: string;
}

interface ActiveSheetToken {
  sheetId: string;
  expiresAt: number;
  isAdmin?: boolean;
}

const SHEET_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const activeSheetTokens = new Map<string, ActiveSheetToken>();
const failedSheetUnlocks = new Map<string, { count: number; lockedUntil: number }>();
let loadedSheetTokensPath = '';

function getRuntimeAuxFilePath(filename: string): string {
  const stateFile = process.env.ELIS_STATE_FILE?.trim();
  if (stateFile) {
    return path.join(path.dirname(path.resolve(stateFile)), filename);
  }
  return path.join(resolveWorkspaceDir(), filename);
}

function ensureSheetTokensLoaded(): void {
  const storePath = getRuntimeAuxFilePath('.sheet_tokens.json');
  if (loadedSheetTokensPath === storePath) return;
  loadedSheetTokensPath = storePath;
  activeSheetTokens.clear();

  try {
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf-8')) as {
        tokens?: Record<string, ActiveSheetToken>;
      };
      const now = Date.now();
      if (parsed && parsed.tokens && typeof parsed.tokens === 'object') {
        for (const [tok, meta] of Object.entries(parsed.tokens)) {
          if (
            meta &&
            typeof meta.sheetId === 'string' &&
            Number.isFinite(meta.expiresAt) &&
            meta.expiresAt > now
          ) {
            activeSheetTokens.set(tok, meta);
          }
        }
      }
    }
  } catch {
    // ignore corrupt sheet token store
  }
}

function persistSheetTokens(): void {
  const storePath = getRuntimeAuxFilePath('.sheet_tokens.json');
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const now = Date.now();
    const out: Record<string, ActiveSheetToken> = {};
    for (const [tok, meta] of activeSheetTokens.entries()) {
      if (meta.expiresAt > now) {
        out[tok] = meta;
      }
    }
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({ tokens: out }), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpPath, storePath);
  } catch {
    // non-fatal on read-only fs
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isGoodStatus(status: string): boolean {
  const u = status.trim().toUpperCase();
  if (!u) return false;
  if (
    u.includes('WRONG') ||
    u.includes('BAD') ||
    u.includes('MISSING') ||
    u.includes('FAIL') ||
    u.includes('INVALID') ||
    u.includes('DISABLED') ||
    u.includes('NOT FOUND') ||
    u.includes('TOO MANY') ||
    u.includes('REJECTED') ||
    u.includes('BLOCKED') ||
    u.includes('CAPTCHA') ||
    u.includes('VERIFY') ||
    u.includes('SKIPPED') ||
    u.includes('ERROR') ||
    u.includes('CHALLENGE') ||
    u.includes('PHONE') ||
    u.includes('QR')
  ) {
    return false;
  }
  return u.startsWith('GOOD') || u.startsWith('PW OK') || u.startsWith('2026');
}

function revokeTokensForSheet(sheetId: string): void {
  ensureSheetTokensLoaded();
  let changed = false;
  for (const [tok, meta] of activeSheetTokens.entries()) {
    if (meta.sheetId === sheetId) {
      activeSheetTokens.delete(tok);
      changed = true;
    }
  }
  if (changed) {
    persistSheetTokens();
  }
}

export function logSheetAccessEvent(params: {
  sheetId: string;
  sheetTitle: string;
  folderId?: string;
  eventType: SheetAccessLog['eventType'];
  detail: string;
  clientIp?: string;
}): void {
  const state = loadState();
  const logs = state.sheetAccessLogs || [];
  const nowIso = new Date().toISOString();

  // Deduplicate rapid repeated link_opened pings from the same IP within 60s
  if (params.eventType === 'link_opened' && logs.length > 0) {
    const latest = logs[0];
    if (
      latest.eventType === 'link_opened' &&
      latest.sheetId === params.sheetId &&
      latest.clientIp === params.clientIp &&
      Date.now() - Date.parse(latest.timestamp) < 60_000
    ) {
      return;
    }
  }

  const entry: SheetAccessLog = {
    id: `slog_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    sheetId: params.sheetId,
    sheetTitle: params.sheetTitle,
    folderId: params.folderId,
    eventType: params.eventType,
    detail: params.detail,
    clientIp: params.clientIp,
    timestamp: nowIso,
  };
  state.sheetAccessLogs = [entry, ...logs].slice(0, 250);
  saveState(state);
}

function resolveSheetBranding(
  sheet: CustomSheetRecord,
  globalBranding?: AdminBrandingConfig
): SheetBrandingView {
  const b = globalBranding || getPublicBranding();
  const useGlobal = b.applyToSharedSheets !== false;
  return {
    themeId: sheet.themeId || (useGlobal ? b.themeId : 'amber'),
    brandTitle: b.brandTitle,
    avatarImage: b.avatarImage,
    bannerImage: sheet.bannerImage || (useGlobal ? b.backgroundImage : undefined),
    bgOpacity: b.bgOpacity,
  };
}

function toSummary(sheet: CustomSheetRecord): CustomSheetSummary {
  let goodCount = 0;
  let issueCount = 0;
  for (const r of sheet.rows) {
    const st = (r.status || '').trim();
    if (!st) continue;
    if (isGoodStatus(st)) {
      goodCount++;
    } else {
      issueCount++;
    }
  }
  return {
    id: sheet.id,
    title: sheet.title,
    allowEdit: sheet.allowEdit,
    allowCheck: sheet.allowCheck,
    folderId: sheet.folderId,
    assignedWorker: sheet.assignedWorker,
    enabled: sheet.enabled !== false,
    notes: sheet.notes,
    unlockCount: Number(sheet.unlockCount || 0),
    failedUnlockCount: Number(sheet.failedUnlockCount || 0),
    lastAccessedAt: sheet.lastAccessedAt,
    lastCheckAt: sheet.lastCheckAt,
    themeId: sheet.themeId,
    bannerImage: sheet.bannerImage,
    rowCount: sheet.rows.length,
    goodCount,
    issueCount,
    createdBy: sheet.createdBy,
    createdAt: sheet.createdAt,
    updatedAt: sheet.updatedAt,
  };
}

function toUnlocked(
  sheet: CustomSheetRecord,
  globalBranding?: AdminBrandingConfig
): UnlockedCustomSheet {
  return {
    id: sheet.id,
    title: sheet.title,
    allowEdit: sheet.allowEdit,
    allowCheck: sheet.allowCheck,
    themeId: sheet.themeId,
    bannerImage: sheet.bannerImage,
    branding: resolveSheetBranding(sheet, globalBranding),
    rows: sheet.rows,
    updatedAt: sheet.updatedAt,
  };
}

export function sanitizeSheetRows(rawRows: unknown[]): CustomSheetRow[] {
  const nowIso = new Date().toISOString();
  const out: CustomSheetRow[] = [];
  const list = Array.isArray(rawRows) ? rawRows.slice(0, 5000) : [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const email = String(item.email ?? '').trim();
    const password = String(item.password ?? '').trim();
    const recoveryEmail = String(item.recoveryEmail ?? '').trim();
    const totpSecret = String(item.totpSecret ?? '').trim();
    const appPassword = String(item.appPassword ?? '').trim();
    const status = String(item.status ?? '').trim();
    const notes = String(item.notes ?? '').trim();
    if (!email && !password && !recoveryEmail && !totpSecret && !appPassword && !status && !notes) {
      continue;
    }
    const rawId = String(item.id ?? '').trim();
    out.push({
      id: rawId || `row_${Date.now()}_${i}_${crypto.randomBytes(3).toString('hex')}`,
      email,
      password,
      recoveryEmail,
      totpSecret,
      appPassword,
      status,
      notes,
      updatedAt: String(item.updatedAt || nowIso),
    });
  }
  return out;
}

// =====================================================================
// Admin Sheet Folders & Share Tracker Snapshot
// =====================================================================

export function listSheetFolders(): SheetFolderRecord[] {
  const state = loadState();
  return state.sheetFolders || [];
}

export function createSheetFolder(params: {
  name: string;
  color?: string;
  description?: string;
}): SheetFolderRecord {
  const name = String(params.name || '').trim();
  if (!name || name.length > 60) {
    throw new Error('Folder name must be between 1 and 60 characters.');
  }
  const state = loadState();
  const duplicate = (state.sheetFolders || []).some(
    (f) => f.name.toLowerCase() === name.toLowerCase()
  );
  if (duplicate) {
    throw new Error(`Folder "${name}" already exists.`);
  }

  const nowIso = new Date().toISOString();
  const folder: SheetFolderRecord = {
    id: `fld_${crypto.randomBytes(5).toString('hex')}`,
    name,
    color: sanitizeThemeId(params.color) || 'amber',
    description: params.description ? String(params.description).trim().slice(0, 140) : undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  state.sheetFolders = [...(state.sheetFolders || []), folder];
  saveState(state);

  addHistoryLog({
    category: 'security',
    action: `Created Admin Share Folder: ${name}`,
    detail: `Folder ID: ${folder.id} · Color: ${folder.color}`,
    status: 'success',
  });

  return folder;
}

export function updateSheetFolder(
  id: string,
  patch: { name?: string; color?: string; description?: string | null }
): SheetFolderRecord {
  const state = loadState();
  const folders = state.sheetFolders || [];
  const idx = folders.findIndex((f) => f.id === id);
  if (idx === -1) {
    throw new Error('Folder not found.');
  }
  const current = folders[idx];

  if (typeof patch.name === 'string') {
    const cleanName = patch.name.trim();
    if (!cleanName || cleanName.length > 60) {
      throw new Error('Folder name must be between 1 and 60 characters.');
    }
    const duplicate = folders.some(
      (f, i) => i !== idx && f.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`Folder "${cleanName}" already exists.`);
    }
    current.name = cleanName;
  }

  if (typeof patch.color === 'string') {
    current.color = sanitizeThemeId(patch.color) || current.color || 'amber';
  }

  if (patch.description === null || patch.description === '') {
    current.description = undefined;
  } else if (typeof patch.description === 'string') {
    current.description = patch.description.trim().slice(0, 140);
  }

  current.updatedAt = new Date().toISOString();
  folders[idx] = current;
  state.sheetFolders = folders;
  saveState(state);
  return current;
}

export function deleteSheetFolder(id: string): { deleted: boolean; id: string; movedToUncategorized: number } {
  const state = loadState();
  const existing = (state.sheetFolders || []).find((f) => f.id === id);
  if (!existing) {
    throw new Error('Folder not found.');
  }

  let movedToUncategorized = 0;
  state.sheetFolders = (state.sheetFolders || []).filter((f) => f.id !== id);
  state.customSheets = (state.customSheets || []).map((sheet) => {
    if (sheet.folderId === id) {
      movedToUncategorized++;
      return { ...sheet, folderId: undefined, updatedAt: new Date().toISOString() };
    }
    return sheet;
  });
  saveState(state);

  addHistoryLog({
    category: 'security',
    action: `Deleted Admin Share Folder: ${existing.name}`,
    detail: `Moved ${movedToUncategorized} sheet(s) to Uncategorized`,
    status: 'warning',
  });

  return { deleted: true, id, movedToUncategorized };
}

export function getShareTrackerSnapshot(): {
  folders: SheetFolderRecord[];
  sheets: CustomSheetSummary[];
  logs: SheetAccessLog[];
  workers: Array<{ id: string; name: string; username: string }>;
} {
  const state = loadState();
  return {
    folders: state.sheetFolders || [],
    sheets: (state.customSheets || []).map(toSummary),
    logs: (state.sheetAccessLogs || []).slice(0, 150),
    workers: (state.workers || []).map((w) => ({
      id: w.id,
      name: w.name,
      username: w.username,
    })),
  };
}

// =====================================================================
// Custom Password-Protected Worker Sheets
// =====================================================================

export function listCustomSheetsSummary(): CustomSheetSummary[] {
  const state = loadState();
  return (state.customSheets || []).map(toSummary);
}

export function createCustomSheet(params: {
  title: string;
  password: string;
  allowEdit?: boolean;
  allowCheck?: boolean;
  folderId?: string;
  assignedWorker?: string;
  enabled?: boolean;
  notes?: string;
  themeId?: BrandingThemeId;
  bannerImage?: string;
  rows?: unknown[];
  createdBy?: string;
}): CustomSheetSummary {
  const title = String(params.title || '').trim();
  const password = String(params.password || '');
  if (!title || title.length > 100) {
    throw new Error('Sheet title must be between 1 and 100 characters.');
  }
  if (password.length < 3 || password.length > 128) {
    throw new Error('Sheet password must be between 3 and 128 characters.');
  }

  const state = loadState();
  const rawFolderId = params.folderId ? String(params.folderId).trim() : undefined;
  const validFolderId =
    rawFolderId && (state.sheetFolders || []).some((f) => f.id === rawFolderId)
      ? rawFolderId
      : undefined;

  const nowIso = new Date().toISOString();
  const id = `sh_${crypto.randomBytes(6).toString('hex')}`;
  const cleanRows = sanitizeSheetRows(params.rows || []);
  const cleanThemeId = sanitizeThemeId(params.themeId);
  const cleanBannerImage = params.bannerImage
    ? sanitizeBrandingImage(params.bannerImage)
    : undefined;

  const sheet: CustomSheetRecord = {
    id,
    title,
    passwordHash: hashPasswordScrypt(password),
    allowEdit: params.allowEdit !== false,
    allowCheck: params.allowCheck !== false,
    folderId: validFolderId,
    assignedWorker: params.assignedWorker ? String(params.assignedWorker).trim().slice(0, 60) : undefined,
    enabled: params.enabled !== false,
    notes: params.notes ? String(params.notes).trim().slice(0, 300) : undefined,
    unlockCount: 0,
    failedUnlockCount: 0,
    themeId: cleanThemeId,
    bannerImage: cleanBannerImage,
    rows: cleanRows,
    createdBy: String(params.createdBy || 'Master Admin').trim() || 'Master Admin',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  state.customSheets = [sheet, ...(state.customSheets || [])];
  saveState(state);

  logSheetAccessEvent({
    sheetId: sheet.id,
    sheetTitle: sheet.title,
    folderId: sheet.folderId,
    eventType: 'created',
    detail: `Created with ${cleanRows.length} row(s) · Edit=${sheet.allowEdit} · AutoCheck=${sheet.allowCheck}${
      sheet.assignedWorker ? ` · Worker=${sheet.assignedWorker}` : ''
    }`,
  });

  addHistoryLog({
    category: 'security',
    action: `Created Worker Excel Sheet: ${title}`,
    detail: `ID: ${id} · ${cleanRows.length} row(s) · Edit=${sheet.allowEdit} · AutoCheck=${sheet.allowCheck}`,
    status: 'success',
  });

  return toSummary(sheet);
}

export function getCustomSheetForAdmin(id: string): AdminCustomSheetDetail | null {
  const state = loadState();
  const sheet = (state.customSheets || []).find((s) => s.id === id);
  if (!sheet) return null;
  return {
    ...toUnlocked(sheet, state.branding),
    folderId: sheet.folderId,
    assignedWorker: sheet.assignedWorker,
    enabled: sheet.enabled !== false,
    notes: sheet.notes,
    unlockCount: Number(sheet.unlockCount || 0),
    failedUnlockCount: Number(sheet.failedUnlockCount || 0),
    lastAccessedAt: sheet.lastAccessedAt,
    lastCheckAt: sheet.lastCheckAt,
    createdBy: sheet.createdBy,
    createdAt: sheet.createdAt,
  };
}

export function updateCustomSheetAdmin(
  id: string,
  patch: {
    title?: string;
    password?: string;
    allowEdit?: boolean;
    allowCheck?: boolean;
    folderId?: string | null;
    assignedWorker?: string | null;
    enabled?: boolean;
    notes?: string | null;
    themeId?: BrandingThemeId | null;
    bannerImage?: string | null;
    rows?: unknown[];
  }
): { summary: CustomSheetSummary; detail: AdminCustomSheetDetail } {
  const state = loadState();
  const idx = (state.customSheets || []).findIndex((s) => s.id === id);
  if (idx === -1) {
    throw new Error('Custom sheet not found.');
  }
  const current = state.customSheets[idx];
  const changes: string[] = [];

  if (typeof patch.title === 'string') {
    const cleanTitle = patch.title.trim();
    if (!cleanTitle || cleanTitle.length > 100) {
      throw new Error('Sheet title must be between 1 and 100 characters.');
    }
    if (cleanTitle !== current.title) changes.push(`Title→"${cleanTitle}"`);
    current.title = cleanTitle;
  }
  if (typeof patch.password === 'string' && patch.password.length > 0) {
    if (patch.password.length < 3 || patch.password.length > 128) {
      throw new Error('Sheet password must be between 3 and 128 characters.');
    }
    current.passwordHash = hashPasswordScrypt(patch.password);
    revokeTokensForSheet(id);
    changes.push('Password reset');
  }
  if (typeof patch.allowEdit === 'boolean' && patch.allowEdit !== current.allowEdit) {
    current.allowEdit = patch.allowEdit;
    changes.push(`Edit=${patch.allowEdit}`);
  }
  if (typeof patch.allowCheck === 'boolean' && patch.allowCheck !== current.allowCheck) {
    current.allowCheck = patch.allowCheck;
    changes.push(`AutoCheck=${patch.allowCheck}`);
  }
  if (patch.folderId === null || patch.folderId === '') {
    if (current.folderId) changes.push('Moved to Uncategorized');
    current.folderId = undefined;
  } else if (typeof patch.folderId === 'string') {
    const targetFolder = (state.sheetFolders || []).find((f) => f.id === patch.folderId);
    if (!targetFolder) {
      throw new Error('Selected folder does not exist.');
    }
    if (current.folderId !== targetFolder.id) changes.push(`Folder→${targetFolder.name}`);
    current.folderId = targetFolder.id;
  }
  if (patch.assignedWorker === null || patch.assignedWorker === '') {
    current.assignedWorker = undefined;
  } else if (typeof patch.assignedWorker === 'string') {
    const w = patch.assignedWorker.trim().slice(0, 60);
    if (w !== current.assignedWorker) changes.push(`Worker→${w}`);
    current.assignedWorker = w || undefined;
  }
  if (typeof patch.enabled === 'boolean') {
    const prevEnabled = current.enabled !== false;
    current.enabled = patch.enabled;
    if (!patch.enabled) {
      revokeTokensForSheet(id);
    }
    if (prevEnabled !== patch.enabled) {
      changes.push(patch.enabled ? 'Link Resumed' : 'Link Paused');
    }
  }
  if (patch.notes === null || patch.notes === '') {
    current.notes = undefined;
  } else if (typeof patch.notes === 'string') {
    current.notes = patch.notes.trim().slice(0, 300);
  }
  if (patch.themeId === null || patch.themeId === ('' as unknown)) {
    current.themeId = undefined;
  } else if (typeof patch.themeId === 'string') {
    current.themeId = sanitizeThemeId(patch.themeId);
  }
  if (patch.bannerImage === null || patch.bannerImage === '') {
    current.bannerImage = undefined;
  } else if (typeof patch.bannerImage === 'string') {
    current.bannerImage = sanitizeBrandingImage(patch.bannerImage);
  }
  if (Array.isArray(patch.rows)) {
    current.rows = sanitizeSheetRows(patch.rows);
    changes.push(`Rows updated (${current.rows.length})`);
  }
  current.updatedAt = new Date().toISOString();

  state.customSheets[idx] = current;
  saveState(state);

  if (changes.length > 0) {
    logSheetAccessEvent({
      sheetId: current.id,
      sheetTitle: current.title,
      folderId: current.folderId,
      eventType: 'admin_updated',
      detail: changes.join(' · '),
    });
  }

  return {
    summary: toSummary(current),
    detail: {
      ...toUnlocked(current, state.branding),
      folderId: current.folderId,
      assignedWorker: current.assignedWorker,
      enabled: current.enabled !== false,
      notes: current.notes,
      unlockCount: Number(current.unlockCount || 0),
      failedUnlockCount: Number(current.failedUnlockCount || 0),
      lastAccessedAt: current.lastAccessedAt,
      lastCheckAt: current.lastCheckAt,
      createdBy: current.createdBy,
      createdAt: current.createdAt,
    },
  };
}

export function deleteCustomSheet(id: string): { deleted: boolean; id: string } {
  const state = loadState();
  const existing = (state.customSheets || []).find((s) => s.id === id);
  if (!existing) {
    throw new Error('Custom sheet not found.');
  }
  state.customSheets = (state.customSheets || []).filter((s) => s.id !== id);
  saveState(state);
  revokeTokensForSheet(id);

  addHistoryLog({
    category: 'security',
    action: `Deleted Worker Excel Sheet: ${existing.title}`,
    detail: `ID: ${id}`,
    status: 'warning',
  });

  return { deleted: true, id };
}

export function getPublicSheetInfo(
  id: string,
  clientIp = 'local'
):
  | {
      paused: true;
      id: string;
      title: string;
    }
  | {
      paused?: false;
      id: string;
      title: string;
      allowEdit: boolean;
      allowCheck: boolean;
      rowCount: number;
      updatedAt: string;
      branding: SheetBrandingView;
    }
  | null {
  const state = loadState();
  const sheet = (state.customSheets || []).find((s) => s.id === id);
  if (!sheet) return null;

  if (sheet.enabled === false) {
    logSheetAccessEvent({
      sheetId: sheet.id,
      sheetTitle: sheet.title,
      folderId: sheet.folderId,
      eventType: 'link_opened',
      detail: 'Blocked visit (link paused by Master Admin)',
      clientIp,
    });
    return { paused: true, id: sheet.id, title: sheet.title };
  }

  logSheetAccessEvent({
    sheetId: sheet.id,
    sheetTitle: sheet.title,
    folderId: sheet.folderId,
    eventType: 'link_opened',
    detail: `Opened password gate (${sheet.rows.length} rows)`,
    clientIp,
  });

  return {
    paused: false,
    id: sheet.id,
    title: sheet.title,
    allowEdit: sheet.allowEdit,
    allowCheck: sheet.allowCheck,
    rowCount: sheet.rows.length,
    updatedAt: sheet.updatedAt,
    branding: resolveSheetBranding(sheet, state.branding),
  };
}

export function unlockPublicSheet(
  id: string,
  password: string,
  clientIp = 'local'
): {
  ok: boolean;
  paused?: boolean;
  sheetToken?: string;
  sheet?: UnlockedCustomSheet;
  error?: string;
  retryAfterSeconds?: number;
} {
  const key = `${id}:${clientIp}`;
  const now = Date.now();
  const attempt = failedSheetUnlocks.get(key);
  if (attempt && attempt.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((attempt.lockedUntil - now) / 1000);
    return {
      ok: false,
      error: `Too many wrong passwords. Try again in ${retryAfterSeconds}s.`,
      retryAfterSeconds,
    };
  }

  const state = loadState();
  const idx = (state.customSheets || []).findIndex((s) => s.id === id);
  if (idx === -1) {
    return { ok: false, error: 'Sheet link not found or deleted.' };
  }
  const sheet = state.customSheets[idx];

  if (sheet.enabled === false) {
    return {
      ok: false,
      paused: true,
      error: 'This shared sheet is temporarily paused by Master Admin.',
    };
  }

  if (!verifyPasswordScrypt(String(password || ''), sheet.passwordHash)) {
    const nextCount = (attempt?.count || 0) + 1;
    const lockedUntil = nextCount >= 5 ? now + 30_000 : 0;
    failedSheetUnlocks.set(key, {
      count: nextCount >= 5 ? 0 : nextCount,
      lockedUntil,
    });

    sheet.failedUnlockCount = Number(sheet.failedUnlockCount || 0) + 1;
    state.customSheets[idx] = sheet;
    saveState(state);

    logSheetAccessEvent({
      sheetId: sheet.id,
      sheetTitle: sheet.title,
      folderId: sheet.folderId,
      eventType: 'unlock_failed',
      detail: `Wrong sheet password attempt (#${sheet.failedUnlockCount})`,
      clientIp,
    });

    return { ok: false, error: 'Incorrect sheet password.' };
  }

  failedSheetUnlocks.delete(key);

  const nowIso = new Date().toISOString();
  sheet.unlockCount = Number(sheet.unlockCount || 0) + 1;
  sheet.lastAccessedAt = nowIso;
  state.customSheets[idx] = sheet;
  saveState(state);

  ensureSheetTokensLoaded();
  const sheetToken = `sht_${crypto.randomBytes(24).toString('hex')}`;
  activeSheetTokens.set(sheetToken, {
    sheetId: sheet.id,
    expiresAt: now + SHEET_TOKEN_TTL_MS,
  });

  if (activeSheetTokens.size > 300) {
    for (const [k, v] of activeSheetTokens.entries()) {
      if (v.expiresAt <= now) activeSheetTokens.delete(k);
    }
  }
  persistSheetTokens();

  logSheetAccessEvent({
    sheetId: sheet.id,
    sheetTitle: sheet.title,
    folderId: sheet.folderId,
    eventType: 'unlocked',
    detail: `Unlocked sheet (#${sheet.unlockCount} total opens)${
      sheet.assignedWorker ? ` · Assigned: ${sheet.assignedWorker}` : ''
    }`,
    clientIp,
  });

  return {
    ok: true,
    sheetToken,
    sheet: toUnlocked(sheet, state.branding),
  };
}

export function resolveSheetTokenMeta(
  token: string | null,
  expectedSheetId: string
): { valid: boolean; isAdmin: boolean } {
  if (!token) return { valid: false, isAdmin: false };
  ensureSheetTokensLoaded();
  const meta = activeSheetTokens.get(token);
  if (!meta) return { valid: false, isAdmin: false };
  if (meta.expiresAt <= Date.now()) {
    activeSheetTokens.delete(token);
    persistSheetTokens();
    return { valid: false, isAdmin: false };
  }
  if (meta.sheetId !== expectedSheetId) return { valid: false, isAdmin: false };

  const state = loadState();
  const sheet = (state.customSheets || []).find((s) => s.id === expectedSheetId);
  if (!sheet || (!meta.isAdmin && sheet.enabled === false)) {
    activeSheetTokens.delete(token);
    persistSheetTokens();
    return { valid: false, isAdmin: false };
  }
  return { valid: true, isAdmin: Boolean(meta.isAdmin) };
}

export function resolveSheetToken(token: string | null, expectedSheetId: string): boolean {
  return resolveSheetTokenMeta(token, expectedSheetId).valid;
}

export function issueAdminSheetSession(id: string): {
  sheetToken: string;
  sheet: UnlockedCustomSheet;
} {
  ensureSheetTokensLoaded();
  const state = loadState();
  const sheet = (state.customSheets || []).find((s) => s.id === id);
  if (!sheet) {
    throw new Error('Custom sheet not found.');
  }

  const now = Date.now();
  const sheetToken = `sht_${crypto.randomBytes(24).toString('hex')}`;
  activeSheetTokens.set(sheetToken, {
    sheetId: sheet.id,
    expiresAt: now + SHEET_TOKEN_TTL_MS,
    isAdmin: true,
  });

  if (activeSheetTokens.size > 300) {
    for (const [k, v] of activeSheetTokens.entries()) {
      if (v.expiresAt <= now) activeSheetTokens.delete(k);
    }
  }
  persistSheetTokens();

  return {
    sheetToken,
    sheet: toUnlocked(sheet, state.branding),
  };
}

export function getPublicSheetUnlocked(id: string, bypassPaused = false): UnlockedCustomSheet | null {
  const state = loadState();
  const sheet = (state.customSheets || []).find((s) => s.id === id);
  if (!sheet || (!bypassPaused && sheet.enabled === false)) return null;
  return toUnlocked(sheet, state.branding);
}

export function updatePublicSheetRows(
  id: string,
  rawRows: unknown[],
  clientIp = 'local',
  bypassPaused = false
): UnlockedCustomSheet {
  const state = loadState();
  const idx = (state.customSheets || []).findIndex((s) => s.id === id);
  if (idx === -1) {
    throw new Error('Sheet not found.');
  }
  const sheet = state.customSheets[idx];
  if (!bypassPaused && sheet.enabled === false) {
    throw new Error('This shared sheet is temporarily paused by Master Admin.');
  }
  if (!bypassPaused && !sheet.allowEdit) {
    throw new Error('Master Admin configured this sheet as read-only.');
  }
  sheet.rows = sanitizeSheetRows(rawRows);
  const nowIso = new Date().toISOString();
  sheet.updatedAt = nowIso;
  sheet.lastAccessedAt = nowIso;
  state.customSheets[idx] = sheet;
  saveState(state);

  logSheetAccessEvent({
    sheetId: sheet.id,
    sheetTitle: sheet.title,
    folderId: sheet.folderId,
    eventType: 'rows_saved',
    detail: `Saved ${sheet.rows.length} row(s) from ${bypassPaused ? 'Admin Share Manager' : 'shared sheet'}`,
    clientIp,
  });

  return toUnlocked(sheet, state.branding);
}

export type SheetCheckStreamEvent =
  | { type: 'start'; total: number }
  | { type: 'checking'; index: number; total: number; rowId: string; email: string; stage: string }
  | {
      type: 'result';
      index: number;
      total: number;
      rowId: string;
      status: string;
      notes: string;
      accountHealth: string;
      passwordStatus: string;
      twoFaStatus: string;
      twoFaVerified: boolean;
      latencyMs: number;
    }
  | {
      type: 'complete';
      aborted: boolean;
      checkedCount: number;
      total: number;
      goodCount: number;
      issueCount: number;
      sheet: UnlockedCustomSheet;
    };

export async function runSheetGmailCheck(params: {
  sheetId: string;
  rowIds?: string[];
  clientIp?: string;
  bypassPaused?: boolean;
  signal?: AbortSignal;
  onEvent?: (event: SheetCheckStreamEvent) => void;
}): Promise<{ sheet: UnlockedCustomSheet; aborted: boolean; checkedCount: number }> {
  const state = loadState();
  const sheetIdx = (state.customSheets || []).findIndex((s) => s.id === params.sheetId);
  if (sheetIdx === -1) {
    throw new Error('Sheet not found.');
  }
  const sheet = state.customSheets[sheetIdx];
  if (!params.bypassPaused && sheet.enabled === false) {
    throw new Error('This shared sheet is temporarily paused by Master Admin.');
  }
  if (!params.bypassPaused && !sheet.allowCheck) {
    throw new Error('Auto-check is disabled for this sheet by Master Admin.');
  }

  const targetIdSet =
    Array.isArray(params.rowIds) && params.rowIds.length > 0 ? new Set(params.rowIds) : null;
  const targets = sheet.rows.filter(
    (r) => r.email.includes('@') && (!targetIdSet || targetIdSet.has(r.id))
  );

  params.onEvent?.({ type: 'start', total: targets.length });

  let browser: Browser | null = null;
  let aborted = false;
  let checkedCount = 0;

  try {
    if (targets.length > 0) {
      browser = await launchGmailBrowser({
        onStage: (stage) => {
          params.onEvent?.({
            type: 'checking',
            index: 0,
            total: targets.length,
            rowId: targets[0].id,
            email: targets[0].email,
            stage,
          });
        },
      });
    }

    for (let i = 0; i < targets.length; i++) {
      if (params.signal?.aborted) {
        aborted = true;
        break;
      }
      const target = targets[i];
      params.onEvent?.({
        type: 'checking',
        index: i,
        total: targets.length,
        rowId: target.id,
        email: target.email,
        stage: 'Opening Real Google Sign-In',
      });

      let res = await checkGmailAccountWithBrowser(browser!, {
        email: target.email,
        password: target.password,
        totpSecret: target.totpSecret,
        recoveryEmail: target.recoveryEmail,
        skipPasswordPageCheck: true,
        signal: params.signal,
        onStage: (stage) => {
          params.onEvent?.({
            type: 'checking',
            index: i,
            total: targets.length,
            rowId: target.id,
            email: target.email,
            stage,
          });
        },
      });

      if (!params.signal?.aborted && res.errors.includes('browser_rejected')) {
        params.onEvent?.({
          type: 'checking',
          index: i,
          total: targets.length,
          rowId: target.id,
          email: target.email,
          stage: 'Retrying Real Google Sign-In',
        });
        await sleep(900);
        res = await checkGmailAccountWithBrowser(browser!, {
          email: target.email,
          password: target.password,
          totpSecret: target.totpSecret,
          recoveryEmail: target.recoveryEmail,
          skipPasswordPageCheck: true,
          signal: params.signal,
          onStage: (stage) => {
            params.onEvent?.({
              type: 'checking',
              index: i,
              total: targets.length,
              rowId: target.id,
              email: target.email,
              stage,
            });
          },
        });
      }

      if (params.signal?.aborted) {
        aborted = true;
        break;
      }

      const nowIso = new Date().toISOString();
      // Reload latest sheet state so concurrent edits aren't clobbered, then patch row
      const freshState = loadState();
      const sIdx = (freshState.customSheets || []).findIndex((s) => s.id === params.sheetId);
      if (sIdx !== -1) {
        const rIdx = freshState.customSheets[sIdx].rows.findIndex((r) => r.id === target.id);
        if (rIdx !== -1) {
          freshState.customSheets[sIdx].rows[rIdx].status = res.stageLabel;
          freshState.customSheets[sIdx].rows[rIdx].notes = res.detail;
          if (res.updatedPassword) {
            freshState.customSheets[sIdx].rows[rIdx].password = res.updatedPassword;
          }
          if (res.updatedTotpSecret) {
            freshState.customSheets[sIdx].rows[rIdx].totpSecret = res.updatedTotpSecret;
          }
          freshState.customSheets[sIdx].rows[rIdx].updatedAt = nowIso;
          freshState.customSheets[sIdx].updatedAt = nowIso;
          freshState.customSheets[sIdx].lastCheckAt = nowIso;
          saveState(freshState);
        }
      }

      checkedCount++;
      params.onEvent?.({
        type: 'result',
        index: i,
        total: targets.length,
        rowId: target.id,
        status: res.stageLabel,
        notes: res.detail,
        accountHealth: res.accountHealth,
        passwordStatus: res.passwordStatus,
        twoFaStatus: res.twoFaStatus,
        twoFaVerified: res.twoFaVerified,
        latencyMs: res.latencyMs,
      });

      if (i < targets.length - 1) {
        await sleep(120);
      }
    }
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  const finalState = loadState();
  const finalSheetIdx = (finalState.customSheets || []).findIndex((s) => s.id === params.sheetId);
  const finalSheet = finalSheetIdx !== -1 ? finalState.customSheets[finalSheetIdx] : sheet;
  if (finalSheetIdx !== -1 && checkedCount > 0) {
    finalState.customSheets[finalSheetIdx].lastCheckAt = new Date().toISOString();
    saveState(finalState);
  }

  const unlocked = toUnlocked(finalSheet, finalState.branding);
  const sum = toSummary(finalSheet);

  if (checkedCount > 0) {
    logSheetAccessEvent({
      sheetId: finalSheet.id,
      sheetTitle: finalSheet.title,
      folderId: finalSheet.folderId,
      eventType: 'auto_check',
      detail: `Checked ${checkedCount}/${targets.length} Gmail row(s) via live Chromium · Good=${sum.goodCount} · Issues=${sum.issueCount}${
        aborted ? ' (Stopped early)' : ''
      }`,
      clientIp: params.clientIp,
    });
  }

  params.onEvent?.({
    type: 'complete',
    aborted,
    checkedCount,
    total: targets.length,
    goodCount: sum.goodCount,
    issueCount: sum.issueCount,
    sheet: unlocked,
  });

  return {
    sheet: unlocked,
    aborted,
    checkedCount,
  };
}

// =====================================================================
// Persistent Background Sheet Check Jobs + Checkpoints + CAPTCHA + Auto-Resume
// =====================================================================

export type SheetCheckMode = 'check_only' | 'check_and_update';
export type SheetCheckRetryMode = 'all' | 'resume' | 'retry_captcha' | 'retry_failed';

export function clampSheetCheckConcurrency(val: unknown): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n < 1) return 2;
  return Math.min(4, Math.max(1, n));
}

function isCaptchaChallengeStatus(status: string): boolean {
  const u = (status || '').trim().toUpperCase();
  if (!u) return false;
  return (
    u.includes('CAPTCHA') ||
    u.includes('VERIFY') ||
    u.includes('PHONE') ||
    u.includes('QR') ||
    u.includes('CHALLENGE') ||
    u.includes('TOO MANY') ||
    u.includes('SKIPPED')
  );
}

function isRowGoodStatus(status: string): boolean {
  const u = (status || '').trim().toUpperCase();
  if (!u) return false;
  if (
    u.includes('WRONG') ||
    u.includes('BAD') ||
    u.includes('MISSING') ||
    u.includes('FAIL') ||
    u.includes('INVALID') ||
    u.includes('DISABLED') ||
    u.includes('NOT FOUND') ||
    u.includes('TOO MANY') ||
    u.includes('REJECTED') ||
    u.includes('BLOCKED') ||
    u.includes('CAPTCHA') ||
    u.includes('VERIFY') ||
    u.includes('SKIPPED') ||
    u.includes('ERROR') ||
    u.includes('CHALLENGE') ||
    u.includes('PHONE') ||
    u.includes('QR')
  ) {
    return false;
  }
  return u.startsWith('GOOD') || u.startsWith('PW OK') || u.startsWith('2026') || u.includes('SMTP VERIFIED');
}

export interface SheetPendingCaptcha {
  challengeId: string;
  rowId: string;
  email: string;
  challengeKind: 'image_captcha' | 'interactive_challenge';
  promptText: string;
  imageBase64?: string;
  url: string;
  requestedAt: string;
}

export interface SheetBackgroundJob {
  jobId: string;
  sheetId: string;
  status: 'running' | 'waiting_captcha' | 'stopped' | 'completed' | 'failed';
  checkMode: SheetCheckMode;
  concurrency: number;
  skipCaptchaImmediately?: boolean;
  newPassword?: string;
  autoGenerateNewPassword: boolean;
  autoSetup2fa: boolean;
  targetRowIds: string[];
  completedRowIds: string[];
  captchaRowIds: string[];
  failedRowIds: string[];
  activeEmails: string[];
  captchaQueueCount: number;
  total: number;
  done: number;
  goodCount: number;
  issueCount: number;
  currentRowId: string;
  currentEmail: string;
  currentStage: string;
  lastError?: string;
  bypassPaused: boolean;
  clientIp: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  pendingCaptcha?: SheetPendingCaptcha;
}

export type SheetBackgroundJobClientView = Omit<SheetBackgroundJob, 'newPassword'> & {
  hasCustomNewPassword: boolean;
  remainingCount: number;
};

interface SheetJobRuntime {
  jobId: string;
  abortController: AbortController;
  browser: Browser | null;
  browserPromise: Promise<Browser> | null;
  stoppedByUser: boolean;
  shutdownRequested: boolean;
  completionPromise?: Promise<void>;
  activeEmailsSet: Set<string>;
  writeLock: Promise<void>;
  captchaActive: boolean;
  captchaWaitQueue: Array<() => void>;
  captchaWaiter?: {
    challengeId: string;
    resolve: (response: GmailBrowserChallengeResponse) => void;
    timeout: NodeJS.Timeout;
  };
}

let loadedSheetJobsPath = '';
const sheetJobsStore = new Map<string, SheetBackgroundJob>();
const activeJobRuntimes = new Map<string, SheetJobRuntime>();

function ensureSheetJobsLoaded(): void {
  const storePath = getRuntimeAuxFilePath('.sheet_check_jobs.json');
  if (loadedSheetJobsPath === storePath) return;
  loadedSheetJobsPath = storePath;
  sheetJobsStore.clear();

  try {
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf-8')) as {
        jobs?: Record<string, SheetBackgroundJob>;
      };
      if (parsed && parsed.jobs && typeof parsed.jobs === 'object') {
        for (const [sid, job] of Object.entries(parsed.jobs)) {
          if (job && typeof job.jobId === 'string' && typeof job.sheetId === 'string') {
            sheetJobsStore.set(sid, {
              ...job,
              concurrency: clampSheetCheckConcurrency(job.concurrency),
              targetRowIds: Array.isArray(job.targetRowIds) ? job.targetRowIds : [],
              completedRowIds: Array.isArray(job.completedRowIds) ? job.completedRowIds : [],
              captchaRowIds: Array.isArray(job.captchaRowIds) ? job.captchaRowIds : [],
              failedRowIds: Array.isArray(job.failedRowIds) ? job.failedRowIds : [],
              activeEmails: [],
              captchaQueueCount: 0,
            });
          }
        }
      }
    }
  } catch {
    // ignore corrupt job store
  }
}

function persistSheetJobs(): void {
  const storePath = getRuntimeAuxFilePath('.sheet_check_jobs.json');
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const jobsObj: Record<string, SheetBackgroundJob> = {};
    for (const [sid, job] of sheetJobsStore.entries()) {
      jobsObj[sid] = job;
    }
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({ jobs: jobsObj }), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, storePath);
  } catch {
    // non-fatal if read-only fs
  }
}

function toClientJobView(job: SheetBackgroundJob | null): SheetBackgroundJobClientView | null {
  if (!job) return null;
  const { newPassword, ...rest } = job;
  const remainingCount = getRemainingRowIdsForJob(job).length;
  return {
    ...rest,
    concurrency: clampSheetCheckConcurrency(job.concurrency),
    activeEmails: Array.isArray(job.activeEmails) ? job.activeEmails : [],
    captchaRowIds: Array.isArray(job.captchaRowIds) ? job.captchaRowIds : [],
    failedRowIds: Array.isArray(job.failedRowIds) ? job.failedRowIds : [],
    captchaQueueCount: Number.isFinite(job.captchaQueueCount) ? job.captchaQueueCount : 0,
    hasCustomNewPassword: Boolean(newPassword && newPassword.trim()),
    remainingCount,
  };
}

export function getRemainingRowIdsForJob(job: SheetBackgroundJob): string[] {
  const completedSet = new Set(job.completedRowIds || []);
  return (job.targetRowIds || []).filter((id) => !completedSet.has(id));
}

function isBrowserClosedCrash(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('target page, context or browser has been closed') ||
    msg.includes('browser has been closed') ||
    msg.includes('connection closed') ||
    msg.includes('epipe')
  );
}

function withRuntimeWriteLock<T>(runtime: SheetJobRuntime, fn: () => Promise<T> | T): Promise<T> {
  const run = runtime.writeLock.then(fn, fn);
  runtime.writeLock = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function ensureRuntimeBrowser(
  runtime: SheetJobRuntime,
  onStage?: (stage: string) => void
): Promise<Browser> {
  if (runtime.browser && runtime.browser.isConnected()) {
    return runtime.browser;
  }
  if (!runtime.browserPromise) {
    runtime.browserPromise = launchGmailBrowser({ onStage })
      .then((b) => {
        runtime.browser = b;
        return b;
      })
      .finally(() => {
        runtime.browserPromise = null;
      });
  }
  return runtime.browserPromise;
}

async function relaunchRuntimeBrowser(
  runtime: SheetJobRuntime,
  crashedBrowser: Browser | null,
  onStage?: (stage: string) => void
): Promise<Browser> {
  if (runtime.browser && runtime.browser !== crashedBrowser && runtime.browser.isConnected()) {
    return runtime.browser;
  }
  if (runtime.browserPromise) {
    return runtime.browserPromise;
  }
  const toClose = crashedBrowser || runtime.browser;
  runtime.browser = null;
  if (toClose) {
    await toClose.close().catch(() => {});
  }
  await sleep(700);
  return ensureRuntimeBrowser(runtime, onStage);
}

async function acquireCaptchaSlot(
  runtime: SheetJobRuntime,
  sheetId: string,
  jobId: string
): Promise<boolean> {
  if (runtime.abortController.signal.aborted) return false;
  if (!runtime.captchaActive) {
    runtime.captchaActive = true;
    const live = sheetJobsStore.get(sheetId);
    if (live && live.jobId === jobId) {
      live.captchaQueueCount = runtime.captchaWaitQueue.length;
    }
    return true;
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (granted: boolean) => {
      if (settled) return;
      settled = true;
      runtime.abortController.signal.removeEventListener('abort', onAbort);
      const live = sheetJobsStore.get(sheetId);
      if (live && live.jobId === jobId) {
        live.captchaQueueCount = runtime.captchaWaitQueue.length;
        persistSheetJobs();
      }
      resolve(granted);
    };
    const waiter = () => finish(!runtime.abortController.signal.aborted);
    const onAbort = () => {
      const idx = runtime.captchaWaitQueue.indexOf(waiter);
      if (idx !== -1) runtime.captchaWaitQueue.splice(idx, 1);
      finish(false);
    };
    runtime.captchaWaitQueue.push(waiter);
    runtime.abortController.signal.addEventListener('abort', onAbort, { once: true });
    const live = sheetJobsStore.get(sheetId);
    if (live && live.jobId === jobId) {
      live.captchaQueueCount = runtime.captchaWaitQueue.length;
      persistSheetJobs();
    }
  });
}

function releaseCaptchaSlot(runtime: SheetJobRuntime, sheetId: string, jobId: string): void {
  const next = runtime.captchaWaitQueue.shift();
  const live = sheetJobsStore.get(sheetId);
  if (live && live.jobId === jobId) {
    live.captchaQueueCount = runtime.captchaWaitQueue.length;
    persistSheetJobs();
  }
  if (next && !runtime.abortController.signal.aborted) {
    next();
  } else {
    runtime.captchaActive = false;
    if (next) next();
  }
}

function pushUniqueId(arr: string[], id: string): void {
  if (!arr.includes(id)) arr.push(id);
}

function removeId(arr: string[], id: string): void {
  const idx = arr.indexOf(id);
  if (idx !== -1) arr.splice(idx, 1);
}

async function executeSheetBackgroundJob(sheetId: string, jobId: string): Promise<void> {
  ensureSheetJobsLoaded();
  const initialJob = sheetJobsStore.get(sheetId);
  if (!initialJob || initialJob.jobId !== jobId) return;

  const existingRuntime = activeJobRuntimes.get(sheetId);
  if (existingRuntime && existingRuntime.jobId === jobId) {
    return existingRuntime.completionPromise;
  }

  const runtime: SheetJobRuntime = {
    jobId,
    abortController: new AbortController(),
    browser: null,
    browserPromise: null,
    stoppedByUser: false,
    shutdownRequested: false,
    activeEmailsSet: new Set<string>(),
    writeLock: Promise.resolve(),
    captchaActive: false,
    captchaWaitQueue: [],
  };
  activeJobRuntimes.set(sheetId, runtime);

  const runLoop = async () => {
    let fatalError = '';
    try {
      const remainingIds = getRemainingRowIdsForJob(initialJob);
      if (remainingIds.length === 0) {
        const doneState = loadState();
        const doneSheet = (doneState.customSheets || []).find((s) => s.id === sheetId);
        const sum = doneSheet ? toSummary(doneSheet) : { goodCount: 0, issueCount: 0 };
        const finishedJob = sheetJobsStore.get(sheetId);
        if (finishedJob && finishedJob.jobId === jobId) {
          finishedJob.status = 'completed';
          finishedJob.goodCount = sum.goodCount;
          finishedJob.issueCount = sum.issueCount;
          finishedJob.activeEmails = [];
          finishedJob.captchaQueueCount = 0;
          finishedJob.currentStage = 'Completed';
          finishedJob.pendingCaptcha = undefined;
          finishedJob.finishedAt = new Date().toISOString();
          finishedJob.updatedAt = finishedJob.finishedAt;
          persistSheetJobs();
        }
        return;
      }

      await ensureRuntimeBrowser(runtime, (stage) => {
        const liveJob = sheetJobsStore.get(sheetId);
        if (liveJob && liveJob.jobId === jobId) {
          liveJob.currentStage = stage;
          liveJob.updatedAt = new Date().toISOString();
          persistSheetJobs();
        }
      });

      const workerCount = Math.min(clampSheetCheckConcurrency(initialJob.concurrency), remainingIds.length);
      let nextIndex = 0;

      const syncActiveEmails = (liveJob: SheetBackgroundJob) => {
        liveJob.activeEmails = Array.from(runtime.activeEmailsSet);
      };

      const workerLoop = async (workerId: number) => {
        // Slight stagger on startup so workers don't slam Google sign-in at the exact same millisecond
        if (workerId > 0) {
          await sleep(workerId * 350);
        }
        while (!runtime.abortController.signal.aborted) {
          const myIndex = nextIndex++;
          if (myIndex >= remainingIds.length) break;

          const rowId = remainingIds[myIndex];
          const job = sheetJobsStore.get(sheetId);
          if (!job || job.jobId !== jobId) break;
          if (job.completedRowIds.includes(rowId)) continue;

          const curState = loadState();
          const curSheet = (curState.customSheets || []).find((s) => s.id === sheetId);
          if (!curSheet || (!job.bypassPaused && curSheet.enabled === false)) {
            runtime.stoppedByUser = true;
            fatalError = 'Sheet paused or removed';
            runtime.abortController.abort();
            break;
          }

          const target = curSheet.rows.find((r) => r.id === rowId);
          if (!target || !target.email.includes('@')) {
            await withRuntimeWriteLock(runtime, () => {
              const live = sheetJobsStore.get(sheetId);
              if (live && live.jobId === jobId) {
                pushUniqueId(live.completedRowIds, rowId);
                live.done = live.completedRowIds.length;
                live.updatedAt = new Date().toISOString();
                persistSheetJobs();
              }
            });
            continue;
          }

          runtime.activeEmailsSet.add(target.email);
          {
            const live = sheetJobsStore.get(sheetId);
            if (live && live.jobId === jobId) {
              if (!runtime.captchaActive) {
                live.status = 'running';
                live.currentStage =
                  workerCount > 1
                    ? `Checking ${runtime.activeEmailsSet.size} account(s) in parallel`
                    : 'Opening Real Google Sign-In';
              }
              live.currentRowId = target.id;
              live.currentEmail = target.email;
              syncActiveEmails(live);
              live.updatedAt = new Date().toISOString();
              persistSheetJobs();
            }
          }

          const effectiveNewPassword =
            job.checkMode === 'check_and_update'
              ? job.autoGenerateNewPassword
                ? generateStrongPassword(16, true).password
                : job.newPassword?.trim() || undefined
              : undefined;
          const effectiveAutoSetup2fa = job.checkMode === 'check_and_update' && job.autoSetup2fa;
          const skipPasswordPageCheck = job.checkMode === 'check_only';
          const skipCaptchaImmediately = job.skipCaptchaImmediately !== false;

          let activeBrowser: Browser | null = null;
          const runAttempt = async () => {
            activeBrowser = await ensureRuntimeBrowser(runtime);
            return checkGmailAccountWithBrowser(activeBrowser, {
              email: target.email,
              password: target.password,
              totpSecret: target.totpSecret,
              recoveryEmail: target.recoveryEmail,
              newPassword: effectiveNewPassword,
              autoSetup2fa: effectiveAutoSetup2fa,
              skipPasswordPageCheck,
              skipCaptchaImmediately,
              signal: runtime.abortController.signal,
              onStage: (stage) => {
                const liveJob = sheetJobsStore.get(sheetId);
                if (liveJob && liveJob.jobId === jobId) {
                  if (!liveJob.pendingCaptcha) {
                    liveJob.currentRowId = target.id;
                    liveJob.currentEmail = target.email;
                    liveJob.currentStage = stage;
                  }
                  liveJob.updatedAt = new Date().toISOString();
                  persistSheetJobs();
                }
              },
              onChallengeRequired: skipCaptchaImmediately
                ? undefined
                : async (challenge) => {
                const granted = await acquireCaptchaSlot(runtime, sheetId, jobId);
                if (!granted || runtime.abortController.signal.aborted) {
                  if (granted) releaseCaptchaSlot(runtime, sheetId, jobId);
                  return { action: 'skip' };
                }
                try {
                  return await new Promise<GmailBrowserChallengeResponse>((resolve) => {
                    const liveJob = sheetJobsStore.get(sheetId);
                    if (!liveJob || liveJob.jobId !== jobId || runtime.abortController.signal.aborted) {
                      resolve({ action: 'skip' });
                      return;
                    }
                    liveJob.status = 'waiting_captcha';
                    liveJob.currentRowId = target.id;
                    liveJob.currentEmail = target.email;
                    liveJob.currentStage = 'Waiting for User CAPTCHA Input';
                    liveJob.captchaQueueCount = runtime.captchaWaitQueue.length;
                    liveJob.pendingCaptcha = {
                      challengeId: challenge.challengeId,
                      rowId: target.id,
                      email: target.email,
                      challengeKind: challenge.challengeKind,
                      promptText: challenge.promptText,
                      imageBase64: challenge.imageBase64,
                      url: challenge.url,
                      requestedAt: new Date().toISOString(),
                    };
                    liveJob.updatedAt = new Date().toISOString();
                    persistSheetJobs();

                    const cleanupWaiter = () => {
                      if (runtime.captchaWaiter?.challengeId === challenge.challengeId) {
                        clearTimeout(runtime.captchaWaiter.timeout);
                        runtime.captchaWaiter = undefined;
                      }
                    };

                    const timeout = setTimeout(() => {
                      cleanupWaiter();
                      const timedOutJob = sheetJobsStore.get(sheetId);
                      if (timedOutJob && timedOutJob.jobId === jobId) {
                        timedOutJob.pendingCaptcha = undefined;
                        timedOutJob.status = 'running';
                        timedOutJob.currentStage = 'CAPTCHA timed out (60s) — moving on';
                        timedOutJob.updatedAt = new Date().toISOString();
                        persistSheetJobs();
                      }
                      resolve({ action: 'skip' });
                    }, 60 * 1000);

                    runtime.captchaWaiter = {
                      challengeId: challenge.challengeId,
                      timeout,
                      resolve: (resp) => {
                        cleanupWaiter();
                        const resumedJob = sheetJobsStore.get(sheetId);
                        if (resumedJob && resumedJob.jobId === jobId) {
                          resumedJob.pendingCaptcha = undefined;
                          resumedJob.status = 'running';
                          resumedJob.currentStage =
                            resp.action === 'submit'
                              ? 'Submitting CAPTCHA to Google...'
                              : resp.action === 'refresh'
                              ? 'Refreshing CAPTCHA image...'
                              : 'Skipped CAPTCHA';
                          resumedJob.updatedAt = new Date().toISOString();
                          persistSheetJobs();
                        }
                        resolve(resp);
                      },
                    };
                  });
                } finally {
                  releaseCaptchaSlot(runtime, sheetId, jobId);
                }
              },
            });
          };

          try {
            let res;
            try {
              res = await runAttempt();
            } catch (attemptErr) {
              if (!runtime.abortController.signal.aborted && isBrowserClosedCrash(attemptErr)) {
                await relaunchRuntimeBrowser(runtime, activeBrowser);
                res = await runAttempt();
              } else {
                throw attemptErr;
              }
            }

            if (
              !runtime.abortController.signal.aborted &&
              res.errors.includes('browser_rejected')
            ) {
              const liveJob = sheetJobsStore.get(sheetId);
              if (liveJob && liveJob.jobId === jobId && !liveJob.pendingCaptcha) {
                liveJob.currentStage = 'Retrying Real Google Sign-In';
                liveJob.updatedAt = new Date().toISOString();
                persistSheetJobs();
              }
              await sleep(800);
              res = await runAttempt();
            }

            // Never record an aborted/shutdown row as completed so exact resume retries it
            if (runtime.abortController.signal.aborted) break;

            const nowIso = new Date().toISOString();
            await withRuntimeWriteLock(runtime, () => {
              if (runtime.abortController.signal.aborted) return;
              const freshState = loadState();
              const sIdx = (freshState.customSheets || []).findIndex((s) => s.id === sheetId);
              let goodCount = job.goodCount;
              let issueCount = job.issueCount;

              if (sIdx !== -1) {
                const rIdx = freshState.customSheets[sIdx].rows.findIndex((r) => r.id === target.id);
                if (rIdx !== -1) {
                  freshState.customSheets[sIdx].rows[rIdx].status = res.stageLabel;
                  freshState.customSheets[sIdx].rows[rIdx].notes = res.detail;
                  if (res.updatedPassword) {
                    freshState.customSheets[sIdx].rows[rIdx].password = res.updatedPassword;
                  }
                  if (res.updatedTotpSecret) {
                    freshState.customSheets[sIdx].rows[rIdx].totpSecret = res.updatedTotpSecret;
                  }
                  freshState.customSheets[sIdx].rows[rIdx].updatedAt = nowIso;
                  freshState.customSheets[sIdx].updatedAt = nowIso;
                  freshState.customSheets[sIdx].lastCheckAt = nowIso;
                  saveState(freshState);
                }
                const sum = toSummary(freshState.customSheets[sIdx]);
                goodCount = sum.goodCount;
                issueCount = sum.issueCount;
              }

              const live = sheetJobsStore.get(sheetId);
              if (live && live.jobId === jobId) {
                pushUniqueId(live.completedRowIds, target.id);
                if (isCaptchaChallengeStatus(res.stageLabel)) {
                  pushUniqueId(live.captchaRowIds, target.id);
                } else {
                  removeId(live.captchaRowIds, target.id);
                }
                if (!isRowGoodStatus(res.stageLabel)) {
                  pushUniqueId(live.failedRowIds, target.id);
                } else {
                  removeId(live.failedRowIds, target.id);
                }
                live.done = live.completedRowIds.length;
                live.goodCount = goodCount;
                live.issueCount = issueCount;
                if (!live.pendingCaptcha) {
                  live.status = 'running';
                }
                live.updatedAt = nowIso;
                persistSheetJobs();
              }
            });

            if (nextIndex < remainingIds.length && !runtime.abortController.signal.aborted) {
              await sleep(workerCount > 1 ? 120 + Math.floor(Math.random() * 140) : 100);
            }
          } finally {
            runtime.activeEmailsSet.delete(target.email);
            const live = sheetJobsStore.get(sheetId);
            if (live && live.jobId === jobId) {
              syncActiveEmails(live);
              persistSheetJobs();
            }
          }
        }
      };

      const workers: Promise<void>[] = [];
      for (let w = 0; w < workerCount; w++) {
        workers.push(workerLoop(w));
      }
      await Promise.all(workers);
    } catch (err) {
      if (!runtime.abortController.signal.aborted) {
        fatalError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (runtime.captchaWaiter) {
        clearTimeout(runtime.captchaWaiter.timeout);
        runtime.captchaWaiter = undefined;
      }
      for (const waiter of runtime.captchaWaitQueue.splice(0)) {
        waiter();
      }
      if (runtime.browserPromise) {
        const b = await runtime.browserPromise.catch(() => null);
        await b?.close().catch(() => {});
      }
      if (runtime.browser) {
        await runtime.browser.close().catch(() => {});
        runtime.browser = null;
      }
      if (activeJobRuntimes.get(sheetId)?.jobId === jobId) {
        activeJobRuntimes.delete(sheetId);
      }

      const job = sheetJobsStore.get(sheetId);
      if (job && job.jobId === jobId) {
        const nowIso = new Date().toISOString();
        const finalState = loadState();
        const finalSheet = (finalState.customSheets || []).find((s) => s.id === sheetId);
        const sum = finalSheet ? toSummary(finalSheet) : { goodCount: job.goodCount, issueCount: job.issueCount };
        job.goodCount = sum.goodCount;
        job.issueCount = sum.issueCount;
        job.activeEmails = [];
        job.captchaQueueCount = 0;
        job.pendingCaptcha = undefined;
        job.updatedAt = nowIso;

        if (runtime.shutdownRequested) {
          // Preserve 'running' status so startup auto-resume picks up from exact completedRowIds
          job.status = 'running';
          job.currentStage = 'Paused on server shutdown — ready to auto-resume';
        } else if (runtime.stoppedByUser) {
          job.status = 'stopped';
          job.finishedAt = nowIso;
          job.currentStage = 'Stopped by user';
          if (fatalError) job.lastError = fatalError;
        } else if (fatalError) {
          job.status = 'failed';
          job.lastError = fatalError;
          job.finishedAt = nowIso;
          job.currentStage = `Error: ${fatalError}`;
        } else {
          job.status = 'completed';
          job.finishedAt = nowIso;
          job.currentStage = 'Completed';
          if (finalSheet && job.done > 0) {
            logSheetAccessEvent({
              sheetId: finalSheet.id,
              sheetTitle: finalSheet.title,
              folderId: finalSheet.folderId,
              eventType: 'auto_check',
              detail: `Background check ${job.done}/${job.total} row(s) (${job.checkMode}, ${job.concurrency}x) · Good=${sum.goodCount} · Issues=${sum.issueCount}`,
              clientIp: job.clientIp,
            });
          }
        }
        persistSheetJobs();
      }
    }
  };

  runtime.completionPromise = runLoop();
  return runtime.completionPromise;
}

export function startSheetCheckBackgroundJob(params: {
  sheetId: string;
  rowIds?: string[];
  checkMode?: SheetCheckMode;
  concurrency?: number;
  skipCaptchaImmediately?: boolean;
  retryMode?: SheetCheckRetryMode;
  newPassword?: string;
  autoGenerateNewPassword?: boolean;
  autoSetup2fa?: boolean;
  clientIp?: string;
  bypassPaused?: boolean;
  resumeStopped?: boolean;
}): { job: SheetBackgroundJobClientView; sheet: UnlockedCustomSheet } {
  ensureSheetJobsLoaded();
  const state = loadState();
  const sheet = (state.customSheets || []).find((s) => s.id === params.sheetId);
  if (!sheet) {
    throw new Error('Sheet not found.');
  }
  if (!params.bypassPaused && sheet.enabled === false) {
    throw new Error('This shared sheet is temporarily paused by Master Admin.');
  }
  if (!params.bypassPaused && !sheet.allowCheck) {
    throw new Error('Auto-check is disabled for this sheet by Master Admin.');
  }

  const existing = sheetJobsStore.get(params.sheetId);
  const existingRuntime = activeJobRuntimes.get(params.sheetId);
  if (
    existing &&
    (existing.status === 'running' || existing.status === 'waiting_captcha') &&
    existingRuntime
  ) {
    return {
      job: toClientJobView(existing)!,
      sheet: toUnlocked(sheet, state.branding),
    };
  }

  const effectiveRetryMode: SheetCheckRetryMode = params.resumeStopped
    ? 'resume'
    : params.retryMode || 'all';
  const concurrency = clampSheetCheckConcurrency(
    params.concurrency ?? existing?.concurrency ?? 2
  );
  const skipCaptchaImmediately =
    typeof params.skipCaptchaImmediately === 'boolean'
      ? params.skipCaptchaImmediately
      : existing?.skipCaptchaImmediately !== false;

  if (effectiveRetryMode === 'resume' && existing && getRemainingRowIdsForJob(existing).length > 0) {
    existing.status = 'running';
    existing.concurrency = concurrency;
    existing.skipCaptchaImmediately = skipCaptchaImmediately;
    existing.lastError = undefined;
    existing.finishedAt = undefined;
    existing.pendingCaptcha = undefined;
    existing.activeEmails = [];
    existing.captchaQueueCount = 0;
    existing.currentStage = `Resuming from exact checkpoint (${existing.done}/${existing.total})...`;
    existing.updatedAt = new Date().toISOString();
    persistSheetJobs();
    void executeSheetBackgroundJob(params.sheetId, existing.jobId);
    return {
      job: toClientJobView(existing)!,
      sheet: toUnlocked(sheet, state.branding),
    };
  }

  let targets = sheet.rows.filter((r) => r.email.includes('@'));
  if (effectiveRetryMode === 'retry_captcha') {
    const captchaSet = new Set(existing?.captchaRowIds || []);
    targets = sheet.rows.filter(
      (r) => r.email.includes('@') && (captchaSet.has(r.id) || isCaptchaChallengeStatus(r.status))
    );
    if (targets.length === 0) {
      throw new Error('No CAPTCHA or verification rows found to retry.');
    }
  } else if (effectiveRetryMode === 'retry_failed') {
    const failedSet = new Set(existing?.failedRowIds || []);
    targets = sheet.rows.filter(
      (r) =>
        r.email.includes('@') &&
        (failedSet.has(r.id) || (Boolean(r.status?.trim()) && !isRowGoodStatus(r.status)))
    );
    if (targets.length === 0) {
      throw new Error('No failed rows found to retry.');
    }
  } else {
    const targetIdSet =
      Array.isArray(params.rowIds) && params.rowIds.length > 0 ? new Set(params.rowIds) : null;
    targets = sheet.rows.filter(
      (r) => r.email.includes('@') && (!targetIdSet || targetIdSet.has(r.id))
    );
  }

  if (targets.length === 0) {
    throw new Error('No valid Gmail rows selected or present to check.');
  }

  const checkMode: SheetCheckMode =
    params.checkMode === 'check_and_update' ? 'check_and_update' : 'check_only';
  const sum = toSummary(sheet);
  const nowIso = new Date().toISOString();

  const job: SheetBackgroundJob = {
    jobId: `sjob_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    sheetId: params.sheetId,
    status: 'running',
    checkMode,
    concurrency,
    skipCaptchaImmediately,
    newPassword: params.newPassword ? String(params.newPassword).trim() : undefined,
    autoGenerateNewPassword: Boolean(params.autoGenerateNewPassword),
    autoSetup2fa: Boolean(params.autoSetup2fa),
    targetRowIds: targets.map((r) => r.id),
    completedRowIds: [],
    captchaRowIds: [],
    failedRowIds: [],
    activeEmails: [],
    captchaQueueCount: 0,
    total: targets.length,
    done: 0,
    goodCount: sum.goodCount,
    issueCount: sum.issueCount,
    currentRowId: targets[0].id,
    currentEmail: targets[0].email,
    currentStage: `Queued (${concurrency}x parallel worker${concurrency > 1 ? 's' : ''})...`,
    bypassPaused: Boolean(params.bypassPaused),
    clientIp: params.clientIp || 'local',
    startedAt: nowIso,
    updatedAt: nowIso,
  };

  sheetJobsStore.set(params.sheetId, job);
  persistSheetJobs();
  void executeSheetBackgroundJob(params.sheetId, job.jobId);

  return {
    job: toClientJobView(job)!,
    sheet: toUnlocked(sheet, state.branding),
  };
}

export function getSheetCheckJobStatus(
  sheetId: string,
  bypassPaused = false
): { job: SheetBackgroundJobClientView | null; sheet: UnlockedCustomSheet | null } {
  ensureSheetJobsLoaded();
  const sheet = getPublicSheetUnlocked(sheetId, bypassPaused);
  const job = sheetJobsStore.get(sheetId) || null;
  return {
    job: toClientJobView(job),
    sheet,
  };
}

export function submitSheetJobCaptcha(
  sheetId: string,
  params: {
    challengeId?: string;
    action: 'submit' | 'skip' | 'refresh';
    captchaText?: string;
  }
): { job: SheetBackgroundJobClientView | null } {
  ensureSheetJobsLoaded();
  const job = sheetJobsStore.get(sheetId);
  const runtime = activeJobRuntimes.get(sheetId);
  if (!job || !runtime || !runtime.captchaWaiter) {
    throw new Error('No active CAPTCHA prompt waiting for this sheet.');
  }
  if (params.challengeId && runtime.captchaWaiter.challengeId !== params.challengeId) {
    throw new Error('CAPTCHA prompt already expired or replaced.');
  }

  const action: 'submit' | 'skip' | 'refresh' =
    params.action === 'skip' ? 'skip' : params.action === 'refresh' ? 'refresh' : 'submit';
  const text = String(params.captchaText || '').trim();
  if (action === 'submit' && !text) {
    throw new Error('Please enter the CAPTCHA characters shown in the image.');
  }

  runtime.captchaWaiter.resolve({
    action,
    captchaText: text,
  });

  return { job: toClientJobView(sheetJobsStore.get(sheetId) || null) };
}

export function stopSheetCheckBackgroundJob(sheetId: string): {
  stopped: boolean;
  job: SheetBackgroundJobClientView | null;
} {
  ensureSheetJobsLoaded();
  const job = sheetJobsStore.get(sheetId);
  const runtime = activeJobRuntimes.get(sheetId);
  if (!job) {
    return { stopped: false, job: null };
  }

  if (runtime) {
    runtime.stoppedByUser = true;
    if (runtime.captchaWaiter) {
      runtime.captchaWaiter.resolve({ action: 'skip' });
    }
    runtime.abortController.abort();
  }

  const nowIso = new Date().toISOString();
  if (job.status === 'running' || job.status === 'waiting_captcha') {
    job.status = 'stopped';
    job.pendingCaptcha = undefined;
    job.activeEmails = [];
    job.captchaQueueCount = 0;
    job.currentStage = 'Stopped by user';
    job.finishedAt = nowIso;
    job.updatedAt = nowIso;
    persistSheetJobs();
  }

  return { stopped: true, job: toClientJobView(job) };
}

export function autoResumeInterruptedSheetJobs(): { resumedSheetIds: string[] } {
  ensureSheetJobsLoaded();
  const resumedSheetIds: string[] = [];
  const state = loadState();
  const sheetIdsExisting = new Set((state.customSheets || []).map((s) => s.id));

  for (const [sheetId, job] of sheetJobsStore.entries()) {
    if (job.status !== 'running' && job.status !== 'waiting_captcha') continue;
    if (activeJobRuntimes.has(sheetId)) continue;
    if (!sheetIdsExisting.has(sheetId)) continue;

    const remaining = getRemainingRowIdsForJob(job);
    if (remaining.length === 0) {
      job.status = 'completed';
      job.pendingCaptcha = undefined;
      job.activeEmails = [];
      job.captchaQueueCount = 0;
      job.currentStage = 'Completed';
      job.finishedAt = new Date().toISOString();
      job.updatedAt = job.finishedAt;
      persistSheetJobs();
      continue;
    }

    job.status = 'running';
    job.concurrency = clampSheetCheckConcurrency(job.concurrency);
    job.pendingCaptcha = undefined;
    job.activeEmails = [];
    job.captchaQueueCount = 0;
    job.currentStage = `Auto-resumed after server restart (${job.done}/${job.total})`;
    job.updatedAt = new Date().toISOString();
    persistSheetJobs();
    resumedSheetIds.push(sheetId);
    void executeSheetBackgroundJob(sheetId, job.jobId);
  }

  return { resumedSheetIds };
}

export async function shutdownSheetBackgroundJobs(): Promise<void> {
  const active = Array.from(activeJobRuntimes.values());
  if (active.length === 0) return;

  for (const rt of active) {
    rt.shutdownRequested = true;
    if (rt.captchaWaiter) {
      rt.captchaWaiter.resolve({ action: 'skip' });
    }
    rt.abortController.abort();
  }

  await Promise.race([
    Promise.allSettled(active.map((rt) => rt.completionPromise).filter(Boolean)),
    sleep(2500),
  ]);
}

function csvEscape(val: unknown): string {
  let s = String(val ?? '');
  if (s && ['=', '+', '-', '@', '\t', '\r'].includes(s[0])) {
    s = `'${s}`;
  }
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildSheetCsvExport(
  id: string,
  clientIp = 'local',
  bypassPaused = false
): { filename: string; content: string } {
  const state = loadState();
  const sheet = (state.customSheets || []).find((s) => s.id === id);
  if (!sheet) {
    throw new Error('Sheet not found.');
  }
  if (!bypassPaused && sheet.enabled === false) {
    throw new Error('This shared sheet is temporarily paused by Master Admin.');
  }

  logSheetAccessEvent({
    sheetId: sheet.id,
    sheetTitle: sheet.title,
    folderId: sheet.folderId,
    eventType: 'csv_exported',
    detail: `Exported ${sheet.rows.length} row(s) as CSV`,
    clientIp,
  });

  const safeName =
    sheet.title
      .replace(/[^a-zA-Z0-9_\-\s]/g, '')
      .trim()
      .replace(/\s+/g, '_') || sheet.id;
  const headers = [
    'email',
    'password',
    'recovery_email',
    'totp_secret',
    'app_password',
    'status',
    'notes',
    'updated_at',
  ];
  const lines = [headers.join(',')];
  for (const r of sheet.rows) {
    lines.push(
      [
        r.email,
        r.password,
        r.recoveryEmail,
        r.totpSecret,
        r.appPassword,
        r.status,
        r.notes,
        r.updatedAt,
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return {
    filename: `${safeName}.csv`,
    content: lines.join('\n') + '\n',
  };
}
