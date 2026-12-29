import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { generateTotpFromBase32, type TotpHashAlgorithm } from './accountSecurity.ts';
import { atomicWriteReliableSync } from './reliabilityEngine.ts';
import { addHistoryLog } from './store.ts';
import { WORKSPACE_ROOT } from './workspace.ts';

export interface TotpProjectEntry {
  id: string;
  label: string;
  issuer: string;
  secret: string;
  algorithm: TotpHashAlgorithm;
  digits: 6 | 7 | 8;
  period: number;
  notes?: string;
  addedAt: string;
}

export interface TotpProject {
  id: string;
  name: string;
  description?: string;
  apiKey: string;
  apiEnabled: boolean;
  entries: TotpProjectEntry[];
  requestCount: number;
  lastApiCallAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TotpProjectStore {
  version: number;
  projects: TotpProject[];
}

export interface TotpLiveCodeItem {
  id: string;
  label: string;
  issuer: string;
  algorithm: TotpHashAlgorithm;
  digits: 6 | 7 | 8;
  periodSeconds: number;
  code: string;
  previousCode: string;
  nextCode: string;
  secondsRemaining: number;
  otpauthUri: string;
}

const PROJECTS_FILE = path.join(WORKSPACE_ROOT, 'totp_projects.json');

function ensureDir(): void {
  fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
}

function generateApiKey(): string {
  return `mh_2fa_${crypto.randomBytes(18).toString('hex')}`;
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function loadStore(): TotpProjectStore {
  ensureDir();
  try {
    if (fs.existsSync(PROJECTS_FILE)) {
      const raw = fs.readFileSync(PROJECTS_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<TotpProjectStore>;
      if (parsed && Array.isArray(parsed.projects)) {
        return {
          version: Number(parsed.version) || 1,
          projects: parsed.projects,
        };
      }
    }
  } catch {
    // fallback to clean store if missing/corrupt
  }
  return { version: 1, projects: [] };
}

function saveStore(store: TotpProjectStore): void {
  ensureDir();
  atomicWriteReliableSync(PROJECTS_FILE, JSON.stringify(store, null, 2));
}

function normalizeAlgorithm(raw: unknown): TotpHashAlgorithm {
  const up = String(raw || 'SHA1').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (up === 'SHA256') return 'SHA256';
  if (up === 'SHA512') return 'SHA512';
  return 'SHA1';
}

function normalizeDigits(raw: unknown): 6 | 7 | 8 {
  const n = Number(raw);
  if (n === 7) return 7;
  if (n === 8) return 8;
  return 6;
}

function normalizePeriod(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 5 || n > 300) return 30;
  return n;
}

function parseEntryCandidate(
  candidate: Record<string, unknown>,
  fallbackLabel?: string
): { entry?: TotpProjectEntry; error?: string } {
  const rawOtpauth = String(
    candidate.otpauthUri || candidate.otpauth || candidate.uri || candidate.url || ''
  ).trim();
  const nestedInfo =
    candidate.info && typeof candidate.info === 'object'
      ? (candidate.info as Record<string, unknown>)
      : null;

  let secret = String(
    candidate.secret ||
      candidate.totpSecret ||
      candidate.totp_secret ||
      candidate['2fa_secret'] ||
      candidate.key ||
      nestedInfo?.secret ||
      ''
  ).trim();

  let label = String(
    candidate.label ||
      candidate.email ||
      candidate.account ||
      candidate.name ||
      candidate.username ||
      fallbackLabel ||
      ''
  ).trim();

  let issuer = String(candidate.issuer || candidate.service || candidate.provider || 'MH.it 2FA').trim();
  let algorithm = normalizeAlgorithm(candidate.algorithm || candidate.algo || nestedInfo?.algo);
  let digits = normalizeDigits(candidate.digits ?? nestedInfo?.digits);
  let period = normalizePeriod(candidate.period ?? candidate.periodSeconds ?? nestedInfo?.period);
  const notes = candidate.notes ? String(candidate.notes).trim().slice(0, 200) : undefined;

  const sourceToCheck = rawOtpauth || secret;
  if (!sourceToCheck) {
    return { error: `Missing secret for entry "${label || 'unknown'}"` };
  }

  try {
    const computed = generateTotpFromBase32(sourceToCheck, period, digits, algorithm);
    if (rawOtpauth.toLowerCase().startsWith('otpauth://')) {
      const parsed = new URL(rawOtpauth);
      secret = (parsed.searchParams.get('secret') || secret).toUpperCase().replace(/[\s\-=]+/g, '');
      algorithm = computed.algorithm;
      digits = computed.digits;
      period = computed.periodSeconds;
      if (!label && computed.parsedLabel) label = computed.parsedLabel;
      if (issuer === 'MH.it 2FA' && computed.parsedIssuer) issuer = computed.parsedIssuer;
    } else if (secret.toLowerCase().startsWith('otpauth://')) {
      const parsed = new URL(secret);
      secret = (parsed.searchParams.get('secret') || '').toUpperCase().replace(/[\s\-=]+/g, '');
      algorithm = computed.algorithm;
      digits = computed.digits;
      period = computed.periodSeconds;
      if (!label && computed.parsedLabel) label = computed.parsedLabel;
      if (issuer === 'MH.it 2FA' && computed.parsedIssuer) issuer = computed.parsedIssuer;
    } else {
      secret = secret.toUpperCase().replace(/[\s\-=]+/g, '');
    }

    return {
      entry: {
        id: generateId('t2fa'),
        label: label || `Account ${crypto.randomBytes(2).toString('hex')}`,
        issuer: issuer || 'MH.it 2FA',
        secret,
        algorithm,
        digits,
        period,
        notes,
        addedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Invalid Base32/otpauth secret' };
  }
}

export function listTotpProjects(): TotpProject[] {
  return loadStore().projects;
}

export function getTotpProjectById(id: string): TotpProject | undefined {
  return loadStore().projects.find((p) => p.id === id);
}

export function createTotpProject(params: {
  name: string;
  description?: string;
  entries?: Array<Record<string, unknown>>;
  apiEnabled?: boolean;
}): { project: TotpProject; skippedErrors: string[] } {
  const store = loadStore();
  const cleanName = String(params.name || '').trim() || `2FA Project ${store.projects.length + 1}`;
  const validEntries: TotpProjectEntry[] = [];
  const skippedErrors: string[] = [];

  for (const cand of params.entries || []) {
    const res = parseEntryCandidate(cand);
    if (res.entry) validEntries.push(res.entry);
    else if (res.error) skippedErrors.push(res.error);
  }

  const now = new Date().toISOString();
  const project: TotpProject = {
    id: generateId('proj'),
    name: cleanName.slice(0, 80),
    description: params.description ? String(params.description).trim().slice(0, 240) : undefined,
    apiKey: generateApiKey(),
    apiEnabled: params.apiEnabled !== false,
    entries: validEntries,
    requestCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  store.projects.unshift(project);
  saveStore(store);

  addHistoryLog({
    category: 'security',
    action: `Created 2FA JSON Project: ${project.name}`,
    detail: `${validEntries.length} TOTP entries · Auto API ${project.apiEnabled ? 'Enabled' : 'Disabled'}`,
    status: 'success',
  });

  return { project, skippedErrors };
}

export function importTotpProjectFromJson(params: {
  jsonText?: string;
  jsonData?: unknown;
  projectName?: string;
  targetProjectId?: string;
}): { project: TotpProject; addedCount: number; skippedErrors: string[] } {
  let rawObj: unknown = params.jsonData;
  if (typeof params.jsonText === 'string' && params.jsonText.trim()) {
    try {
      rawObj = JSON.parse(params.jsonText);
    } catch (err) {
      throw new Error(
        `Invalid JSON format: ${err instanceof Error ? err.message : 'Unable to parse JSON'}`
      );
    }
  }

  if (!rawObj || typeof rawObj !== 'object') {
    throw new Error('JSON must be an object or array of 2FA entries.');
  }

  let inferredName = String(params.projectName || '').trim();
  let inferredDesc = '';
  const candidates: Array<{ cand: Record<string, unknown>; fallbackLabel?: string }> = [];

  if (Array.isArray(rawObj)) {
    for (const item of rawObj) {
      if (item && typeof item === 'object') {
        candidates.push({ cand: item as Record<string, unknown> });
      } else if (typeof item === 'string' && item.trim()) {
        candidates.push({ cand: { secret: item.trim() } });
      }
    }
  } else {
    const obj = rawObj as Record<string, unknown>;
    if (!inferredName) {
      inferredName = String(obj.projectName || obj.name || obj.title || '').trim();
    }
    inferredDesc = String(obj.description || '').trim();

    const listField = obj.entries || obj.accounts || obj.tokens || obj.items || obj.data;
    if (Array.isArray(listField)) {
      for (const item of listField) {
        if (item && typeof item === 'object') {
          candidates.push({ cand: item as Record<string, unknown> });
        }
      }
    } else if (obj.secret || obj.totpSecret || obj.totp_secret || obj.otpauthUri || obj.otpauth) {
      candidates.push({ cand: obj });
    } else {
      // Support flat map: { "alice@gmail.com": "JBSWY3DPEHPK3PXP", ... }
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && v.trim()) {
          candidates.push({ cand: { label: k, secret: v.trim() }, fallbackLabel: k });
        } else if (v && typeof v === 'object') {
          candidates.push({ cand: v as Record<string, unknown>, fallbackLabel: k });
        }
      }
    }
  }

  const validEntries: TotpProjectEntry[] = [];
  const skippedErrors: string[] = [];

  for (const { cand, fallbackLabel } of candidates) {
    const res = parseEntryCandidate(cand, fallbackLabel);
    if (res.entry) validEntries.push(res.entry);
    else if (res.error) skippedErrors.push(res.error);
  }

  if (validEntries.length === 0 && candidates.length > 0) {
    throw new Error(`No valid Base32 / otpauth secrets found (${skippedErrors[0] || 'invalid JSON'}).`);
  }

  const store = loadStore();
  const now = new Date().toISOString();

  if (params.targetProjectId) {
    const existing = store.projects.find((p) => p.id === params.targetProjectId);
    if (!existing) {
      throw new Error('Target 2FA JSON project not found.');
    }
    const existingSecrets = new Set(existing.entries.map((e) => `${e.label.toLowerCase()}::${e.secret}`));
    let addedCount = 0;
    for (const entry of validEntries) {
      const key = `${entry.label.toLowerCase()}::${entry.secret}`;
      if (!existingSecrets.has(key)) {
        existingSecrets.add(key);
        existing.entries.push(entry);
        addedCount++;
      }
    }
    existing.updatedAt = now;
    saveStore(store);
    return { project: existing, addedCount, skippedErrors };
  }

  const created = createTotpProject({
    name: inferredName || `JSON 2FA Project ${store.projects.length + 1}`,
    description: inferredDesc || 'Imported JSON 2FA Authenticator Project',
    entries: validEntries.map((e) => ({ ...e })),
    apiEnabled: true,
  });

  return {
    project: created.project,
    addedCount: created.project.entries.length,
    skippedErrors: [...skippedErrors, ...created.skippedErrors],
  };
}

export function updateTotpProject(
  id: string,
  patch: {
    name?: string;
    description?: string;
    apiEnabled?: boolean;
    rotateApiKey?: boolean;
    addEntry?: Record<string, unknown>;
    removeEntryId?: string;
  }
): TotpProject {
  const store = loadStore();
  const project = store.projects.find((p) => p.id === id);
  if (!project) {
    throw new Error('2FA JSON project not found.');
  }

  if (typeof patch.name === 'string' && patch.name.trim()) {
    project.name = patch.name.trim().slice(0, 80);
  }
  if (typeof patch.description === 'string') {
    project.description = patch.description.trim().slice(0, 240);
  }
  if (typeof patch.apiEnabled === 'boolean') {
    project.apiEnabled = patch.apiEnabled;
  }
  if (patch.rotateApiKey) {
    project.apiKey = generateApiKey();
  }
  if (patch.removeEntryId) {
    project.entries = project.entries.filter((e) => e.id !== patch.removeEntryId);
  }
  if (patch.addEntry) {
    const parsed = parseEntryCandidate(patch.addEntry);
    if (!parsed.entry) {
      throw new Error(parsed.error || 'Invalid 2FA entry');
    }
    project.entries.push(parsed.entry);
  }

  project.updatedAt = new Date().toISOString();
  saveStore(store);
  return project;
}

export function deleteTotpProject(id: string): boolean {
  const store = loadStore();
  const before = store.projects.length;
  store.projects = store.projects.filter((p) => p.id !== id);
  if (store.projects.length === before) return false;
  saveStore(store);
  return true;
}

function buildOtpAuthUriServer(entry: TotpProjectEntry): string {
  const accountPart = entry.issuer
    ? `${encodeURIComponent(entry.issuer)}:${encodeURIComponent(entry.label)}`
    : encodeURIComponent(entry.label);
  const query = new URLSearchParams({
    secret: entry.secret,
    issuer: entry.issuer || 'MHITSOLUTION',
    algorithm: entry.algorithm,
    digits: String(entry.digits),
    period: String(entry.period),
  });
  return `otpauth://totp/${accountPart}?${query.toString()}`;
}

export function computeLiveCodesForProject(project: TotpProject, labelFilter?: string): TotpLiveCodeItem[] {
  const needle = String(labelFilter || '').trim().toLowerCase();
  const matching = needle
    ? project.entries.filter(
        (e) =>
          e.id.toLowerCase() === needle ||
          e.label.toLowerCase().includes(needle) ||
          e.issuer.toLowerCase().includes(needle)
      )
    : project.entries;

  const out: TotpLiveCodeItem[] = [];
  for (const entry of matching) {
    try {
      const res = generateTotpFromBase32(entry.secret, entry.period, entry.digits, entry.algorithm);
      out.push({
        id: entry.id,
        label: entry.label,
        issuer: entry.issuer,
        algorithm: res.algorithm,
        digits: res.digits,
        periodSeconds: res.periodSeconds,
        code: res.code,
        previousCode: res.previousCode,
        nextCode: res.nextCode,
        secondsRemaining: res.secondsRemaining,
        otpauthUri: buildOtpAuthUriServer(entry),
      });
    } catch {
      // skip corrupted entry
    }
  }
  return out;
}

function safeCompareApiKey(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAndRunAutoTotpApi(params: {
  apiKey: string;
  projectId?: string;
  labelFilter?: string;
  directSecret?: string;
  algorithm?: string;
  digits?: number;
  periodSeconds?: number;
}): {
  ok: boolean;
  projectId: string;
  projectName: string;
  timestamp: string;
  code?: string;
  previousCode?: string;
  nextCode?: string;
  secondsRemaining?: number;
  count: number;
  codes: TotpLiveCodeItem[];
} {
  const key = String(params.apiKey || '').trim();
  if (!key) {
    throw new Error('Missing API Key. Pass X-API-Key header, Authorization: Bearer <key>, or ?api_key=...');
  }

  const store = loadStore();
  const project = store.projects.find((p) => {
    if (params.projectId && p.id !== params.projectId) return false;
    return safeCompareApiKey(p.apiKey, key);
  });

  if (!project) {
    throw new Error('Invalid API Key or Project ID.');
  }
  if (!project.apiEnabled) {
    throw new Error(`Auto API is paused/disabled for project "${project.name}".`);
  }

  project.requestCount = (project.requestCount || 0) + 1;
  project.lastApiCallAt = new Date().toISOString();
  saveStore(store);

  if (params.directSecret && params.directSecret.trim()) {
    const direct = generateTotpFromBase32(
      params.directSecret.trim(),
      params.periodSeconds || 30,
      params.digits || 6,
      normalizeAlgorithm(params.algorithm)
    );
    const singleItem: TotpLiveCodeItem = {
      id: 'direct_query',
      label: direct.parsedLabel || params.labelFilter || 'Direct Secret',
      issuer: direct.parsedIssuer || 'MH.it Auto API',
      algorithm: direct.algorithm,
      digits: direct.digits,
      periodSeconds: direct.periodSeconds,
      code: direct.code,
      previousCode: direct.previousCode,
      nextCode: direct.nextCode,
      secondsRemaining: direct.secondsRemaining,
      otpauthUri: '',
    };
    return {
      ok: true,
      projectId: project.id,
      projectName: project.name,
      timestamp: new Date().toISOString(),
      code: direct.code,
      previousCode: direct.previousCode,
      nextCode: direct.nextCode,
      secondsRemaining: direct.secondsRemaining,
      count: 1,
      codes: [singleItem],
    };
  }

  const codes = computeLiveCodesForProject(project, params.labelFilter);
  const first = codes[0];
  return {
    ok: true,
    projectId: project.id,
    projectName: project.name,
    timestamp: new Date().toISOString(),
    ...(first
      ? {
          code: first.code,
          previousCode: first.previousCode,
          nextCode: first.nextCode,
          secondsRemaining: first.secondsRemaining,
        }
      : {}),
    count: codes.length,
    codes,
  };
}

export function exportTotpProjectJsonPayload(projectId: string): {
  filename: string;
  payload: Record<string, unknown>;
} {
  const project = getTotpProjectById(projectId);
  if (!project) {
    throw new Error('2FA JSON project not found.');
  }
  const safeSlug = project.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'totp_project';
  return {
    filename: `${safeSlug}_2fa_project.json`,
    payload: {
      schema: 'mhit-2fa-json-project-v1',
      projectId: project.id,
      projectName: project.name,
      description: project.description || '',
      exportedAt: new Date().toISOString(),
      entries: project.entries.map((e) => ({
        label: e.label,
        issuer: e.issuer,
        secret: e.secret,
        algorithm: e.algorithm,
        digits: e.digits,
        period: e.period,
        notes: e.notes || '',
        otpauthUri: buildOtpAuthUriServer(e),
      })),
    },
  };
}
