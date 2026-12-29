import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { resolveWritableDirectory } from './core/config.ts';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export type ApprovalActionType =
  | 'pc_power'
  | 'app_control'
  | 'file_delete'
  | 'file_deduplicate'
  | 'file_organize'
  | 'file_rename'
  | 'file_move'
  | 'smtp_security_nav'
  | 'python_bot'
  | 'pc_command'
  | 'open_laptop_file';

export interface PendingApproval {
  id: string;
  title: string;
  titleBn: string;
  description: string;
  descriptionBn: string;
  actionType: ApprovalActionType;
  risk: 'low' | 'medium' | 'high';
  payload: Record<string, unknown>;
  backupRequired: boolean;
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt?: string;
}

export interface ActionLog {
  id: string;
  timestamp: string;
  category: 'ai' | 'file' | 'smtp' | 'system' | 'security' | 'backup';
  action: string;
  detail: string;
  status: 'success' | 'warning' | 'error' | 'pending';
}

export interface BackupRecord {
  id: string;
  createdAt: string;
  reason: string;
  fileCount: number;
  totalBytes: number;
  files: Array<{ originalPath: string; backupRelPath: string; size: number }>;
  restoredAt?: string;
}

export interface GeneratedReport {
  id: string;
  type: 'smtp_audit' | 'csv_analysis' | 'file_optimization' | 'system_health';
  title: string;
  createdAt: string;
  summary: string;
  metrics: Array<{ label: string; value: string }>;
  markdown: string;
}

export interface ExecutedToolTrace {
  name: string;
  args: Record<string, unknown>;
  resultSummary: string;
}

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  viaVoice?: boolean;
  toolTraces?: ExecutedToolTrace[];
  approvalQueued?: PendingApproval;
}

export interface AccountSecurityProfile {
  id: string;
  email: string;
  label: string;
  recoveryEmail?: string;
  twoFactorStatus: 'unknown' | 'enabled' | 'pending_setup';
  smtpHost?: string;
  smtpPort?: number;
  challengeFlag?: boolean;
  lastStatus?:
    | 'untested'
    | 'login_verified'
    | 'smtp_verified'
    | 'ready_for_login'
    | 'challenge_required'
    | 'failed';
  lastDetail?: string;
  lastAttempts?: number;
  passwordUpdatedAt?: string;
  appPasswordVerified?: boolean;
  lastVerifiedAt?: string;
  accountHealth?: 'good' | 'bad' | 'challenge' | 'unknown';
  loginVerified?: boolean;
  passwordStatus?: 'valid' | 'wrong' | 'changed_previously' | 'updated_now' | 'missing' | 'unknown';
  passwordChangeInfo?: string;
  twoFaVerified?: boolean;
  twoFaCheckDetail?: string;
  shortStatus?: string;
  notes?: string;
  createdAt: string;
}

export interface CustomSheetRow {
  id: string;
  email: string;
  password: string;
  recoveryEmail: string;
  totpSecret: string;
  appPassword: string;
  status: string;
  notes: string;
  updatedAt: string;
}

export type BrandingThemeId = 'amber' | 'emerald' | 'sky' | 'violet' | 'rose';

export interface AdminBrandingConfig {
  themeId: BrandingThemeId;
  brandTitle: string;
  avatarImage?: string;
  backgroundImage?: string;
  bgOpacity: number;
  applyToSharedSheets: boolean;
  defaultDark?: boolean;
  updatedAt: string;
}

export interface SheetFolderRecord {
  id: string;
  name: string;
  color?: BrandingThemeId;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SheetAccessLog {
  id: string;
  sheetId: string;
  sheetTitle: string;
  folderId?: string;
  eventType:
    | 'created'
    | 'link_opened'
    | 'unlocked'
    | 'unlock_failed'
    | 'rows_saved'
    | 'auto_check'
    | 'csv_exported'
    | 'admin_updated';
  detail: string;
  clientIp?: string;
  timestamp: string;
}

export interface CustomSheetRecord {
  id: string;
  title: string;
  passwordHash: string;
  allowEdit: boolean;
  allowCheck: boolean;
  folderId?: string;
  assignedWorker?: string;
  enabled?: boolean;
  notes?: string;
  unlockCount?: number;
  failedUnlockCount?: number;
  lastAccessedAt?: string;
  lastCheckAt?: string;
  themeId?: BrandingThemeId;
  bannerImage?: string;
  rows: CustomSheetRow[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessPaymentRecord {
  id: string;
  amount: number;
  method: string;
  date: string;
  note?: string;
}

export interface BusinessSaleRecord {
  id: string;
  businessName: string;
  clientName: string;
  clientPhone?: string;
  itemName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  currency: 'BDT' | 'USD';
  paymentMethod: string;
  saleDate: string;
  notes?: string;
  payments: BusinessPaymentRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface BusinessConfig {
  ledgerName: string;
  defaultCurrency: 'BDT' | 'USD';
}

export interface AuthConfig {
  passwordHash: string;
  updatedAt: string;
  overridesEnv?: boolean;
  overriddenEnvHash?: string;
}

export type AppModuleTab =
  | 'overview'
  | 'desktop'
  | 'files'
  | 'smtp'
  | 'accounts'
  | 'sender'
  | 'business'
  | 'mesh'
  | 'reports';

export interface WorkerPermissions {
  allowedTabs: AppModuleTab[];
  canExportData: boolean;
  canDeleteRecords: boolean;
  canSendBulkMail: boolean;
  dailySendLimit: number;
}

export interface WorkerAccount {
  id: string;
  name: string;
  username: string;
  passwordHash: string;
  enabled: boolean;
  expiresAt?: string;
  avatarImage?: string;
  permissions: WorkerPermissions;
  emailsSentToday: number;
  emailsSentTotal: number;
  lastSentDate?: string;
  lastLoginAt?: string;
  lastActionAt?: string;
  notes?: string;
  createdAt: string;
}

export interface WorkerActivityEntry {
  id: string;
  workerId: string;
  workerName: string;
  username: string;
  action: string;
  detail: string;
  timestamp: string;
}

export interface SenderCampaignRecord {
  id: string;
  name: string;
  subject: string;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  senderPoolCount: number;
  operatorRole: 'master' | 'worker';
  operatorName: string;
  createdAt: string;
}

export interface ElisStoreState {
  approvals: PendingApproval[];
  history: ActionLog[];
  backups: BackupRecord[];
  reports: GeneratedReport[];
  chatMessages: ChatMessageRecord[];
  accountProfiles: AccountSecurityProfile[];
  businessSales: BusinessSaleRecord[];
  businessConfig: BusinessConfig;
  workers: WorkerAccount[];
  workerActivity: WorkerActivityEntry[];
  senderCampaigns: SenderCampaignRecord[];
  customSheets: CustomSheetRecord[];
  sheetFolders?: SheetFolderRecord[];
  sheetAccessLogs?: SheetAccessLog[];
  authConfig?: AuthConfig;
  branding?: AdminBrandingConfig;
  aiMemoryNotes?: string[];
  desktopTargetPath: string;
}

const VALID_THEME_IDS: BrandingThemeId[] = ['amber', 'emerald', 'sky', 'violet', 'rose'];

export function sanitizeThemeId(raw: unknown): BrandingThemeId | undefined {
  const s = String(raw || '').trim().toLowerCase();
  return VALID_THEME_IDS.includes(s as BrandingThemeId) ? (s as BrandingThemeId) : undefined;
}

export function sanitizeBrandingImage(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    if (trimmed.length > 2_800_000) {
      throw new Error('Uploaded image is too large (max ~2 MB after compression).');
    }
    return trimmed;
  }

  if (/^(?:\/src)?\/assets\/images\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return trimmed;
  }

  if (/^https:\/\//i.test(trimmed) && trimmed.length <= 600 && !/[\s"'<>]/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      // fall through
    }
  }

  throw new Error('Invalid image format. Upload PNG, JPG, WebP, or GIF image (or valid https:// URL).');
}

export const DEFAULT_BRANDING: AdminBrandingConfig = {
  themeId: 'amber',
  brandTitle: 'MHITSOLUTION · abdulla al noman',
  avatarImage: '/src/assets/images/regenerated_image_1797007513829.png',
  bgOpacity: 18,
  applyToSharedSheets: true,
  defaultDark: true,
  updatedAt: new Date(0).toISOString(),
};

export function getStateFilePath(): string {
  const override = process.env.ELIS_STATE_FILE?.trim();
  if (override) return path.resolve(override);
  const dataDir = resolveWritableDirectory(path.resolve(process.cwd(), 'elis_data'), 'elis_data');
  return path.join(dataDir, 'state.json');
}

const DEFAULT_STATE: ElisStoreState = {
  approvals: [],
  history: [],
  backups: [],
  reports: [],
  chatMessages: [],
  accountProfiles: [],
  businessSales: [],
  businessConfig: {
    ledgerName: 'MHITSOLUTION — বিজনেস হিসাব',
    defaultCurrency: 'BDT',
  },
  workers: [],
  workerActivity: [],
  senderCampaigns: [],
  customSheets: [],
  sheetFolders: [],
  sheetAccessLogs: [],
  branding: DEFAULT_BRANDING,
  aiMemoryNotes: [],
  desktopTargetPath: 'C:\\windows 11\\Elis\\elis-—-personal-ai-desktop-assistant',
};

function ensureDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function normalizeBranding(raw: Partial<AdminBrandingConfig> | undefined): AdminBrandingConfig {
  const themeId = sanitizeThemeId(raw?.themeId) || DEFAULT_BRANDING.themeId;
  const brandTitle =
    typeof raw?.brandTitle === 'string' && raw.brandTitle.trim()
      ? raw.brandTitle.trim().slice(0, 80)
      : DEFAULT_BRANDING.brandTitle;
  const bgOpacityNum = Number(raw?.bgOpacity);
  const bgOpacity = Number.isFinite(bgOpacityNum)
    ? Math.min(45, Math.max(5, Math.round(bgOpacityNum)))
    : DEFAULT_BRANDING.bgOpacity;

  let avatarImage: string | undefined = DEFAULT_BRANDING.avatarImage;
  if (raw && 'avatarImage' in raw) {
    try {
      avatarImage = sanitizeBrandingImage(raw.avatarImage);
    } catch {
      avatarImage = DEFAULT_BRANDING.avatarImage;
    }
  }

  let backgroundImage: string | undefined;
  if (raw && 'backgroundImage' in raw) {
    try {
      backgroundImage = sanitizeBrandingImage(raw.backgroundImage);
    } catch {
      backgroundImage = undefined;
    }
  }

  return {
    themeId,
    brandTitle,
    avatarImage,
    backgroundImage,
    bgOpacity,
    applyToSharedSheets: raw?.applyToSharedSheets !== false,
    defaultDark: raw?.defaultDark !== false,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : DEFAULT_BRANDING.updatedAt,
  };
}

export function getPublicBranding(): AdminBrandingConfig {
  return normalizeBranding(loadState().branding);
}

function hydrateParsedState(parsed: Partial<ElisStoreState>): ElisStoreState {
  return {
    approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
    history: Array.isArray(parsed.history) ? parsed.history : [],
    backups: Array.isArray(parsed.backups) ? parsed.backups : [],
    reports: Array.isArray(parsed.reports) ? parsed.reports : [],
    chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages : [],
    accountProfiles: Array.isArray(parsed.accountProfiles) ? parsed.accountProfiles : [],
    businessSales: Array.isArray(parsed.businessSales) ? parsed.businessSales : [],
    businessConfig: {
      ledgerName:
        typeof parsed.businessConfig?.ledgerName === 'string' && parsed.businessConfig.ledgerName.trim()
          ? parsed.businessConfig.ledgerName.trim()
          : DEFAULT_STATE.businessConfig.ledgerName,
      defaultCurrency: parsed.businessConfig?.defaultCurrency === 'USD' ? 'USD' : 'BDT',
    },
    workers: Array.isArray(parsed.workers) ? parsed.workers : [],
    workerActivity: Array.isArray(parsed.workerActivity) ? parsed.workerActivity : [],
    senderCampaigns: Array.isArray(parsed.senderCampaigns) ? parsed.senderCampaigns : [],
    customSheets: Array.isArray(parsed.customSheets) ? parsed.customSheets : [],
    sheetFolders: Array.isArray(parsed.sheetFolders) ? parsed.sheetFolders : [],
    sheetAccessLogs: Array.isArray(parsed.sheetAccessLogs) ? parsed.sheetAccessLogs : [],
    authConfig:
      parsed.authConfig && typeof parsed.authConfig.passwordHash === 'string'
        ? {
            passwordHash: parsed.authConfig.passwordHash,
            updatedAt: parsed.authConfig.updatedAt || new Date().toISOString(),
            ...(parsed.authConfig.overridesEnv ? { overridesEnv: true } : {}),
            ...(typeof parsed.authConfig.overriddenEnvHash === 'string'
              ? { overriddenEnvHash: parsed.authConfig.overriddenEnvHash }
              : {}),
          }
        : undefined,
    branding: normalizeBranding(parsed.branding),
    aiMemoryNotes: Array.isArray(parsed.aiMemoryNotes)
      ? parsed.aiMemoryNotes.map(String).filter(Boolean).slice(-40)
      : [],
    desktopTargetPath: parsed.desktopTargetPath || DEFAULT_STATE.desktopTargetPath,
  };
}

function tryReadStateFile(filePath: string): ElisStoreState | null {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf-8');
  if (!raw.trim()) return null;
  const parsed = JSON.parse(raw) as Partial<ElisStoreState>;
  return hydrateParsedState(parsed);
}

export function loadState(): ElisStoreState {
  const stateFile = getStateFilePath();
  const backupFile = `${stateFile}.bak`;
  ensureDir(path.dirname(stateFile));

  try {
    const primary = tryReadStateFile(stateFile);
    if (primary) return primary;
  } catch (err) {
    console.warn(`[store] Primary state.json corrupt or unreadable (${err instanceof Error ? err.message : String(err)}), attempting .bak recovery...`);
  }

  try {
    const recovered = tryReadStateFile(backupFile);
    if (recovered) {
      saveState(recovered);
      return recovered;
    }
  } catch (bakErr) {
    console.error(`[store] Backup state.json.bak recovery failed:`, bakErr);
  }

  if (!fs.existsSync(stateFile)) {
    const initial = structuredClone(DEFAULT_STATE);
    saveState(initial);
    return initial;
  }

  return structuredClone(DEFAULT_STATE);
}

export function saveState(state: ElisStoreState): void {
  const stateFile = getStateFilePath();
  const backupFile = `${stateFile}.bak`;
  ensureDir(path.dirname(stateFile));
  const payload = JSON.stringify(state, null, 2);
  const tmpFile = `${stateFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;

  if (fs.existsSync(stateFile)) {
    try {
      fs.copyFileSync(stateFile, backupFile);
      fs.chmodSync(backupFile, 0o600);
    } catch {
      // best effort backup prior to swap
    }
  }

  const fd = fs.openSync(tmpFile, 'w', 0o600);
  try {
    fs.writeSync(fd, payload, null, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpFile, stateFile);
}

export function addHistoryLog(
  entry: Omit<ActionLog, 'id' | 'timestamp'>
): ActionLog {
  const state = loadState();
  const fullEntry: ActionLog = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  state.history = [fullEntry, ...state.history].slice(0, 120);
  saveState(state);
  return fullEntry;
}

export function addPendingApproval(
  item: Omit<PendingApproval, 'id' | 'status' | 'createdAt'>
): PendingApproval {
  const state = loadState();
  const fullItem: PendingApproval = {
    id: `apr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    status: 'pending',
    createdAt: new Date().toISOString(),
    ...item,
  };
  state.approvals = [fullItem, ...state.approvals].slice(0, 60);
  saveState(state);
  addHistoryLog({
    category: 'security',
    action: `Approval Queued: ${item.title}`,
    detail: item.description,
    status: 'pending',
  });
  return fullItem;
}

export function addReport(
  report: Omit<GeneratedReport, 'id' | 'createdAt'>
): GeneratedReport {
  const state = loadState();
  const fullReport: GeneratedReport = {
    id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    ...report,
  };
  state.reports = [fullReport, ...state.reports].slice(0, 40);
  saveState(state);
  return fullReport;
}

export function addChatMessage(
  msg: Omit<ChatMessageRecord, 'id' | 'timestamp'>
): ChatMessageRecord {
  const state = loadState();
  const fullMsg: ChatMessageRecord = {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...msg,
  };
  // Store newest-last chronological order for multi-turn conversation replay (keep last 200)
  state.chatMessages = [...state.chatMessages, fullMsg].slice(-200);
  saveState(state);
  return fullMsg;
}

export function addAiMemoryNote(note: string): string[] {
  const clean = String(note || '').trim().slice(0, 300);
  if (!clean) return loadState().aiMemoryNotes || [];
  const state = loadState();
  const existing = (state.aiMemoryNotes || []).filter(
    (n) => n.toLowerCase() !== clean.toLowerCase()
  );
  state.aiMemoryNotes = [...existing, clean].slice(-40);
  saveState(state);
  return state.aiMemoryNotes;
}

export function clearChatMessages(): void {
  const state = loadState();
  state.chatMessages = [];
  saveState(state);
}
