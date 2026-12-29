export type Lang = 'bn' | 'en';

export type NavSection =
  | 'overview'
  | 'desktop'
  | 'files'
  | 'smtp'
  | 'accounts'
  | 'shares'
  | 'sender'
  | 'business'
  | 'workers'
  | 'mesh'
  | 'reports';

export interface ProcessItem {
  pid: number;
  name: string;
  cpuPercent: number;
  memPercent: number;
  elapsed: string;
}

export interface SystemSnapshot {
  hostname: string;
  platform: string;
  arch: string;
  release: string;
  uptimeSeconds: number;
  cpuModel: string;
  cpuCores: number;
  loadAverage: [number, number, number];
  cpuUsageEstimatePercent: number;
  memory: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    usedPercent: number;
  };
  disk: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    usedPercent: number;
    mountPath: string;
  };
  processes: ProcessItem[];
  startupItems: Array<{
    name: string;
    target: string;
    scope: string;
    enabled: boolean;
  }>;
  capturedAt: string;
}

export interface WorkspaceEntry {
  name: string;
  relPath: string;
  isDir: boolean;
  size: number;
  ext: string;
  modifiedAt: string;
  sha256?: string;
}

export interface DuplicateGroup {
  sha256: string;
  size: number;
  wastedBytes: number;
  files: string[];
}

export interface OptimizationScanResult {
  totalFiles: number;
  totalFolders: number;
  totalBytes: number;
  duplicateGroups: DuplicateGroup[];
  potentialDuplicateSavingsBytes: number;
  unnecessaryFiles: WorkspaceEntry[];
  largeFiles: WorkspaceEntry[];
  categoryBreakdown: Array<{ category: string; count: number; bytes: number }>;
}

export interface PendingApproval {
  id: string;
  title: string;
  titleBn: string;
  description: string;
  descriptionBn: string;
  actionType: string;
  risk: 'low' | 'medium' | 'high';
  payload: Record<string, unknown>;
  backupRequired: boolean;
  status: 'pending' | 'approved' | 'rejected';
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

export interface GoogleSecurityLinks {
  signInCheck: string;
  passwordChange: string;
  twoFactor: string;
  appPasswords: string;
  securityActivity: string;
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
  links?: GoogleSecurityLinks;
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

export interface SheetBrandingView {
  themeId: BrandingThemeId;
  brandTitle: string;
  avatarImage?: string;
  bannerImage?: string;
  bgOpacity: number;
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

export interface ShareTrackerSnapshot {
  folders: SheetFolderRecord[];
  sheets: CustomSheetSummary[];
  logs: SheetAccessLog[];
  workers: Array<{ id: string; name: string; username: string }>;
}

export type SheetCheckMode = 'check_only' | 'check_and_update';
export type SheetCheckRetryMode = 'all' | 'resume' | 'retry_captcha' | 'retry_failed';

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
  concurrency?: number;
  skipCaptchaImmediately?: boolean;
  hasCustomNewPassword: boolean;
  autoGenerateNewPassword: boolean;
  autoSetup2fa: boolean;
  targetRowIds: string[];
  completedRowIds: string[];
  captchaRowIds?: string[];
  failedRowIds?: string[];
  activeEmails?: string[];
  captchaQueueCount?: number;
  remainingCount?: number;
  total: number;
  done: number;
  goodCount: number;
  issueCount: number;
  currentRowId: string;
  currentEmail: string;
  currentStage: string;
  lastError?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  pendingCaptcha?: SheetPendingCaptcha;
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

export interface BusinessSummary {
  totalTransactions: number;
  totalQuantitySold: number;
  bdt: { totalSell: number; totalPaid: number; totalDue: number };
  usd: { totalSell: number; totalPaid: number; totalDue: number };
}

export type AuthRole = 'master' | 'worker';

export type WorkerAssignableTab =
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
  allowedTabs: WorkerAssignableTab[];
  canExportData: boolean;
  canDeleteRecords: boolean;
  canSendBulkMail: boolean;
  dailySendLimit: number;
}

export interface PublicWorkerProfile {
  id: string;
  name: string;
  username: string;
  enabled: boolean;
  expiresAt?: string;
  avatarImage?: string;
  permissions: WorkerPermissions;
  emailsSentToday: number;
  emailsSentTotal: number;
  lastSentDate?: string;
  lastLoginAt?: string;
  lastActionAt?: string;
  activeSessionCount: number;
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

export interface SmtpSenderAccount {
  id: string;
  host: string;
  port: number;
  email: string;
  appPassword: string;
  fromName?: string;
  replyTo?: string;
  verified?: boolean;
  statusNote?: string;
}

export interface SenderRecipient {
  email: string;
  name?: string;
  fields: Record<string, string>;
}

export interface SenderCampaignRecord {
  id: string;
  name: string;
  subject: string;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  senderPoolCount: number;
  operatorRole: AuthRole;
  operatorName: string;
  createdAt: string;
}

export interface AuthStatusResponse {
  configured: boolean;
  source: 'env' | 'stored' | 'unclaimed';
  authenticated: boolean;
  role?: AuthRole;
  displayName?: string;
  username?: string;
  avatarImage?: string;
  permissions?: WorkerPermissions;
  branding?: AdminBrandingConfig;
}

export interface ElisStoreState {
  approvals: PendingApproval[];
  history: ActionLog[];
  backups: BackupRecord[];
  reports: GeneratedReport[];
  chatMessages: ChatMessageRecord[];
  accountProfiles?: AccountSecurityProfile[];
  businessSales?: BusinessSaleRecord[];
  businessConfig?: BusinessConfig;
  branding?: AdminBrandingConfig;
  desktopTargetPath: string;
}

export interface SessionAccountSecrets {
  passwords: Record<string, string>;
  appPasswords: Record<string, string>;
  totpSecrets: Record<string, string>;
}

export interface BatchCheckResultItem {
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

export interface OverviewResponse {
  system: SystemSnapshot;
  optimization: OptimizationScanResult;
  state: ElisStoreState;
}

export interface LiveDashboardMetrics {
  totalTasks: number;
  completedTasks: number;
  pendingTasks: number;
  failedTasks: number;
  currentProcessingTask: string;
  processingPercentage: number;
  currentSessionDurationSec: number;
  totalRuntimeSec: number;
  lastSuccessfulCheckpoint: string;
  lastBackupTime: string;
  cpuUsagePercent: number;
  ramUsagePercent: number;
  ramUsageMb: number;
  systemTotalRamMb: number;
  workerHealth: 'HEALTHY' | 'THROTTLED' | 'PAUSED_OFFLINE' | 'DEGRADED' | 'CRITICAL' | 'IDLE';
  recoveryStatus: string;
  activeJobKind: 'smtp' | 'imap' | 'none';
  watchdogStatus: { active: boolean; lastHeartbeat: string; restartCount: number };
  deadLetterQueueCount: number;
  backupCount: number;
  systemUptimeSec: number;
}

export interface ResilienceTestResult {
  testNumber: number;
  name: string;
  status: 'PASSED' | 'FAILED' | 'NOT_TESTED';
  detail: string;
  metric?: string;
  durationMs: number;
}

export interface ReliabilityConfig {
  maxRamPercent: number;
  maxCpuPercent: number;
  throttleDelayMs: number;
  maxWorkerConcurrency: number;
  autoResumeOnCrash: boolean;
  backupRetentionCount: number;
  maxRetryAttempts: number;
  initialBackoffMs: number;
  maxBackoffMs: number;
  periodicCleanupIntervalMs: number;
}

export interface ResilienceDiagnosticsResponse {
  passedCount: number;
  failedCount: number;
  notTestedCount: number;
  tests: ResilienceTestResult[];
  overallGrade: 'A+' | 'A' | 'B' | 'FAIL';
}

export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

export interface TotpProjectEntry {
  id: string;
  label: string;
  issuer: string;
  secret: string;
  algorithm: TotpAlgorithm;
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

export interface TotpLiveCodeItem {
  id: string;
  label: string;
  issuer: string;
  algorithm: TotpAlgorithm;
  digits: 6 | 7 | 8;
  periodSeconds: number;
  code: string;
  previousCode: string;
  nextCode: string;
  secondsRemaining: number;
  otpauthUri: string;
}
