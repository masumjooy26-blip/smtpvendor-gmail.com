import {
  Activity,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FileSpreadsheet,
  KeyRound,
  Link2,
  Lock,
  MailCheck,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccountSecurityProfile,
  BatchCheckResultItem,
  BrandingThemeId,
  CustomSheetSummary,
  Lang,
  SessionAccountSecrets,
  SheetFolderRecord,
  WorkspaceEntry,
} from '../types';
import { authFetch, downloadProtectedFile } from '../utils/authFetch';
import {
  compressImageFileToDataUrl,
  isSafeDisplayImageSrc,
  THEME_PRESETS,
} from '../utils/branding';
import { computeBrowserTotp } from '../utils/totp';
import { LiveTotpAuthenticatorCard } from './LiveTotpAuthenticatorCard';

interface Props {
  lang: Lang;
  isMaster?: boolean;
  sessionSecrets: SessionAccountSecrets;
  setSessionSecrets: React.Dispatch<React.SetStateAction<SessionAccountSecrets>>;
  onRefreshOverview: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

type RunnerTask =
  | 'gmail_login_check'
  | 'gmail_change_password'
  | 'verify_smtp'
  | 'generate_totp'
  | 'open_signin'
  | 'open_password'
  | 'open_2fa'
  | 'open_app_pass'
  | 'mark_pw_rotated';

type StatusFilter =
  | 'all'
  | 'login_verified'
  | 'smtp_verified'
  | 'ready_for_login'
  | 'challenge_required'
  | 'failed'
  | 'untested';

interface LiveMonitorState {
  active: boolean;
  aborted: boolean;
  total: number;
  checkedCount: number;
  currentAccountId: string;
  currentEmail: string;
  currentStage: string;
  startedAtMs: number;
  elapsedMs: number;
  summary: {
    verifiedCount: number;
    readyCount: number;
    challengeCount: number;
    failedCount: number;
  };
  logs: BatchCheckResultItem[];
}

async function safeJsonFetch<T = Record<string, unknown>>(
  url: string,
  options?: RequestInit
): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const res = await authFetch(url, options);
  const raw = await res.text();
  let parsed: (T & { error?: string }) | null = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw) as T & { error?: string };
    } catch {
      parsed = null;
    }
  }
  if (!parsed) {
    throw new Error(
      res.ok
        ? 'Invalid response format from mIT server.'
        : `Server returned HTTP ${res.status}.`
    );
  }
  return { ok: res.ok, status: res.status, data: parsed };
}

export const AccountSecurityPanel: React.FC<Props> = ({
  lang,
  isMaster = true,
  sessionSecrets,
  setSessionSecrets,
  onRefreshOverview,
  onNotify,
}) => {
  const [profiles, setProfiles] = useState<AccountSecurityProfile[]>([]);
  const [csvFiles, setCsvFiles] = useState<string[]>(['gmail_smtp_accounts.csv']);
  const [selectedCsv, setSelectedCsv] = useState('gmail_smtp_accounts.csv');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const isInitialLoadRef = useRef(true);

  // Selection, Pagination & Table UI state (persisted so settings never reset)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [revealedRows, setRevealedRows] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState(() => localStorage.getItem('elis_acc_searchQuery') || '');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(
    () => (localStorage.getItem('elis_acc_statusFilter') as StatusFilter) || 'all'
  );
  const [exactStatusFilter, setExactStatusFilter] = useState<string>(
    () => localStorage.getItem('elis_acc_exactStatusFilter') || 'all'
  );
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<50 | 100 | 200>(() => {
    const saved = Number(localStorage.getItem('elis_acc_pageSize'));
    return saved === 100 || saved === 200 ? saved : 50;
  });
  const [activeProfile, setActiveProfile] = useState<AccountSecurityProfile | null>(null);
  const [showAddDrawer, setShowAddDrawer] = useState(false);
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [showBulkExportModal, setShowBulkExportModal] = useState(false);
  const [showUsageGuide, setShowUsageGuide] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [autoCheckOnUpload, setAutoCheckOnUpload] = useState(
    () => localStorage.getItem('elis_acc_autoCheckOnUpload') !== 'false'
  );

  // Shareable Password-Protected Worker Excel Sheets (1 Link = 1 Sheet)
  const [customSheets, setCustomSheets] = useState<CustomSheetSummary[]>([]);
  const [sheetFolders, setSheetFolders] = useState<SheetFolderRecord[]>([]);
  const [showSheetsSection, setShowSheetsSection] = useState(true);
  const [showCreateSheetModal, setShowCreateSheetModal] = useState(false);
  const [sheetTitleInput, setSheetTitleInput] = useState('');
  const [sheetPasswordInput, setSheetPasswordInput] = useState('');
  const [sheetFolderInput, setSheetFolderInput] = useState('');
  const [sheetWorkerInput, setSheetWorkerInput] = useState('');
  const [sheetAllowEdit, setSheetAllowEdit] = useState(true);
  const [sheetAllowCheck, setSheetAllowCheck] = useState(true);
  const [sheetSourceMode, setSheetSourceMode] = useState<'selected' | 'filtered' | 'blank'>('filtered');
  const [sheetThemeInput, setSheetThemeInput] = useState<BrandingThemeId | ''>('');
  const [sheetBannerInput, setSheetBannerInput] = useState<string>('');
  const [editingSheetBrand, setEditingSheetBrand] = useState<CustomSheetSummary | null>(null);
  const [editSheetTheme, setEditSheetTheme] = useState<BrandingThemeId | ''>('');
  const [editSheetBanner, setEditSheetBanner] = useState<string>('');
  const [createdSheetLinkInfo, setCreatedSheetLinkInfo] = useState<{
    id: string;
    title: string;
    url: string;
    password: string;
  } | null>(null);

  const [queuedLaunchLinks, setQueuedLaunchLinks] = useState<{
    label: string;
    items: Array<{ id: string; email: string; url: string }>;
  } | null>(null);
  const [guidedLoginState, setGuidedLoginState] = useState<{
    queueIds: string[];
    currentIndex: number;
  } | null>(null);

  // Read lifted in-memory ONLY session credentials (persists across tab switches in RAM)
  const sessionPasswords = sessionSecrets.passwords;
  const sessionAppPasswords = sessionSecrets.appPasswords;
  const sessionTotpSecrets = sessionSecrets.totpSecrets;

  const [sessionTotpCodes, setSessionTotpCodes] = useState<Record<string, string>>({});
  const [totpTickSec, setTotpTickSec] = useState(() => Math.floor(Date.now() / 1000));

  // Task Runner, Live Auto-Checker Stream & Batch Pipeline Settings (persisted + resumable)
  const [selectedTask, setSelectedTask] = useState<RunnerTask>(
    () => (localStorage.getItem('elis_acc_selectedTask') as RunnerTask) || 'gmail_login_check'
  );
  const [batchNewPassword, setBatchNewPassword] = useState('');
  const [autoGenerateNewPw, setAutoGenerateNewPw] = useState(
    () => localStorage.getItem('elis_acc_autoGenerateNewPw') !== 'false'
  );
  const [batchQuantity, setBatchQuantity] = useState(() => {
    const n = Number(localStorage.getItem('elis_acc_batchQuantity'));
    return Number.isFinite(n) && n >= 1 ? Math.min(2000, n) : 2000;
  });
  const [delaySeconds, setDelaySeconds] = useState(() => {
    const n = Number(localStorage.getItem('elis_acc_delaySeconds'));
    return Number.isFinite(n) && n >= 0 ? n : 0.2;
  });
  const [maxRetries, setMaxRetries] = useState(() => {
    const n = Number(localStorage.getItem('elis_acc_maxRetries'));
    return Number.isFinite(n) && n >= 1 ? Math.min(3, n) : 2;
  });
  const [runningBatch, setRunningBatch] = useState(false);
  const [liveMonitor, setLiveMonitor] = useState<LiveMonitorState | null>(null);
  const [batchResumeCheckpoint, setBatchResumeCheckpoint] = useState<{
    remainingIds: string[];
    completedCount: number;
    totalCount: number;
    mode: 'auto' | 'gmail_login' | 'smtp_only' | 'change_password';
  } | null>(() => {
    try {
      const raw = localStorage.getItem('elis_acc_batch_resume');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.remainingIds) && parsed.remainingIds.length > 0 ? parsed : null;
    } catch {
      return null;
    }
  });
  const [pendingAutoDetectEmail, setPendingAutoDetectEmail] = useState<string | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  // Single Account Add Form
  const [newEmail, setNewEmail] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newRecovery, setNewRecovery] = useState('');
  const [newTwoFactor, setNewTwoFactor] = useState<'unknown' | 'enabled' | 'pending_setup'>('unknown');
  const [newChallengeFlag, setNewChallengeFlag] = useState(false);
  const [newSessionPassword, setNewSessionPassword] = useState('');
  const [newSessionAppPw, setNewSessionAppPw] = useState('');
  const [newSessionTotp, setNewSessionTotp] = useState('');

  // Bulk Import State
  const [bulkRawText, setBulkRawText] = useState('');
  const fileUploadRef = useRef<HTMLInputElement | null>(null);
  const directCsvInputRef = useRef<HTMLInputElement | null>(null);

  // Bulk Export Options
  const [exportFormat, setExportFormat] = useState<'csv' | 'json'>('csv');
  const [exportVerifiedOnly, setExportVerifiedOnly] = useState(false);
  const [exportMaskTotp, setExportMaskTotp] = useState(true);

  // Strong Password Generator
  const [pwLength, setPwLength] = useState(20);
  const [pwSymbols, setPwSymbols] = useState(true);
  const [generatedPw, setGeneratedPw] = useState<{
    password: string;
    length: number;
    entropyBits: number;
  } | null>(null);
  const [showGeneratedPw, setShowGeneratedPw] = useState(true);

  // Quick Single-Row App Password Verifier
  const [verifyEmail, setVerifyEmail] = useState('');
  const [verifyAppPw, setVerifyAppPw] = useState('');
  const [verifyPort, setVerifyPort] = useState<587 | 465>(587);
  const [verifyingAuth, setVerifyingAuth] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{
    authenticated: boolean;
    message: string;
    latencyMs: number;
  } | null>(null);

  const updateSingleSecret = useCallback(
    (kind: keyof SessionAccountSecrets, id: string, value: string) => {
      setSessionSecrets((prev) => ({
        ...prev,
        [kind]: {
          ...prev[kind],
          [id]: value,
        },
      }));
    },
    [setSessionSecrets]
  );

  const mergeImportedSecrets = useCallback(
    (
      imported?: Record<
        string,
        { password?: string; appPassword?: string; totpSecret?: string }
      >
    ): SessionAccountSecrets => {
      const nextPasswords: Record<string, string> = {};
      const nextAppPw: Record<string, string> = {};
      const nextTotp: Record<string, string> = {};
      if (imported) {
        for (const [id, sec] of Object.entries(imported)) {
          if (sec.password) nextPasswords[id] = sec.password;
          if (sec.appPassword) nextAppPw[id] = sec.appPassword;
          if (sec.totpSecret) nextTotp[id] = sec.totpSecret;
        }
      }
      const combined: SessionAccountSecrets = {
        passwords: { ...sessionSecrets.passwords, ...nextPasswords },
        appPasswords: { ...sessionSecrets.appPasswords, ...nextAppPw },
        totpSecrets: { ...sessionSecrets.totpSecrets, ...nextTotp },
      };
      setSessionSecrets((prev) => ({
        passwords: { ...prev.passwords, ...nextPasswords },
        appPasswords: { ...prev.appPasswords, ...nextAppPw },
        totpSecrets: { ...prev.totpSecrets, ...nextTotp },
      }));
      return combined;
    },
    [sessionSecrets.appPasswords, sessionSecrets.passwords, sessionSecrets.totpSecrets, setSessionSecrets]
  );

  useEffect(() => {
    if (!liveMonitor?.active) return;
    const timer = setInterval(() => {
      setLiveMonitor((prev) =>
        prev && prev.active ? { ...prev, elapsedMs: Date.now() - prev.startedAtMs } : prev
      );
    }, 250);
    return () => clearInterval(timer);
  }, [liveMonitor?.active]);

  useEffect(() => {
    localStorage.setItem('elis_acc_searchQuery', searchQuery);
    localStorage.setItem('elis_acc_statusFilter', statusFilter);
    localStorage.setItem('elis_acc_exactStatusFilter', exactStatusFilter);
    localStorage.setItem('elis_acc_pageSize', String(pageSize));
    localStorage.setItem('elis_acc_autoCheckOnUpload', String(autoCheckOnUpload));
    localStorage.setItem('elis_acc_selectedTask', selectedTask);
    localStorage.setItem('elis_acc_autoGenerateNewPw', String(autoGenerateNewPw));
    localStorage.setItem('elis_acc_batchQuantity', String(batchQuantity));
    localStorage.setItem('elis_acc_delaySeconds', String(delaySeconds));
    localStorage.setItem('elis_acc_maxRetries', String(maxRetries));
  }, [
    searchQuery,
    statusFilter,
    exactStatusFilter,
    pageSize,
    autoCheckOnUpload,
    selectedTask,
    autoGenerateNewPw,
    batchQuantity,
    delaySeconds,
    maxRetries,
  ]);

  useEffect(() => {
    return () => {
      batchAbortRef.current?.abort();
    };
  }, []);

  const loadAccounts = useCallback(async () => {
    if (isInitialLoadRef.current) {
      setLoading(true);
    }
    try {
      const [accRes, filesRes, sheetsRes, foldersRes] = await Promise.all([
        safeJsonFetch<{ profiles?: AccountSecurityProfile[] }>('/api/accounts'),
        safeJsonFetch<{ entries?: WorkspaceEntry[] }>('/api/files/list').catch(() => null),
        safeJsonFetch<{ sheets?: CustomSheetSummary[] }>('/api/sheets').catch(() => null),
        isMaster
          ? safeJsonFetch<{ folders?: SheetFolderRecord[] }>('/api/sheet-folders').catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!accRes.ok) throw new Error(accRes.data.error || 'Failed to load accounts');
      const list = accRes.data.profiles || [];
      setProfiles(list);
      if (list.length > 0) {
        setVerifyEmail((prev) => prev || list[0].email);
      }

      if (filesRes && filesRes.ok) {
        const csvs = (filesRes.data.entries || [])
          .filter((e) => !e.isDir && e.ext === '.csv')
          .map((e) => e.relPath);
        if (csvs.length > 0) {
          setCsvFiles(csvs);
          setSelectedCsv((prev) => (csvs.includes(prev) ? prev : csvs[0]));
        }
      }
      if (sheetsRes && sheetsRes.ok && Array.isArray(sheetsRes.data.sheets)) {
        setCustomSheets(sheetsRes.data.sheets);
      }
      if (foldersRes && foldersRes.ok && Array.isArray(foldersRes.data.folders)) {
        setSheetFolders(foldersRes.data.folders);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load accounts', 'error');
    } finally {
      isInitialLoadRef.current = false;
      setLoading(false);
    }
  }, [isMaster, onNotify]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const getNormalizedStatus = useCallback(
    (acc: AccountSecurityProfile): Exclude<StatusFilter, 'all'> => {
      if (acc.lastStatus === 'login_verified') return 'login_verified';
      if (acc.challengeFlag || acc.lastStatus === 'challenge_required') return 'challenge_required';
      if (acc.lastStatus === 'smtp_verified' || acc.appPasswordVerified) return 'smtp_verified';
      if (acc.loginVerified) return 'login_verified';
      if (acc.lastStatus === 'ready_for_login') return 'ready_for_login';
      if (acc.lastStatus === 'failed' || acc.accountHealth === 'bad') return 'failed';
      return 'untested';
    },
    []
  );

  const getExcelStatusLabel = useCallback(
    (acc: AccountSecurityProfile): string => {
      if (acc.shortStatus?.trim()) return acc.shortStatus.trim();
      const norm = getNormalizedStatus(acc);
      switch (norm) {
        case 'login_verified':
          return acc.twoFaVerified ? 'GOOD (2FA OK)' : 'GOOD (LOGIN OK)';
        case 'smtp_verified':
          return 'SMTP VERIFIED';
        case 'ready_for_login':
          return 'LOGIN READY';
        case 'challenge_required':
          return 'CHALLENGE FLAG';
        case 'failed':
          return 'FAILED';
        default:
          return 'UNTESTED';
      }
    },
    [getNormalizedStatus]
  );

  const getExcelBadgeClass = useCallback((label: string): string => {
    const u = label.toUpperCase();
    if (u.startsWith('GOOD') || u.startsWith('2026') || u.includes('SMTP VERIFIED')) {
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    }
    if (
      u.includes('WRONG') ||
      u.includes('NOT FOUND') ||
      u.includes('DISABLED') ||
      u.includes('FAILED') ||
      u.includes('BAD')
    ) {
      return 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30';
    }
    if (u === 'UNTESTED' || u === 'LOGIN READY') {
      return 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300/60 dark:border-slate-700';
    }
    return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30';
  }, []);

  const stats = useMemo(
    () => ({
      total: profiles.length,
      loginVerified: profiles.filter((p) => getNormalizedStatus(p) === 'login_verified').length,
      verified: profiles.filter((p) => getNormalizedStatus(p) === 'smtp_verified').length,
      ready: profiles.filter((p) => getNormalizedStatus(p) === 'ready_for_login').length,
      challenged: profiles.filter((p) => getNormalizedStatus(p) === 'challenge_required').length,
      failed: profiles.filter((p) => getNormalizedStatus(p) === 'failed').length,
      untested: profiles.filter((p) => getNormalizedStatus(p) === 'untested').length,
      twoFa: profiles.filter((p) => p.twoFactorStatus === 'enabled').length,
    }),
    [profiles, getNormalizedStatus]
  );

  const statusBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of profiles) {
      const label = getExcelStatusLabel(p);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [profiles, getExcelStatusLabel]);

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return profiles.filter((p) => {
      if (statusFilter !== 'all' && getNormalizedStatus(p) !== statusFilter) return false;
      if (exactStatusFilter !== 'all' && getExcelStatusLabel(p) !== exactStatusFilter) return false;
      if (!q) return true;
      return (
        p.email.toLowerCase().includes(q) ||
        p.label.toLowerCase().includes(q) ||
        (p.shortStatus && p.shortStatus.toLowerCase().includes(q)) ||
        (p.recoveryEmail && p.recoveryEmail.toLowerCase().includes(q)) ||
        (p.lastDetail && p.lastDetail.toLowerCase().includes(q)) ||
        (p.notes && p.notes.toLowerCase().includes(q))
      );
    });
  }, [profiles, searchQuery, statusFilter, exactStatusFilter, getNormalizedStatus, getExcelStatusLabel]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, exactStatusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredProfiles.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedProfiles = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredProfiles.slice(start, start + pageSize);
  }, [filteredProfiles, safePage, pageSize]);

  // Compute live 1-second TOTP codes ONLY for visible paginated rows (+ active modal/guided row) so 1000+ accounts never hang the UI
  const visibleTotpTargetIds = useMemo(() => {
    const ids = paginatedProfiles.map((p) => p.id);
    if (activeProfile?.id) ids.push(activeProfile.id);
    const guidedCur = guidedLoginState?.queueIds[guidedLoginState.currentIndex];
    if (guidedCur) ids.push(guidedCur);
    return Array.from(new Set(ids));
  }, [paginatedProfiles, activeProfile?.id, guidedLoginState]);

  const hasVisibleTotpSecret = useMemo(
    () => visibleTotpTargetIds.some((id) => Boolean(sessionTotpSecrets[id]?.trim())),
    [visibleTotpTargetIds, sessionTotpSecrets]
  );

  useEffect(() => {
    if (!hasVisibleTotpSecret) return;
    const timer = setInterval(() => {
      setTotpTickSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [hasVisibleTotpSecret]);

  const liveRowTotps = useMemo(() => {
    void totpTickSec;
    const out: Record<string, { code: string; secondsRemaining: number }> = {};
    for (const id of visibleTotpTargetIds) {
      const secret = sessionTotpSecrets[id];
      if (!secret?.trim()) continue;
      const computed = computeBrowserTotp(secret);
      if (computed) out[id] = computed;
    }
    return out;
  }, [visibleTotpTargetIds, sessionTotpSecrets, totpTickSec]);

  const allFilteredSelected =
    filteredProfiles.length > 0 && filteredProfiles.every((p) => selectedIds.has(p.id));
  const someFilteredSelected =
    !allFilteredSelected && filteredProfiles.some((p) => selectedIds.has(p.id));

  function toggleRow(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleRevealRow(id: string) {
    setRevealedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allVisibleRevealed =
    paginatedProfiles.length > 0 && paginatedProfiles.every((p) => revealedRows.has(p.id));

  function toggleRevealAllVisible() {
    setRevealedRows((prev) => {
      const next = new Set(prev);
      if (allVisibleRevealed) {
        for (const p of paginatedProfiles) next.delete(p.id);
      } else {
        for (const p of paginatedProfiles) next.add(p.id);
      }
      return next;
    });
  }

  function selectAllVisible() {
    setSelectedIds(new Set(filteredProfiles.map((p) => p.id)));
  }

  function deselectAll() {
    setSelectedIds(new Set());
  }

  function toggleHeaderSelectAll() {
    if (allFilteredSelected) {
      deselectAll();
    } else {
      selectAllVisible();
    }
  }

  function getTargetQueue(): AccountSecurityProfile[] {
    const base =
      selectedIds.size > 0
        ? filteredProfiles.filter((p) => selectedIds.has(p.id))
        : filteredProfiles;
    return base.slice(0, Math.max(1, batchQuantity));
  }

  async function handleAddAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setBusy(true);
    try {
      const { ok, data } = await safeJsonFetch<{ profile: AccountSecurityProfile }>('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: newEmail,
          label: newLabel,
          recoveryEmail: newRecovery,
          twoFactorStatus: newTotpSecretCheck(newTwoFactor, newSessionTotp),
          challengeFlag: newChallengeFlag,
        }),
      });
      if (!ok) throw new Error(data.error || 'Failed to add account');

      const created = data.profile;
      if (newSessionPassword.trim() || newSessionAppPw.trim() || newSessionTotp.trim()) {
        mergeImportedSecrets({
          [created.id]: {
            ...(newSessionPassword.trim() ? { password: newSessionPassword.trim() } : {}),
            ...(newSessionAppPw.trim() ? { appPassword: newSessionAppPw.trim() } : {}),
            ...(newSessionTotp.trim() ? { totpSecret: newSessionTotp.trim() } : {}),
          },
        });
      }

      setNewEmail('');
      setNewLabel('');
      setNewRecovery('');
      setNewTwoFactor('unknown');
      setNewChallengeFlag(false);
      setNewSessionPassword('');
      setNewSessionAppPw('');
      setNewSessionTotp('');
      setShowAddDrawer(false);

      await loadAccounts();
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `অ্যাকাউন্ট যুক্ত হয়েছে: ${created.email}`
          : `Added account: ${created.email}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Add failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  function newTotpSecretCheck(
    explicit: 'unknown' | 'enabled' | 'pending_setup',
    secret: string
  ): 'unknown' | 'enabled' | 'pending_setup' {
    return secret.trim() ? 'enabled' : explicit;
  }

  async function handleBulkImportSubmit() {
    if (!bulkRawText.trim()) return;
    setBusy(true);
    try {
      const { ok, data } = await safeJsonFetch<{
        addedCount: number;
        updatedCount: number;
        skippedCount: number;
        profiles: AccountSecurityProfile[];
        sessionSecrets?: Record<
          string,
          { password?: string; appPassword?: string; totpSecret?: string }
        >;
      }>('/api/accounts/bulk-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: bulkRawText, sourceLabel: 'bulk_paste_or_file' }),
      });
      if (!ok) throw new Error(data.error || 'Bulk import failed');

      const merged = mergeImportedSecrets(data.sessionSecrets);
      setBulkRawText('');
      setSearchQuery('');
      setStatusFilter('all');
      setShowBulkImportModal(false);
      if (Array.isArray(data.profiles)) setProfiles(data.profiles);
      else await loadAccounts();
      await onRefreshOverview();

      const totalLoaded = (data.addedCount || 0) + (data.updatedCount || 0);
      if (totalLoaded === 0) {
        onNotify(
          lang === 'bn'
            ? `কোনো বৈধ ইমেইল পাওয়া যায়নি (Skipped: ${data.skippedCount})। ইমেইল ফরম্যাট যাচাই করুন।`
            : `No valid email addresses found (Skipped: ${data.skippedCount}). Check CSV rows.`,
          'error'
        );
        return;
      }

      onNotify(
        lang === 'bn'
          ? `Bulk Import সম্পন্ন: ${data.addedCount} নতুন, ${data.updatedCount} আপডেট (${
              autoCheckOnUpload ? 'লাইভ অটো-চেক শুরু হচ্ছে...' : 'সেশনে লোড হয়েছে'
            })।`
          : `Bulk Import complete: ${data.addedCount} added, ${data.updatedCount} updated${
              autoCheckOnUpload ? ' — starting live auto-check...' : '.'
            }`
      );

      if (autoCheckOnUpload && Array.isArray(data.profiles)) {
        const importedIds = new Set(Object.keys(data.sessionSecrets || {}));
        const toCheck =
          importedIds.size > 0
            ? data.profiles.filter((p) => importedIds.has(p.id))
            : data.profiles.slice(0, totalLoaded);
        if (toCheck.length > 0) {
          void handleBatchSmtpVerify(toCheck, merged);
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk import failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportWorkspaceCsv() {
    setBusy(true);
    try {
      const { ok, data } = await safeJsonFetch<{
        addedCount: number;
        updatedCount: number;
        skippedCount: number;
        profiles: AccountSecurityProfile[];
        sessionSecrets?: Record<
          string,
          { password?: string; appPassword?: string; totpSecret?: string }
        >;
      }>('/api/accounts/import-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceRelPath: selectedCsv }),
      });
      if (!ok) throw new Error(data.error || 'Import failed');
      const merged = mergeImportedSecrets(data.sessionSecrets);
      setSearchQuery('');
      setStatusFilter('all');
      if (Array.isArray(data.profiles)) setProfiles(data.profiles);
      else await loadAccounts();
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `${selectedCsv} থেকে ${data.addedCount} নতুন ও ${data.updatedCount} আপডেট হয়েছে।`
          : `Imported ${data.addedCount} new, ${data.updatedCount} updated from ${selectedCsv}.`
      );
      if (autoCheckOnUpload && Array.isArray(data.profiles)) {
        const importedIds = new Set(Object.keys(data.sessionSecrets || {}));
        const toCheck =
          importedIds.size > 0 ? data.profiles.filter((p) => importedIds.has(p.id)) : data.profiles;
        if (toCheck.length > 0) {
          void handleBatchSmtpVerify(toCheck, merged);
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV import failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  function handleLocalFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setBulkRawText(text);
      setShowBulkImportModal(true);
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function handleDirectCsvUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      if (!text.trim()) throw new Error('Selected CSV file is empty.');
      const { ok, data } = await safeJsonFetch<{
        addedCount: number;
        updatedCount: number;
        skippedCount: number;
        profiles: AccountSecurityProfile[];
        sessionSecrets?: Record<
          string,
          { password?: string; appPassword?: string; totpSecret?: string }
        >;
      }>('/api/accounts/bulk-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: text, sourceLabel: file.name }),
      });
      if (!ok) throw new Error(data.error || 'CSV import failed');

      const merged = mergeImportedSecrets(data.sessionSecrets);
      setSearchQuery('');
      setStatusFilter('all');
      if (Array.isArray(data.profiles)) setProfiles(data.profiles);
      else await loadAccounts();
      await onRefreshOverview();

      const totalLoaded = (data.addedCount || 0) + (data.updatedCount || 0);
      if (totalLoaded === 0) {
        onNotify(
          lang === 'bn'
            ? `${file.name} ফাইলে কোনো বৈধ Gmail/ইমেইল সারি পাওয়া যায়নি (Skipped: ${data.skippedCount})।`
            : `No valid email rows found in ${file.name} (Skipped: ${data.skippedCount}).`,
          'error'
        );
        return;
      }

      onNotify(
        lang === 'bn'
          ? `${file.name} লোড হয়েছে (${data.addedCount} নতুন, ${data.updatedCount} আপডেট)${
              autoCheckOnUpload ? ' — ড্যাশবোর্ডে লাইভ অটো-চেক চলছে!' : ' — পাসওয়ার্ড ও 2FA প্রস্তুত!'
            }`
          : `Loaded ${file.name} (${data.addedCount} added, ${data.updatedCount} updated)${
              autoCheckOnUpload ? ' — starting live dashboard checker!' : ' — ready.'
            }`
      );

      if (autoCheckOnUpload && Array.isArray(data.profiles)) {
        const importedIds = new Set(Object.keys(data.sessionSecrets || {}));
        const toCheck =
          importedIds.size > 0
            ? data.profiles.filter((p) => importedIds.has(p.id))
            : data.profiles.slice(0, totalLoaded);
        if (toCheck.length > 0) {
          void handleBatchSmtpVerify(toCheck, merged);
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Direct CSV upload failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  function handleDownloadSampleCsv() {
    const sample = [
      'email,password,recovery_email,2fa_secret,app_password,smtp_port,challenge_flag',
      'your.account1@gmail.com,YourStrongPass#1,recovery1@gmail.com,JBSWY3DPEHPK3PXP,abcd efgh ijkl mnop,587,false',
      'your.account2@gmail.com,YourStrongPass#2,recovery2@gmail.com,NB2HI4DTHIXS653XO4XHE3LO,qrst uvwx yzab cdef,587,false',
    ].join('\n');
    const blob = new Blob([sample + '\n'], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'elis_accounts_sample.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(
      lang === 'bn'
        ? 'নমুনা CSV (elis_accounts_sample.csv) ডাউনলোড হয়েছে।'
        : 'Downloaded sample CSV (elis_accounts_sample.csv).'
    );
  }

  function handleStopBatchVerify() {
    batchAbortRef.current?.abort();
  }

  async function handleBatchSmtpVerify(
    customQueue?: AccountSecurityProfile[],
    overrideSecrets?: SessionAccountSecrets,
    modeOverride: 'auto' | 'gmail_login' | 'smtp_only' | 'change_password' = 'auto',
    batchNewPasswordOverride?: string,
    autoGenPwOverride?: boolean
  ) {
    const queue = customQueue || getTargetQueue();
    if (queue.length === 0) {
      onNotify(lang === 'bn' ? 'যাচাই করার জন্য কোনো অ্যাকাউন্ট নেই।' : 'No accounts in queue.', 'error');
      return;
    }

    batchAbortRef.current?.abort();
    const controller = new AbortController();
    batchAbortRef.current = controller;

    const effectivePasswords = overrideSecrets?.passwords ?? sessionPasswords;
    const effectiveAppPasswords = overrideSecrets?.appPasswords ?? sessionAppPasswords;
    const effectiveTotpSecrets = overrideSecrets?.totpSecrets ?? sessionTotpSecrets;

    const effectiveLimit = customQueue ? Math.max(batchQuantity, queue.length) : batchQuantity;
    const items = queue.slice(0, Math.min(2000, effectiveLimit)).map((p) => ({
      id: p.id,
      password: effectivePasswords[p.id] || '',
      appPassword: effectiveAppPasswords[p.id] || '',
      totpSecret: effectiveTotpSecrets[p.id] || '',
      smtpHost: p.smtpHost || 'smtp.gmail.com',
      smtpPort: p.smtpPort || 587,
      challengeFlag: Boolean(p.challengeFlag),
    }));

    let pendingRemainingIds = items.map((i) => i.id);
    const totalBatchTarget = pendingRemainingIds.length;
    const saveResumeCheckpoint = (remaining: string[], completed: number) => {
      if (remaining.length > 0) {
        const cp = {
          remainingIds: remaining,
          completedCount: completed,
          totalCount: totalBatchTarget,
          mode: modeOverride,
        };
        setBatchResumeCheckpoint(cp);
        try {
          localStorage.setItem('elis_acc_batch_resume', JSON.stringify(cp));
        } catch {
          // ignore
        }
      } else {
        setBatchResumeCheckpoint(null);
        localStorage.removeItem('elis_acc_batch_resume');
      }
    };
    saveResumeCheckpoint(pendingRemainingIds, 0);

    const startedAtMs = Date.now();
    setRunningBatch(true);
    setLiveMonitor({
      active: true,
      aborted: false,
      total: items.length,
      checkedCount: 0,
      currentAccountId: '',
      currentEmail: queue[0]?.email || '',
      currentStage:
        modeOverride === 'smtp_only'
          ? 'Initializing SMTP verifier...'
          : 'Starting real Gmail web sign-in checker...',
      startedAtMs,
      elapsedMs: 0,
      summary: { verifiedCount: 0, readyCount: 0, challengeCount: 0, failedCount: 0 },
      logs: [],
    });

    try {
      const res = await authFetch('/api/accounts/batch-verify-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          items,
          maxRetries,
          delaySeconds,
          limit: effectiveLimit,
          checkMode: modeOverride,
          newPassword: batchNewPasswordOverride || undefined,
          autoGenerateNewPassword: Boolean(autoGenPwOverride),
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        let errMsg = `Stream error (${res.status})`;
        try {
          errMsg = JSON.parse(errText).error || errMsg;
        } catch {
          // ignore
        }
        throw new Error(errMsg);
      }

      if (!res.body) {
        throw new Error('Streaming response body unavailable in browser.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalSummary = { verifiedCount: 0, readyCount: 0, challengeCount: 0, failedCount: 0 };
      let wasAborted = false;

      const processLine = (line: string) => {
        if (!line.trim()) return;
        const ev = JSON.parse(line) as
          | { type: 'start'; total: number }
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
              result: BatchCheckResultItem;
              profile: AccountSecurityProfile;
              summary: {
                verifiedCount: number;
                readyCount: number;
                challengeCount: number;
                failedCount: number;
              };
            }
          | {
              type: 'complete';
              aborted: boolean;
              checkedCount: number;
              total: number;
              summary: {
                verifiedCount: number;
                readyCount: number;
                challengeCount: number;
                failedCount: number;
              };
              profiles: AccountSecurityProfile[];
            }
          | { type: 'error'; error: string };

        if (ev.type === 'error') {
          throw new Error(ev.error || 'Batch check stream error');
        }

        if (ev.type === 'start') {
          setLiveMonitor((prev) =>
            prev ? { ...prev, total: ev.total } : prev
          );
          return;
        }

        if (ev.type === 'checking') {
          setLiveMonitor((prev) =>
            prev
              ? {
                  ...prev,
                  total: ev.total,
                  currentAccountId: ev.accountId,
                  currentEmail: ev.email,
                  currentStage: ev.stage,
                }
              : prev
          );
          return;
        }

        if (ev.type === 'result') {
          finalSummary = ev.summary;
          pendingRemainingIds = pendingRemainingIds.filter((id) => id !== ev.profile.id);
          saveResumeCheckpoint(
            pendingRemainingIds,
            totalBatchTarget - pendingRemainingIds.length
          );
          setProfiles((prev) =>
            prev.map((p) => (p.id === ev.profile.id ? ev.profile : p))
          );
          if (ev.result.updatedPassword) {
            updateSingleSecret('passwords', ev.result.accountId, ev.result.updatedPassword);
          }
          if (ev.result.totpCode) {
            setSessionTotpCodes((prev) => ({
              ...prev,
              [ev.result.accountId]: ev.result.totpCode,
            }));
          }
          setLiveMonitor((prev) =>
            prev
              ? {
                  ...prev,
                  checkedCount: prev.checkedCount + 1,
                  summary: ev.summary,
                  logs: [ev.result, ...prev.logs].slice(0, 250),
                }
              : prev
          );
          return;
        }

        if (ev.type === 'complete') {
          finalSummary = ev.summary;
          wasAborted = ev.aborted;
          if (!ev.aborted) {
            saveResumeCheckpoint([], totalBatchTarget);
          }
          if (Array.isArray(ev.profiles)) {
            setProfiles(ev.profiles);
          }
          setLiveMonitor((prev) =>
            prev
              ? {
                  ...prev,
                  active: false,
                  aborted: ev.aborted,
                  currentAccountId: '',
                  currentStage: ev.aborted ? 'Stopped by operator' : 'Completed',
                  elapsedMs: Date.now() - prev.startedAtMs,
                  summary: ev.summary,
                }
              : prev
          );
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          let nlIdx = buffer.indexOf('\n');
          while (nlIdx !== -1) {
            const line = buffer.slice(0, nlIdx);
            buffer = buffer.slice(nlIdx + 1);
            processLine(line);
            nlIdx = buffer.indexOf('\n');
          }
        }
        if (done) {
          if (buffer.trim()) processLine(buffer);
          break;
        }
      }

      await onRefreshOverview();

      onNotify(
        lang === 'bn'
          ? `${wasAborted ? 'চেক থামানো হয়েছে' : 'লাইভ অটো-চেক সম্পন্ন'} — Good / Verified: ${
              finalSummary.verifiedCount
            }, Challenge: ${finalSummary.challengeCount}, Bad / Failed: ${finalSummary.failedCount}`
          : `${wasAborted ? 'Live check stopped' : 'Live auto-check complete'} — Good / Verified: ${
              finalSummary.verifiedCount
            }, Challenge: ${finalSummary.challengeCount}, Bad / Failed: ${finalSummary.failedCount}`,
        finalSummary.verifiedCount > 0 || finalSummary.readyCount > 0 ? 'info' : 'error'
      );
    } catch (err) {
      const abortedByUser = err instanceof DOMException && err.name === 'AbortError';
      setLiveMonitor((prev) =>
        prev
          ? {
              ...prev,
              active: false,
              aborted: abortedByUser,
              currentAccountId: '',
              currentStage: abortedByUser ? 'Stopped by operator' : 'Interrupted',
              elapsedMs: Date.now() - prev.startedAtMs,
            }
          : null
      );
      if (abortedByUser) {
        await loadAccounts();
        await onRefreshOverview();
        onNotify(
          lang === 'bn' ? 'লাইভ অটো-চেক থামানো হয়েছে।' : 'Live auto-check stopped by user.'
        );
      } else {
        onNotify(err instanceof Error ? err.message : 'Batch check failed', 'error');
      }
    } finally {
      setRunningBatch(false);
    }
  }

  async function handleGenerateAllRowTotps(queue: AccountSecurityProfile[]) {
    const targets = queue.filter((p) => sessionTotpSecrets[p.id]?.trim());
    if (targets.length === 0) {
      onNotify(
        lang === 'bn'
          ? 'কিউ করা অ্যাকাউন্টে কোনো 2FA Secret দেওয়া নেই (ইনপুট ফিল্ডে বা Bulk Import-এ দিন)।'
          : 'No 2FA Secret key entered in active session for queued rows.',
        'error'
      );
      return;
    }

    const updated: Record<string, string> = {};
    for (const acc of targets) {
      try {
        const { ok, data } = await safeJsonFetch<{ code?: string }>('/api/accounts/totp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ secret: sessionTotpSecrets[acc.id] }),
        });
        if (ok && data.code) updated[acc.id] = data.code;
      } catch {
        // Skip invalid secret
      }
    }
    setSessionTotpCodes((prev) => ({ ...prev, ...updated }));
    onNotify(
      lang === 'bn'
        ? `${Object.keys(updated).length}টি অ্যাকাউন্টের লাইভ TOTP কোড তৈরি হয়েছে।`
        : `Generated live TOTP codes for ${Object.keys(updated).length} account(s).`
    );
  }

  function launchGoogleLinksViaBridge(
    queue: AccountSecurityProfile[],
    linkKey: 'signInCheck' | 'passwordChange' | 'twoFactor' | 'appPasswords',
    label: string
  ) {
    if (queue.length === 0) return;
    const prepared: Array<{ id: string; email: string; url: string }> = [];
    for (const acc of queue) {
      const url = acc.links?.[linkKey];
      if (!url) continue;
      prepared.push({ id: acc.id, email: acc.email, url });
      void authFetch('/api/accounts/open-google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: acc.email, actionLabel: label, url }),
      });
    }
    setQueuedLaunchLinks({ label, items: prepared });
    onNotify(
      lang === 'bn'
        ? `${prepared.length}টি অ্যাকাউন্টের ${label} লিংক তৈরি হয়েছে — নিচের লঞ্চ স্ট্রিপ বা সারির বাটনে ক্লিক করে সরাসরি ওপেন করুন।`
        : `Prepared ${prepared.length} ${label} link(s) — click any account in the launch strip or table row to open directly.`
    );
    void onRefreshOverview();
  }

  async function handleStartSelectedTask() {
    const queue = getTargetQueue();
    if (queue.length === 0) {
      onNotify(lang === 'bn' ? 'প্রথমে অন্তত ১টি অ্যাকাউন্ট যোগ বা সিলেক্ট করুন।' : 'Add or select accounts first.', 'error');
      return;
    }

    switch (selectedTask) {
      case 'gmail_login_check':
        await handleBatchSmtpVerify(queue, undefined, 'gmail_login');
        break;
      case 'gmail_change_password':
        if (!autoGenerateNewPw && batchNewPassword.trim().length < 8) {
          onNotify(
            lang === 'bn'
              ? 'নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের দিন অথবা Auto-Generate চালু করুন।'
              : 'Enter a new password of at least 8 characters or enable Auto-Generate.',
            'error'
          );
          return;
        }
        await handleBatchSmtpVerify(
          queue,
          undefined,
          'change_password',
          autoGenerateNewPw ? undefined : batchNewPassword.trim(),
          autoGenerateNewPw
        );
        break;
      case 'verify_smtp':
        await handleBatchSmtpVerify(queue, undefined, 'smtp_only');
        break;
      case 'generate_totp':
        await handleGenerateAllRowTotps(queue);
        break;
      case 'open_signin':
        launchGoogleLinksViaBridge(queue, 'signInCheck', 'Google Sign-In');
        break;
      case 'open_password':
        launchGoogleLinksViaBridge(queue, 'passwordChange', 'Password Change');
        break;
      case 'open_2fa':
        launchGoogleLinksViaBridge(queue, 'twoFactor', '2-Step Verification');
        break;
      case 'open_app_pass':
        launchGoogleLinksViaBridge(queue, 'appPasswords', 'App Passwords');
        break;
      case 'mark_pw_rotated':
        setBusy(true);
        try {
          await Promise.all(
            queue.map((acc) =>
              safeJsonFetch(`/api/accounts/${acc.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ markPasswordUpdated: true }),
              })
            )
          );
          await loadAccounts();
          await onRefreshOverview();
          onNotify(
            lang === 'bn'
              ? `${queue.length}টি অ্যাকাউন্টের পাসওয়ার্ড আপডেট তারিখ সংরক্ষণ হয়েছে।`
              : `Logged password rotation timestamp for ${queue.length} account(s).`
          );
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Failed to log rotation', 'error');
        } finally {
          setBusy(false);
        }
        break;
    }
  }

  async function handleUpdateAccount(
    id: string,
    patch: {
      twoFactorStatus?: 'unknown' | 'enabled' | 'pending_setup';
      challengeFlag?: boolean;
      markPasswordUpdated?: boolean;
      appPasswordVerified?: boolean;
      recoveryEmail?: string;
      notes?: string;
    }
  ) {
    try {
      const { ok, data } = await safeJsonFetch<{ profile: AccountSecurityProfile }>(
        `/api/accounts/${id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }
      );
      if (!ok) throw new Error(data.error || 'Update failed');
      setProfiles((prev) => prev.map((p) => (p.id === id ? data.profile : p)));
      if (activeProfile?.id === id) setActiveProfile(data.profile);
      await onRefreshOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  async function handleBulkDelete(deleteAll: boolean) {
    setBusy(true);
    try {
      const removedIds = deleteAll ? profiles.map((p) => p.id) : Array.from(selectedIds);
      const { ok, data } = await safeJsonFetch<{
        removedCount: number;
        profiles: AccountSecurityProfile[];
      }>('/api/accounts/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          deleteAll ? { all: true } : { all: false, ids: Array.from(selectedIds) }
        ),
      });
      if (!ok) throw new Error(data.error || 'Delete failed');
      setProfiles(data.profiles || []);
      setSelectedIds(new Set());
      setConfirmClearAll(false);

      setSessionSecrets((prev) => {
        if (deleteAll) {
          return { passwords: {}, appPasswords: {}, totpSecrets: {} };
        }
        const rm = new Set(removedIds);
        const filterMap = (m: Record<string, string>) =>
          Object.fromEntries(Object.entries(m).filter(([k]) => !rm.has(k)));
        return {
          passwords: filterMap(prev.passwords),
          appPasswords: filterMap(prev.appPasswords),
          totpSecrets: filterMap(prev.totpSecrets),
        };
      });

      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `${data.removedCount}টি অ্যাকাউন্ট তালিকা থেকে সরানো হয়েছে।`
          : `Removed ${data.removedCount} account(s) from roster.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkExportDownload() {
    setBusy(true);
    try {
      const res = await authFetch('/api/accounts/bulk-export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: exportFormat,
          verifiedOnly: exportVerifiedOnly,
          maskTotp: exportMaskTotp,
          sessionTotpSecrets,
        }),
      });
      if (!res.ok) throw new Error('Export failed');
      const disp = res.headers.get('Content-Disposition') || '';
      const match = disp.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `elis_accounts_report.${exportFormat}`;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setShowBulkExportModal(false);
      onNotify(
        lang === 'bn'
          ? `${filename} রিপোর্ট ডাউনলোড হয়েছে।`
          : `Exported ${filename}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  function handleResumeFromCheckpoint() {
    if (!batchResumeCheckpoint) return;
    const remSet = new Set(batchResumeCheckpoint.remainingIds);
    const resumeQueue = profiles.filter((p) => remSet.has(p.id));
    if (resumeQueue.length === 0) {
      setBatchResumeCheckpoint(null);
      localStorage.removeItem('elis_acc_batch_resume');
      return;
    }
    void handleBatchSmtpVerify(resumeQueue, undefined, batchResumeCheckpoint.mode);
  }

  useEffect(() => {
    if (!pendingAutoDetectEmail || runningBatch) return;
    const onFocus = () => {
      const target = profiles.find(
        (p) => p.email.toLowerCase() === pendingAutoDetectEmail.toLowerCase()
      );
      setPendingAutoDetectEmail(null);
      if (target) {
        onNotify(
          lang === 'bn'
            ? `ফিরে আসার পর ${target.email} অটো-চেক হচ্ছে...`
            : `Auto-detecting updated 2FA/Password status for ${target.email}...`
        );
        void handleBatchSmtpVerify([target], undefined, 'gmail_login');
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  });

  function logAndLaunchGoogle(email: string, actionLabel: string, url: string) {
    setPendingAutoDetectEmail(email);
    void authFetch('/api/accounts/open-google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, actionLabel, url }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.bridgeLaunched) {
          onNotify(
            lang === 'bn'
              ? `Windows Bridge দিয়ে ${email}-এর ${actionLabel} খোলা হয়েছে (ফিরে এলে অটো-ডিটেক্ট হবে)।`
              : `Launched ${actionLabel} for ${email} via Windows Bridge (auto-detect armed on return).`
          );
        }
        void onRefreshOverview();
      })
      .catch(() => {});
  }

  async function handleGeneratePassword() {
    try {
      const { ok, data } = await safeJsonFetch<{
        password: string;
        length: number;
        entropyBits: number;
      }>('/api/accounts/generate-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ length: pwLength, includeSymbols: pwSymbols }),
      });
      if (!ok) throw new Error(data.error || 'Generation failed');
      setGeneratedPw(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Generation failed', 'error');
    }
  }

  async function handleVerifyAppPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!verifyEmail.trim() || !verifyAppPw.trim()) return;
    setVerifyingAuth(true);
    setVerifyResult(null);
    try {
      const { ok: reqOk, data } = await safeJsonFetch<{
        authenticated?: boolean;
        message: string;
        latencyMs: number;
      }>('/api/smtp/auth-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: 'smtp.gmail.com',
          port: verifyPort,
          email: verifyEmail.trim(),
          appPassword: verifyAppPw,
        }),
      });
      if (!reqOk) throw new Error(data.error || 'SMTP verification failed');
      const ok = Boolean(data.authenticated);
      setVerifyResult({
        authenticated: ok,
        message: data.message,
        latencyMs: data.latencyMs,
      });

      const matched = profiles.find(
        (p) => p.email.toLowerCase() === verifyEmail.trim().toLowerCase()
      );
      if (matched) {
        await handleUpdateAccount(matched.id, { appPasswordVerified: ok });
      } else {
        await onRefreshOverview();
      }
      onNotify(
        ok
          ? lang === 'bn'
            ? `${verifyEmail}-এর App Password যাচাই সফল হয়েছে!`
            : `App Password verified for ${verifyEmail}.`
          : data.message,
        ok ? 'info' : 'error'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Verification failed', 'error');
    } finally {
      setVerifyingAuth(false);
    }
  }

  function copyToClipboard(text: string, label: string) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(text).catch(() => {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      });
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    onNotify(lang === 'bn' ? `${label} কপি করা হয়েছে।` : `${label} copied.`);
  }

  function handleCopyRosterExcel(statusOnly = false) {
    const source =
      selectedIds.size > 0
        ? filteredProfiles.filter((p) => selectedIds.has(p.id))
        : filteredProfiles;
    if (source.length === 0) {
      onNotify(lang === 'bn' ? 'কপি করার মতো কোনো সারি নেই।' : 'No rows to copy.', 'error');
      return;
    }
    if (statusOnly) {
      const text = source.map((p) => getExcelStatusLabel(p)).join('\n');
      copyToClipboard(text, `${source.length} Status`);
      return;
    }
    const header = 'Email\tPassword\tRecovery Mail\t2FA Secret\tStatus\tNotes';
    const lines = source.map((p) => {
      const pw = (sessionPasswords[p.id] || '').replace(/[\t\r\n]+/g, ' ');
      const rec = (p.recoveryEmail || '').replace(/[\t\r\n]+/g, ' ');
      const totp = (sessionTotpSecrets[p.id] || '').replace(/[\t\r\n]+/g, ' ');
      const st = getExcelStatusLabel(p).replace(/[\t\r\n]+/g, ' ');
      const notesVal = (p.notes || p.lastDetail || '').replace(/[\t\r\n]+/g, ' ');
      return `${p.email}\t${pw}\t${rec}\t${totp}\t${st}\t${notesVal}`;
    });
    copyToClipboard([header, ...lines].join('\n'), `${source.length} Excel Rows`);
  }

  function handleCopyBreakdownSummary() {
    if (profiles.length === 0) {
      onNotify(lang === 'bn' ? 'রিপোর্ট তৈরি করার মতো কোনো অ্যাকাউন্ট নেই।' : 'No accounts to summarize.', 'error');
      return;
    }
    const summaryLines = [
      'MHITSOLUTION · GMAIL LIVE EXCEL REPORT',
      `Total: ${stats.total} | Good: ${stats.loginVerified + stats.verified} | Bad/Failed: ${stats.failed} | Challenge: ${stats.challenged} | Untested: ${stats.untested}`,
      '----------------------------------------',
      ...statusBreakdown.map(([label, count]) => `${label}: ${count}`),
    ];
    copyToClipboard(summaryLines.join('\n'), 'Excel Report Summary');
  }

  function handleCopyLiveMonitorExcel(statusOnly = false) {
    if (!liveMonitor || liveMonitor.logs.length === 0) {
      onNotify(lang === 'bn' ? 'লাইভ রিপোর্ট এখনও খালি।' : 'Live report is empty.', 'error');
      return;
    }
    // Live logs are newest-first; reverse to match upload/table order
    const ordered = [...liveMonitor.logs].reverse();
    if (statusOnly) {
      const text = ordered.map((l) => l.stageLabel || l.status).join('\n');
      copyToClipboard(text, `${ordered.length} Live Status`);
      return;
    }
    const lines = ordered.map((l) => `${l.email}\t${l.stageLabel || l.status}`);
    copyToClipboard(['Email\tStatus', ...lines].join('\n'), `${ordered.length} Live Report`);
  }

  async function handleCreateCustomSheet(e: React.FormEvent) {
    e.preventDefault();
    if (!sheetTitleInput.trim() || sheetPasswordInput.length < 3) {
      onNotify(
        lang === 'bn'
          ? 'শীটের নাম এবং কমপক্ষে ৩ অক্ষরের পাসওয়ার্ড দিন।'
          : 'Provide a sheet title and at least a 3-character password.',
        'error'
      );
      return;
    }
    setBusy(true);
    try {
      let sourceRows: AccountSecurityProfile[] = [];
      if (sheetSourceMode === 'selected') {
        sourceRows = filteredProfiles.filter((p) => selectedIds.has(p.id));
      } else if (sheetSourceMode === 'filtered') {
        sourceRows = filteredProfiles;
      }
      const rowsPayload = sourceRows.map((p) => ({
        email: p.email,
        password: sessionPasswords[p.id] || '',
        recoveryEmail: p.recoveryEmail || '',
        totpSecret: sessionTotpSecrets[p.id] || '',
        appPassword: sessionAppPasswords[p.id] || '',
        status: p.shortStatus || '',
        notes: p.lastDetail || '',
      }));

      const { ok, data } = await safeJsonFetch<{ sheet: CustomSheetSummary }>('/api/sheets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: sheetTitleInput.trim(),
          password: sheetPasswordInput,
          allowEdit: sheetAllowEdit,
          allowCheck: sheetAllowCheck,
          ...(isMaster && sheetFolderInput ? { folderId: sheetFolderInput } : {}),
          ...(isMaster && sheetWorkerInput.trim()
            ? { assignedWorker: sheetWorkerInput.trim() }
            : {}),
          ...(isMaster && sheetThemeInput ? { themeId: sheetThemeInput } : {}),
          ...(isMaster && sheetBannerInput ? { bannerImage: sheetBannerInput } : {}),
          rows: rowsPayload,
        }),
      });
      if (!ok) throw new Error(data.error || 'Failed to create sheet');

      const linkUrl = `${window.location.origin}/?sheet=${data.sheet.id}`;
      setCustomSheets((prev) => [data.sheet, ...prev]);
      setCreatedSheetLinkInfo({
        id: data.sheet.id,
        title: data.sheet.title,
        url: linkUrl,
        password: sheetPasswordInput,
      });
      setSheetTitleInput('');
      setSheetPasswordInput('');
      setSheetFolderInput('');
      setSheetWorkerInput('');
      setSheetThemeInput('');
      setSheetBannerInput('');
      onNotify(
        lang === 'bn'
          ? `কাস্টম ওয়ার্কার শীট "${data.sheet.title}" তৈরি হয়েছে (${data.sheet.rowCount} সারি)।`
          : `Created custom worker sheet "${data.sheet.title}" (${data.sheet.rowCount} rows).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sheet creation failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSheetBranding(e: React.FormEvent) {
    e.preventDefault();
    if (!editingSheetBrand || !isMaster) return;
    setBusy(true);
    try {
      const { ok, data } = await safeJsonFetch<{ summary: CustomSheetSummary }>(
        `/api/sheets/${editingSheetBrand.id}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            themeId: editSheetTheme || null,
            bannerImage: editSheetBanner.trim() || null,
          }),
        }
      );
      if (!ok) throw new Error(data.error || 'Failed to update sheet branding');
      if (data.summary) {
        setCustomSheets((prev) =>
          prev.map((s) => (s.id === data.summary.id ? data.summary : s))
        );
      }
      setEditingSheetBrand(null);
      onNotify(
        lang === 'bn'
          ? `"${editingSheetBrand.title}" শীটের থিম ও ছবি সেভ হয়েছে।`
          : `Updated theme & custom photo for "${editingSheetBrand.title}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update sheet theme', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteCustomSheet(id: string, title: string) {
    setBusy(true);
    try {
      const { ok, data } = await safeJsonFetch<{ deleted?: boolean }>(`/api/sheets/${id}`, {
        method: 'DELETE',
      });
      if (!ok) throw new Error(data.error || 'Delete failed');
      setCustomSheets((prev) => prev.filter((s) => s.id !== id));
      onNotify(
        lang === 'bn' ? `"${title}" শীট লিংক মুছে ফেলা হয়েছে।` : `Deleted sheet "${title}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Security Notice + Quick Metrics */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <KeyRound className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                  MHITSOLUTION · abdulla al noman
                </div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {lang === 'bn'
                    ? 'লগইন, 2FA ও পাসওয়ার্ড — Gmail অ্যাকাউন্টস কন্ট্রোল'
                    : 'Login, 2FA & Password — Gmail Accounts Management'}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => directCsvInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'CSV আপলোড' : 'Upload CSV'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowUsageGuide((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'ব্যবহারের গাইডলাইন' : 'Usage Guide'}</span>
                {showUsageGuide ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadProtectedFile(
                    '/api/accounts/export-python-bot',
                    'high_level_gmail_smtp_bot_secure.zip'
                  ).catch((err) =>
                    onNotify(err instanceof Error ? err.message : 'Download failed', 'error')
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                <FileCode2 className="w-3.5 h-3.5 text-amber-500" />
                <span>
                  {lang === 'bn' ? 'Python SMTP বট (.zip)' : 'Python SMTP Bot (.zip)'}
                </span>
              </button>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {lang === 'bn'
              ? 'যেকোনো CSV ফাইল আপলোড করলেই আসল Google Sign-In অটো-চেকার স্বয়ংক্রিয়ভাবে Gmail লগইন করে অ্যাকাউন্ট Good না Bad, পাসওয়ার্ড ঠিক বা বদলানো আছে কিনা এবং 2FA কোড কাজ করে কিনা সরাসরি ড্যাশবোর্ডে লাইভ দেখাবে।'
              : 'Upload any CSV or run Gmail Login Auto-Check to sign in to Google live and verify Account Health (Good/Bad), Password status or prior change, live 2FA code acceptance, and optional auto-password rotation.'}
          </p>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer w-fit">
            <input
              type="checkbox"
              checked={autoCheckOnUpload}
              onChange={(e) => setAutoCheckOnUpload(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700"
            />
            <span>
              {lang === 'bn'
                ? 'CSV আপলোডের সাথে সাথেই লাইভ অটো-চেক চালু হবে'
                : 'Auto-start Live Checker immediately after CSV upload'}
            </span>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'মোট / Good (Login OK)' : 'Total / Good (Login OK)'}
            </div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats.total}
              <span className="text-sm text-emerald-600 dark:text-emerald-400 font-normal">
                {' '}
                / {stats.loginVerified}
              </span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
              2FA: {stats.twoFa} · PW: {Object.values(sessionPasswords).filter(Boolean).length}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'SMTP Verified / Bad' : 'SMTP Verified / Bad'}
            </div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-sky-600 dark:text-sky-400">
              {stats.verified}
              <span className="text-sm text-red-600 dark:text-red-400 font-normal">
                {' '}
                / {stats.failed}
              </span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
              Challenge: {stats.challenged} · {selectedIds.size} {lang === 'bn' ? 'নির্বাচিত' : 'selected'}
            </div>
          </div>
        </div>
      </section>

      {/* Collapsible A-to-Z Usage Guide */}
      {showUsageGuide && (
        <section className="rounded-xl border border-amber-500/30 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <BookOpen className="w-4 h-4 text-amber-500 shrink-0" />
              <span>
                {lang === 'bn'
                  ? 'mIT ব্যবহারের সহজ A-to-Z গাইডলাইন (Real Account ও CSV)'
                  : 'mIT Complete A-to-Z Usage Guideline (Real Accounts & CSV)'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSampleCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-amber-500" />
                <span>{lang === 'bn' ? 'Sample CSV নামান' : 'Download Sample CSV'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowUsageGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Close Usage Guide"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? '১. যেকোনো CSV লোড করুন' : '1. Upload Any CSV Format'}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                {lang === 'bn'
                  ? 'টেবিলের "Upload CSV" বাটনে ক্লিক করে ফাইল দিন। কমা (,), ট্যাব, পাইপ (|) বা সেমিকোলন (;) এবং "2FA Secret", "App Password", "Recovery Mail" কিংবা হেডার ছাড়া ফাইলও অটো-ডিটেক্ট হবে।'
                  : 'Click "Upload CSV" in the toolbar. Handles comma, tab, pipe, semicolon, UTF-8 BOM, spaced headers ("2FA Secret", "App Password"), or even headerless rows automatically.'}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? '২. Real Login ও 2FA কোড' : '2. Real Login & Live 2FA Code'}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                {lang === 'bn'
                  ? 'CSV আপলোড করলেই প্রতিটি সারিতে রিয়েল-টাইম ৬-সংখ্যার 2FA TOTP কোড ও সেকেন্ড কাউন্টডাউন চালু হবে। এক ক্লিকে কোড কপি করে সারির "Login" বাটনে ঢুকে আসল Google অ্যাকাউন্টে সাইন-ইন করুন।'
                  : 'Live 6-digit RFC 6238 TOTP codes appear automatically in every row right after CSV upload. Click a code to copy, then click "Login" to open Google AccountChooser for that exact Gmail.'}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? '৩. Password পরিবর্তন ও 2FA সেটিংস' : '3. Password Change & 2FA Settings'}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                {lang === 'bn'
                  ? 'নিচের Password Generator দিয়ে শক্তিশালী পাসওয়ার্ড কপি করুন, সারির "PW" বা "2FA" বাটনে ক্লিক করে Google-এ সরাসরি বদলান (নিরাপত্তার কারণে Google অটো-বদল ব্লক করে), এরপর "Log PW Updated" সেভ করুন।'
                  : 'Generate a strong password below, copy it, click row "PW" or "2FA" to update directly inside your authenticated Google session, then log the password update date.'}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? '৪. ব্যাচ SMTP যাচাই ও এক্সপোর্ট' : '4. Batch SMTP Verify & Export'}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                {lang === 'bn'
                  ? 'বাম দিকের "Check Mail Status" বাটনে ক্লিক করলে ১৬-সংখ্যার App Password দিয়ে আসল smtp.gmail.com-এ ব্যাচ চেক চলবে এবং শেষে "Bulk Export" থেকে ক্লিন রিপোর্ট নামাতে পারবেন।'
                  : 'Click "Check Mail Status" to verify 16-char App Passwords live against smtp.gmail.com (up to 500 accounts), isolate challenge flags, and export verified CSV/JSON reports.'}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Main Mail Management Elite Console Layout */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Control Rail (Mail Management Actions, Task Selector & Thread/Batch Settings) */}
        <aside className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
              MHITSOLUTION
            </h2>
            <p className="text-xs font-medium text-amber-600 dark:text-amber-400 mt-0.5">
              abdulla al noman
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {lang === 'bn'
                ? 'অ্যাকশন ও ব্যাচ কন্ট্রোল প্যানেল'
                : 'Batch Actions & Pipeline Controls'}
            </p>
          </div>

          {/* Primary Action Buttons */}
          <div className="space-y-2.5">
            {runningBatch ? (
              <button
                type="button"
                onClick={handleStopBatchVerify}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-500 transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'bn' ? 'লাইভ চেক থামান' : 'Stop Live Checker'}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={profiles.length === 0}
                  onClick={() => void handleBatchSmtpVerify(undefined, undefined, 'gmail_login')}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <MailCheck className="w-4 h-4 shrink-0" />
                  <span>
                    {lang === 'bn' ? 'Gmail Login Auto-Check' : 'Gmail Login Auto-Check'}
                  </span>
                </button>
                {batchResumeCheckpoint && batchResumeCheckpoint.remainingIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleResumeFromCheckpoint}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {lang === 'bn'
                        ? `থামা জায়গা থেকে শুরু (${batchResumeCheckpoint.remainingIds.length} বাকি)`
                        : `Resume Check (${batchResumeCheckpoint.remainingIds.length} left)`}
                    </span>
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setShowAddDrawer((v) => !v)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{lang === 'bn' ? '+ অ্যাকাউন্ট যোগ' : 'Add Accounts'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const queue = getTargetQueue();
                if (queue.length === 0) return;
                setGuidedLoginState({
                  queueIds: queue.map((q) => q.id),
                  currentIndex: 0,
                });
                launchGoogleLinksViaBridge(queue, 'signInCheck', 'Guided Auto-Login');
              }}
              disabled={profiles.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-800 text-white hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap"
            >
              <UserCheck className="w-4 h-4 shrink-0" />
              <span>{lang === 'bn' ? 'Guided Auto-Login' : 'Guided Auto-Login'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                void handleGenerateAllRowTotps(getTargetQueue())
              }
              disabled={profiles.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:border-amber-500/50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <KeyRound className="w-4 h-4 shrink-0 text-amber-500" />
              <span>{lang === 'bn' ? 'সেশন 2FA কোড তৈরি' : 'Generate Batch 2FA'}</span>
            </button>
          </div>

          <hr className="border-slate-200 dark:border-slate-800" />

          {/* Select Task & Start Task */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'bn' ? 'Select Task:' : 'Select Task:'}
            </label>
            <select
              value={selectedTask}
              onChange={(e) => setSelectedTask(e.target.value as RunnerTask)}
              className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            >
              <option value="gmail_login_check">
                {lang === 'bn'
                  ? 'Gmail Login + 2FA + PW Check (Auto)'
                  : 'Gmail Login + 2FA + PW Check (Auto)'}
              </option>
              <option value="gmail_change_password">
                {lang === 'bn'
                  ? 'Auto-Login & Change Gmail Password'
                  : 'Auto-Login & Change Gmail Password'}
              </option>
              <option value="verify_smtp">
                {lang === 'bn' ? 'Verify SMTP & App Passwords' : 'Verify SMTP & App Passwords'}
              </option>
              <option value="generate_totp">
                {lang === 'bn' ? 'Generate 6-Digit TOTP Codes' : 'Generate 6-Digit TOTP Codes'}
              </option>
              <option value="open_password">
                {lang === 'bn'
                  ? 'Change Password (Official Google Link)'
                  : 'Change Password (Google AccountChooser)'}
              </option>
              <option value="open_2fa">
                {lang === 'bn'
                  ? 'Manage 2-Step Verification (Google)'
                  : 'Manage 2-Step Verification (Google)'}
              </option>
              <option value="open_app_pass">
                {lang === 'bn' ? 'Create / View App Passwords' : 'Create / View App Passwords'}
              </option>
              <option value="open_signin">
                {lang === 'bn' ? 'Open Manual Sign-In Check' : 'Open Manual Sign-In Check'}
              </option>
              <option value="mark_pw_rotated">
                {lang === 'bn' ? 'Log Password Rotated Today' : 'Log Password Rotated Today'}
              </option>
            </select>

            {selectedTask === 'gmail_change_password' && (
              <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 space-y-2">
                <label className="flex items-center gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoGenerateNewPw}
                    onChange={(e) => setAutoGenerateNewPw(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700"
                  />
                  <span>
                    {lang === 'bn'
                      ? 'প্রতিটি মেইলে অটো ১৬-অক্ষরের নতুন পাসওয়ার্ড'
                      : 'Auto-generate unique 16-char strong PW'}
                  </span>
                </label>
                {!autoGenerateNewPw && (
                  <input
                    type="text"
                    value={batchNewPassword}
                    onChange={(e) => setBatchNewPassword(e.target.value)}
                    placeholder={
                      lang === 'bn'
                        ? 'নতুন পাসওয়ার্ড লিখুন (কমপক্ষে ৮ অক্ষর)...'
                        : 'New password to set (min 8 chars)...'
                    }
                    className="w-full px-2.5 py-1.5 rounded text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  />
                )}
              </div>
            )}

            <button
              type="button"
              disabled={runningBatch || busy || profiles.length === 0}
              onClick={() => void handleStartSelectedTask()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 shrink-0" />
              <span>{lang === 'bn' ? 'Start Task' : 'Start Task'}</span>
            </button>
          </div>

          <hr className="border-slate-200 dark:border-slate-800" />

          {/* Thread / Pipeline Settings */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'bn' ? 'পাইপলাইন / থ্রেড সেটিংস' : 'Pipeline / Batch Settings'}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Quantity
                  </label>
                  <button
                    type="button"
                    onClick={() => setBatchQuantity(Math.max(100, filteredProfiles.length || 2000))}
                    className="text-[10px] font-mono font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    All
                  </button>
                </div>
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={batchQuantity}
                  onChange={(e) =>
                    setBatchQuantity(Math.min(2000, Math.max(1, Number(e.target.value) || 1)))
                  }
                  className="w-full px-2.5 py-1.5 rounded-md text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Delay (s)
                </label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={delaySeconds}
                  onChange={(e) => setDelaySeconds(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-2.5 py-1.5 rounded-md text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Retries
                </label>
                <input
                  type="number"
                  min={1}
                  max={3}
                  value={maxRetries}
                  onChange={(e) =>
                    setMaxRetries(Math.min(3, Math.max(1, Number(e.target.value) || 1)))
                  }
                  className="w-full px-2.5 py-1.5 rounded-md text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>
        </aside>

        {/* Right Main Roster Table & Toolbar */}
        <div className="xl:col-span-9 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {/* Top Bulk Toolbar (Matching Screenshot Controls) */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                MHITSOLUTION · abdulla al noman — Gmail Accounts
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                ref={directCsvInputRef}
                type="file"
                accept=".csv,.txt,.tsv"
                onChange={(e) => void handleDirectCsvUpload(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => directCsvInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'Upload CSV' : 'Upload CSV'}</span>
              </button>
              <button
                type="button"
                onClick={toggleHeaderSelectAll}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20 hover:bg-sky-500/20 transition-colors whitespace-nowrap shrink-0"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>
                  {allFilteredSelected
                    ? `Deselect All (${filteredProfiles.length})`
                    : `Select All (${filteredProfiles.length})`}
                </span>
              </button>
              <button
                type="button"
                disabled={filteredProfiles.length === 0}
                onClick={() => handleCopyRosterExcel(false)}
                title={
                  lang === 'bn'
                    ? 'ইমেইল, পাসওয়ার্ড, 2FA ও Status কপি করুন (Excel-এ পেস্ট করুন)'
                    : 'Copy rows for Excel/Sheets paste'
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 hover:bg-emerald-500/20 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'Copy Excel' : 'Copy Excel'}</span>
              </button>
              <button
                type="button"
                disabled={filteredProfiles.length === 0}
                onClick={() => handleCopyRosterExcel(true)}
                title={
                  lang === 'bn'
                    ? 'শুধু Status কলাম কপি করুন'
                    : 'Copy Status column only for Excel paste'
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'Copy Status' : 'Copy Status'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatedSheetLinkInfo(null);
                  setSheetSourceMode(selectedIds.size > 0 ? 'selected' : filteredProfiles.length > 0 ? 'filtered' : 'blank');
                  setShowCreateSheetModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'Worker Sheet Link' : 'Worker Sheet Link'}</span>
              </button>
              <button
                type="button"
                disabled={profiles.length === 0 || busy}
                onClick={() => {
                  if (selectedIds.size > 0) {
                    void handleBulkDelete(false);
                  } else {
                    setConfirmClearAll(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/25 hover:bg-red-500/20 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{selectedIds.size > 0 ? `Delete (${selectedIds.size})` : 'Delete All'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowBulkImportModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Bulk Paste</span>
              </button>
              <button
                type="button"
                disabled={profiles.length === 0}
                onClick={() => setShowBulkExportModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Bulk Export</span>
              </button>
            </div>
          </div>

          {/* Clickable Launch Queue Strip (When Start Task / Manual Login prepares Google links) */}
          {queuedLaunchLinks && queuedLaunchLinks.items.length > 0 && (
            <div className="px-4 py-3 border-b border-amber-500/25 bg-amber-500/5 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {queuedLaunchLinks.label} ({queuedLaunchLinks.items.length}):
                </span>
                <button
                  type="button"
                  onClick={() => setQueuedLaunchLinks(null)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {queuedLaunchLinks.items.map((item) => (
                  <a
                    key={item.id}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-amber-500 transition-colors"
                  >
                    <span>{item.email}</span>
                    <ExternalLink className="w-3 h-3 text-amber-500" />
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* Inline Confirm Clear All Banner */}
          {confirmClearAll && (
            <div className="px-4 py-3 border-b border-red-500/30 bg-red-500/10 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-red-700 dark:text-red-300">
                {lang === 'bn'
                  ? `সব ${profiles.length}টি অ্যাকাউন্ট তালিকা থেকে মুছে ফেলবেন?`
                  : `Remove all ${profiles.length} tracked accounts from mIT roster?`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleBulkDelete(true)}
                  disabled={busy}
                  className="px-3 py-1.5 rounded-md text-xs font-semibold bg-red-600 text-white hover:bg-red-500 whitespace-nowrap"
                >
                  {lang === 'bn' ? 'হ্যাঁ, মুছুন' : 'Confirm Delete All'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-3 py-1.5 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 whitespace-nowrap"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
              </div>
            </div>
          )}

          {/* Quick Add Single Account Drawer */}
          {showAddDrawer && (
            <form
              onSubmit={handleAddAccount}
              className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {lang === 'bn'
                    ? 'নতুন অ্যাকাউন্ট যোগ করুন (সেশন App Password / 2FA কী ঐচ্ছিক)'
                    : 'Add Account (Session App Password / 2FA Secret Optional & In-Memory Only)'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowAddDrawer(false)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="Email (e.g. user@gmail.com)"
                  className="px-3 py-2 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  value={newSessionPassword}
                  onChange={(e) => setNewSessionPassword(e.target.value)}
                  placeholder="Password (session only, optional)"
                  className="px-3 py-2 rounded-lg text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="email"
                  value={newRecovery}
                  onChange={(e) => setNewRecovery(e.target.value)}
                  placeholder="Recovery Mail (optional)"
                  className="px-3 py-2 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  value={newSessionTotp}
                  onChange={(e) => setNewSessionTotp(e.target.value)}
                  placeholder="2FA Base32 Secret (session only)"
                  className="px-3 py-2 rounded-lg text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  value={newSessionAppPw}
                  onChange={(e) => setNewSessionAppPw(e.target.value)}
                  placeholder="16-char App Password (session only)"
                  className="px-3 py-2 rounded-lg text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Label / Note (optional)"
                  className="px-3 py-2 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
                <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <select
                      value={newTwoFactor}
                      onChange={(e) =>
                        setNewTwoFactor(e.target.value as 'unknown' | 'enabled' | 'pending_setup')
                      }
                      className="px-2.5 py-2 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
                    >
                      <option value="unknown">2FA: Unknown</option>
                      <option value="enabled">2FA: Enabled</option>
                      <option value="pending_setup">2FA: Pending</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 shrink-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newChallengeFlag}
                        onChange={(e) => setNewChallengeFlag(e.target.checked)}
                      />
                      <span>Challenge Flag</span>
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500 whitespace-nowrap shrink-0"
                  >
                    {lang === 'bn' ? 'সেভ করুন' : 'Save Account'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Live Auto-Checker Streaming Execution Panel */}
          {liveMonitor && (
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {liveMonitor.active ? (
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
                  ) : (
                    <Activity className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {liveMonitor.active
                        ? lang === 'bn'
                          ? `লাইভ অটো-চেক চলছে: ${liveMonitor.currentEmail || '...'} (${liveMonitor.currentStage})`
                          : `Live Auto-Check: ${liveMonitor.currentEmail || '...'} — ${liveMonitor.currentStage}`
                        : liveMonitor.aborted
                        ? lang === 'bn'
                          ? `অটো-চেক থামানো হয়েছে (${liveMonitor.checkedCount}/${liveMonitor.total})`
                          : `Auto-Check Stopped (${liveMonitor.checkedCount}/${liveMonitor.total})`
                        : lang === 'bn'
                        ? `লাইভ অটো-চেক সম্পন্ন (${liveMonitor.checkedCount}/${liveMonitor.total})`
                        : `Live Auto-Check Complete (${liveMonitor.checkedCount}/${liveMonitor.total})`}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {liveMonitor.checkedCount}/{liveMonitor.total} ·{' '}
                    {(liveMonitor.elapsedMs / 1000).toFixed(1)}s
                  </span>
                  {liveMonitor.logs.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCopyLiveMonitorExcel(false)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-500 whitespace-nowrap"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{lang === 'bn' ? 'রিপোর্ট কপি' : 'Copy Report'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyLiveMonitorExcel(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-500 whitespace-nowrap"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{lang === 'bn' ? 'শুধু Status' : 'Copy Statuses'}</span>
                      </button>
                    </>
                  )}
                  {liveMonitor.active ? (
                    <button
                      type="button"
                      onClick={handleStopBatchVerify}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-red-600 text-white hover:bg-red-500 whitespace-nowrap"
                    >
                      <Square className="w-3 h-3" />
                      <span>{lang === 'bn' ? 'থামান' : 'Stop'}</span>
                    </button>
                  ) : (
                    <>
                      {batchResumeCheckpoint && batchResumeCheckpoint.remainingIds.length > 0 && (
                        <button
                          type="button"
                          onClick={handleResumeFromCheckpoint}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-500 whitespace-nowrap"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>
                            {lang === 'bn'
                              ? `Resume (${batchResumeCheckpoint.remainingIds.length})`
                              : `Resume (${batchResumeCheckpoint.remainingIds.length})`}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setLiveMonitor(null)}
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Close live monitor"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-200"
                  style={{
                    width: `${
                      liveMonitor.total > 0
                        ? Math.round((liveMonitor.checkedCount / liveMonitor.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                <div className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex justify-between">
                  <span className="font-sans text-slate-500 dark:text-slate-400">Good / Verified</span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    {liveMonitor.summary.verifiedCount}
                  </span>
                </div>
                <div className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex justify-between">
                  <span className="font-sans text-slate-500 dark:text-slate-400">Login Ready</span>
                  <span className="font-semibold text-sky-600 dark:text-sky-400">
                    {liveMonitor.summary.readyCount}
                  </span>
                </div>
                <div className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex justify-between">
                  <span className="font-sans text-slate-500 dark:text-slate-400">Challenge</span>
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {liveMonitor.summary.challengeCount}
                  </span>
                </div>
                <div className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex justify-between">
                  <span className="font-sans text-slate-500 dark:text-slate-400">Bad / Failed</span>
                  <span className="font-semibold text-red-600 dark:text-red-400">
                    {liveMonitor.summary.failedCount}
                  </span>
                </div>
              </div>

              {liveMonitor.logs.length > 0 && (
                <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                  {liveMonitor.logs.map((entry, i) => (
                    <div
                      key={`${entry.accountId}_${i}`}
                      className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                        <span className="font-mono text-slate-900 dark:text-slate-100 truncate">
                          {entry.email}
                        </span>
                        <span
                          title={entry.detail}
                          className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold uppercase whitespace-nowrap ${getExcelBadgeClass(
                            entry.stageLabel || entry.status
                          )}`}
                        >
                          {entry.stageLabel || entry.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 text-slate-500 dark:text-slate-400 min-w-0">
                        {entry.updatedPassword && (
                          <button
                            type="button"
                            onClick={() => copyToClipboard(entry.updatedPassword!, 'New Password')}
                            className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                          >
                            Copy New PW
                          </button>
                        )}
                        {entry.totpCode && (
                          <button
                            type="button"
                            onClick={() => copyToClipboard(entry.totpCode, 'TOTP Code')}
                            className="font-mono font-semibold text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap"
                          >
                            2FA: {entry.totpCode}
                          </button>
                        )}
                        <span className="truncate max-w-[260px]" title={entry.detail}>
                          {entry.detail}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Step-by-Step Guided Auto-Login Assistant */}
          {guidedLoginState && guidedLoginState.queueIds.length > 0 && (() => {
            const curId = guidedLoginState.queueIds[guidedLoginState.currentIndex];
            const curAcc = profiles.find((p) => p.id === curId);
            if (!curAcc) return null;
            const curPw = sessionPasswords[curAcc.id] || '';
            const curAppPw = sessionAppPasswords[curAcc.id] || '';
            const curTotp = liveRowTotps[curAcc.id] || null;
            const totalInQueue = guidedLoginState.queueIds.length;
            return (
              <div className="p-4 border-b border-sky-500/30 bg-sky-500/5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-sky-500 shrink-0" />
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {lang === 'bn' ? 'Guided Auto-Login স্টেপ অ্যাসিস্ট্যান্ট' : 'Guided Auto-Login Step Assistant'}{' '}
                      <span className="font-mono tabular-nums text-sky-600 dark:text-sky-400">
                        (#{guidedLoginState.currentIndex + 1}/{totalInQueue})
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={guidedLoginState.currentIndex === 0}
                      onClick={() =>
                        setGuidedLoginState((prev) =>
                          prev ? { ...prev, currentIndex: Math.max(0, prev.currentIndex - 1) } : null
                        )
                      }
                      className="p-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={guidedLoginState.currentIndex >= totalInQueue - 1}
                      onClick={() =>
                        setGuidedLoginState((prev) =>
                          prev
                            ? { ...prev, currentIndex: Math.min(totalInQueue - 1, prev.currentIndex + 1) }
                            : null
                        )
                      }
                      className="p-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setGuidedLoginState(null)}
                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">1. Account</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {curAcc.email}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(curAcc.email, 'Email')}
                      className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-amber-500/20 whitespace-nowrap"
                    >
                      Copy
                    </button>
                  </div>

                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">2. Session Password</div>
                      <div className="font-mono text-slate-900 dark:text-slate-100 truncate">
                        {curPw ? '••••••••••••' : 'Not loaded'}
                      </div>
                    </div>
                    {curPw && (
                      <button
                        type="button"
                        onClick={() => copyToClipboard(curPw, 'Session Password')}
                        className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-amber-500/20 whitespace-nowrap"
                      >
                        Copy PW
                      </button>
                    )}
                  </div>

                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">3. Live 2FA Code</div>
                      <div className="font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400">
                        {curTotp
                          ? `${curTotp.code.slice(0, 3)} ${curTotp.code.slice(3)} (${curTotp.secondsRemaining}s)`
                          : 'No 2FA Key'}
                      </div>
                    </div>
                    {curTotp && (
                      <button
                        type="button"
                        onClick={() => copyToClipboard(curTotp.code, 'TOTP Code')}
                        className="px-2 py-1 rounded bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400 whitespace-nowrap"
                      >
                        Copy 2FA
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {curAcc.links && (
                    <>
                      <a
                        href={curAcc.links.signInCheck}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          logAndLaunchGoogle(curAcc.email, 'Google Sign-In', curAcc.links!.signInCheck)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                      >
                        <span>Open Google Login</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <a
                        href={curAcc.links.passwordChange}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          logAndLaunchGoogle(curAcc.email, 'Password Change', curAcc.links!.passwordChange)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-amber-500 whitespace-nowrap"
                      >
                        <span>Change Password</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <a
                        href={curAcc.links.appPasswords}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          logAndLaunchGoogle(curAcc.email, 'App Passwords', curAcc.links!.appPasswords)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-amber-500 whitespace-nowrap"
                      >
                        <span>App Passwords</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
                  {curAppPw && (
                    <button
                      type="button"
                      disabled={runningBatch}
                      onClick={() => void handleBatchSmtpVerify([curAcc])}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-medium bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Verify SMTP</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void handleUpdateAccount(curAcc.id, { challengeFlag: !curAcc.challengeFlag })
                    }
                    className="px-3 py-1.5 rounded-lg font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-amber-500 whitespace-nowrap"
                  >
                    {curAcc.challengeFlag ? 'Clear Challenge' : 'Flag Challenge'}
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Search, Interactive Filter Tabs & Quick Workspace CSV Strip */}
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'ইমেইল, রিকভারি মেইল বা স্ট্যাটাস খুঁজুন...'
                      : 'Filter email, recovery mail, or detail...'
                  }
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadSampleCsv}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-amber-500/50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 text-amber-500" />
                  <span>{lang === 'bn' ? 'Sample CSV' : 'Sample CSV'}</span>
                </button>
                <select
                  value={selectedCsv}
                  onChange={(e) => setSelectedCsv(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200"
                >
                  {csvFiles.map((file) => (
                    <option key={file} value={file}>
                      {file}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleImportWorkspaceCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-amber-500/50 transition-colors whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-amber-500" />
                  <span>{lang === 'bn' ? 'ওয়ার্কস্পেস CSV লোড' : 'Load Workspace CSV'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/60 dark:bg-slate-900 w-fit">
              {(
                [
                  ['all', `All (${stats.total})`],
                  ['login_verified', `Good / Login OK (${stats.loginVerified})`],
                  ['smtp_verified', `SMTP Verified (${stats.verified})`],
                  ['ready_for_login', `Login Ready (${stats.ready})`],
                  ['challenge_required', `Challenge (${stats.challenged})`],
                  ['failed', `Bad / Failed (${stats.failed})`],
                  ['untested', `Untested (${stats.untested})`],
                ] as Array<[StatusFilter, string]>
              ).map(([key, labelText]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(key);
                    setExactStatusFilter('all');
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium font-mono tabular-nums transition-colors whitespace-nowrap ${
                    statusFilter === key && exactStatusFilter === 'all'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {labelText}
                </button>
              ))}
            </div>

            {statusBreakdown.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mr-1">
                    {lang === 'bn' ? 'এক্সেল রিপোর্ট সামারি:' : 'Excel Report:'}
                  </span>
                  {statusBreakdown.map(([label, count]) => {
                    const active = exactStatusFilter === label;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() =>
                          setExactStatusFilter((prev) => (prev === label ? 'all' : label))
                        }
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[11px] font-bold uppercase transition-all whitespace-nowrap ${getExcelBadgeClass(
                          label
                        )} ${active ? 'ring-2 ring-amber-500 ring-offset-1 dark:ring-offset-slate-950' : 'opacity-90 hover:opacity-100'}`}
                      >
                        <span>{label}</span>
                        <span className="font-extrabold">({count})</span>
                      </button>
                    );
                  })}
                  {exactStatusFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setExactStatusFilter('all')}
                      className="text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline px-1.5"
                    >
                      {lang === 'bn' ? 'ফিল্টার মুছুন' : 'Clear'}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleCopyBreakdownSummary}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-amber-500 whitespace-nowrap shrink-0"
                >
                  <Copy className="w-3 h-3 text-amber-500" />
                  <span>{lang === 'bn' ? 'সামারি রিপোর্ট কপি' : 'Copy Summary Report'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Main Accounts Excel Grid Table (Worker Sheet Layout) */}
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'অ্যাকাউন্ট লোড হচ্ছে...' : 'Loading accounts...'}
            </div>
          ) : filteredProfiles.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'এই ফিল্টারে কোনো অ্যাকাউন্ট নেই। "+ অ্যাকাউন্ট যোগ" অথবা "Upload CSV" ব্যবহার করুন।'
                  : 'No matching accounts in view. Click "Upload CSV", "Add Accounts", or reset filter.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="pl-3 pr-2 py-2.5 w-8 border-r border-slate-200 dark:border-slate-800">
                      <input
                        type="checkbox"
                        checked={allFilteredSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someFilteredSelected;
                        }}
                        onChange={toggleHeaderSelectAll}
                        aria-label="Select all accounts"
                        title={
                          allFilteredSelected
                            ? 'Deselect all'
                            : `Select all ${filteredProfiles.length} accounts`
                        }
                        className="rounded border-slate-300 dark:border-slate-700 cursor-pointer"
                      />
                    </th>
                    <th className="px-2 py-2.5 w-10 border-r border-slate-200 dark:border-slate-800">
                      #
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[210px] border-r border-slate-200 dark:border-slate-800">
                      Email
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[155px] border-r border-slate-200 dark:border-slate-800">
                      <div className="flex items-center justify-between gap-1">
                        <span>Password</span>
                        <button
                          type="button"
                          onClick={toggleRevealAllVisible}
                          title={allVisibleRevealed ? 'Hide all visible' : 'Reveal all visible'}
                          className="p-0.5 text-slate-400 hover:text-amber-500"
                        >
                          {allVisibleRevealed ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[165px] border-r border-slate-200 dark:border-slate-800">
                      Recovery Mail
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[210px] border-r border-slate-200 dark:border-slate-800">
                      2FA Secret / Live Code
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[140px] border-r border-slate-200 dark:border-slate-800">
                      App Password
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[190px] border-r border-slate-200 dark:border-slate-800">
                      Status
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[200px] border-r border-slate-200 dark:border-slate-800">
                      Notes / Report Detail
                    </th>
                    <th className="pl-2.5 pr-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {paginatedProfiles.map((acc, idx) => {
                    const globalIdx = (safePage - 1) * pageSize + idx;
                    const checked = selectedIds.has(acc.id);
                    const revealed = revealedRows.has(acc.id);
                    const liveTotp = liveRowTotps[acc.id];
                    const rowCode = liveTotp?.code || sessionTotpCodes[acc.id];
                    const rowRem = liveTotp?.secondsRemaining;
                    const sessionPwVal = sessionPasswords[acc.id] || '';
                    const sessionTotpVal = sessionTotpSecrets[acc.id] || '';
                    const sessionAppPwVal = sessionAppPasswords[acc.id] || '';
                    const excelLabel = getExcelStatusLabel(acc);
                    const notesDisplay = acc.notes ?? acc.lastDetail ?? '';
                    const isCheckingRow =
                      liveMonitor?.active && liveMonitor.currentAccountId === acc.id;

                    return (
                      <tr
                        key={acc.id}
                        className={`${
                          isCheckingRow
                            ? 'bg-amber-500/15'
                            : checked
                            ? 'bg-sky-500/5'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <td className="pl-3 pr-2 py-1.5 border-r border-slate-200 dark:border-slate-800">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRow(acc.id)}
                            aria-label={`Select ${acc.email}`}
                            className="rounded border-slate-300 dark:border-slate-700"
                          />
                        </td>

                        <td className="px-2 py-1.5 font-mono tabular-nums text-slate-500 dark:text-slate-400 border-r border-slate-200 dark:border-slate-800">
                          {globalIdx + 1}
                        </td>

                        <td
                          title={`${acc.label || 'Gmail'} · SMTP ${acc.smtpPort || 587}`}
                          className="p-1 border-r border-slate-200 dark:border-slate-800"
                        >
                          <div className="flex items-center justify-between gap-1 px-1">
                            <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                              {acc.email}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyToClipboard(acc.email, 'Email')}
                              title="Copy email"
                              className="p-0.5 text-slate-400 hover:text-amber-500 shrink-0"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        </td>

                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <input
                              type={revealed ? 'text' : 'password'}
                              value={sessionPwVal}
                              onChange={(e) =>
                                updateSingleSecret('passwords', acc.id, e.target.value)
                              }
                              placeholder="Session PW..."
                              className="w-full min-w-[95px] px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-amber-500"
                            />
                            <button
                              type="button"
                              onClick={() => toggleRevealRow(acc.id)}
                              title={revealed ? 'Hide' : 'Reveal'}
                              className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                            >
                              {revealed ? (
                                <EyeOff className="w-3 h-3" />
                              ) : (
                                <Eye className="w-3 h-3" />
                              )}
                            </button>
                            {sessionPwVal && (
                              <button
                                type="button"
                                onClick={() => copyToClipboard(sessionPwVal, 'Password')}
                                title="Copy session password"
                                className="p-0.5 text-slate-400 hover:text-amber-500 shrink-0"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <input
                            key={`${acc.id}-rec-${acc.recoveryEmail || ''}`}
                            type="text"
                            defaultValue={acc.recoveryEmail || ''}
                            placeholder="—"
                            onBlur={(e) => {
                              const nextVal = e.target.value.trim().toLowerCase();
                              if (nextVal !== (acc.recoveryEmail || '').toLowerCase()) {
                                void handleUpdateAccount(acc.id, { recoveryEmail: nextVal });
                              }
                            }}
                            className="w-full px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-xs text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </td>

                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <input
                              type={revealed ? 'text' : 'password'}
                              value={sessionTotpVal}
                              onChange={(e) =>
                                updateSingleSecret('totpSecrets', acc.id, e.target.value)
                              }
                              placeholder="2FA Key"
                              className="w-24 px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-[11px] text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-amber-500"
                            />
                            {rowCode && (
                              <button
                                type="button"
                                onClick={() => copyToClipboard(rowCode, '2FA Code')}
                                title="Click to copy live TOTP"
                                className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono tabular-nums font-bold text-[11px] text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 whitespace-nowrap shrink-0"
                              >
                                {rowCode.slice(0, 3)} {rowCode.slice(3)}
                                {rowRem !== undefined ? ` (${rowRem}s)` : ''}
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <input
                              type={revealed ? 'text' : 'password'}
                              value={sessionAppPwVal}
                              onChange={(e) =>
                                updateSingleSecret('appPasswords', acc.id, e.target.value)
                              }
                              placeholder="xxxx xxxx xxxx xxxx"
                              className="w-full min-w-[100px] px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-amber-500"
                            />
                            {sessionAppPwVal && (
                              <button
                                type="button"
                                onClick={() => copyToClipboard(sessionAppPwVal, 'App Password')}
                                title="Copy App Password"
                                className="p-0.5 text-slate-400 hover:text-amber-500 shrink-0"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          {isCheckingRow ? (
                            <span className="block w-full text-center px-2 py-1 rounded border font-mono text-[11px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 whitespace-nowrap">
                              CHECKING LIVE...
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => copyToClipboard(excelLabel, 'Status')}
                              title={acc.lastDetail ? `${excelLabel} — ${acc.lastDetail}` : excelLabel}
                              className={`block w-full text-left px-2 py-1 rounded border font-mono text-[11px] font-bold uppercase whitespace-nowrap truncate hover:opacity-85 ${getExcelBadgeClass(
                                excelLabel
                              )}`}
                            >
                              {excelLabel}
                            </button>
                          )}
                        </td>

                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <input
                            key={`${acc.id}-notes-${notesDisplay}`}
                            type="text"
                            defaultValue={notesDisplay}
                            title={notesDisplay}
                            placeholder="Notes..."
                            onBlur={(e) => {
                              const nextVal = e.target.value.trim();
                              if (nextVal !== notesDisplay.trim()) {
                                void handleUpdateAccount(acc.id, { notes: nextVal });
                              }
                            }}
                            className="w-full px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </td>

                        <td className="pl-2 pr-3 py-1.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              disabled={runningBatch}
                              onClick={() =>
                                void handleBatchSmtpVerify([acc], undefined, 'gmail_login')
                              }
                              title="Run Real Gmail Login + PW + 2FA Check"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 whitespace-nowrap"
                            >
                              <UserCheck className="w-3 h-3" />
                              <span>Check</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveProfile(acc)}
                              title="View Full Profile / Change Links"
                              className="p-1 rounded text-sky-600 dark:text-sky-400 hover:bg-sky-500/10"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {acc.links && (
                              <>
                                <a
                                  href={acc.links.signInCheck}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() =>
                                    logAndLaunchGoogle(
                                      acc.email,
                                      'Google Sign-In',
                                      acc.links!.signInCheck
                                    )
                                  }
                                  title="1-Click Open Google Login (auto-detects on return)"
                                  className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-amber-500/20"
                                >
                                  <span>Login</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                                <a
                                  href={acc.links.twoFactor}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() =>
                                    logAndLaunchGoogle(
                                      acc.email,
                                      '2-Step Verification',
                                      acc.links!.twoFactor
                                    )
                                  }
                                  title="1-Click Open 2FA Check (auto-detects on return)"
                                  className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded text-[11px] font-medium bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20"
                                >
                                  <span>2FA</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                                <a
                                  href={acc.links.passwordChange}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() =>
                                    logAndLaunchGoogle(
                                      acc.email,
                                      'Password Check',
                                      acc.links!.passwordChange
                                    )
                                  }
                                  title="1-Click Open Password Check (auto-detects on return)"
                                  className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded text-[11px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                                >
                                  <span>PW</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              </>
                            )}
                            {sessionAppPwVal.trim() && (
                              <button
                                type="button"
                                disabled={runningBatch}
                                onClick={() =>
                                  void handleBatchSmtpVerify([acc], undefined, 'smtp_only')
                                }
                                title="Verify Row SMTP App Password"
                                className="p-1 rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Pagination Bar (Prevents Browser Freeze on 500-2000+ Accounts) */}
              <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  {filteredProfiles.length === 0
                    ? '0 rows'
                    : `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(
                        safePage * pageSize,
                        filteredProfiles.length
                      )} of ${filteredProfiles.length} (${selectedIds.size} selected)`}
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value) as 50 | 100 | 200);
                      setCurrentPage(1);
                    }}
                    className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-slate-700 dark:text-slate-300"
                  >
                    <option value={50}>50 / page</option>
                    <option value={100}>100 / page</option>
                    <option value={200}>200 / page</option>
                  </select>
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 disabled:opacity-40"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Worker Custom Password-Locked Excel Sheets (1 Link = 1 Sheet) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link2 className="w-5 h-5 text-amber-500 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {lang === 'bn'
                  ? 'কাস্টম ওয়ার্কার এক্সেল শীট লিংক (১টি লিংকে ১টি শীট)'
                  : 'Worker Custom Excel Sheet Links (1 Link = 1 Password-Protected Sheet)'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'প্রতিটি ওয়ার্কার বা ব্যাচের জন্য আলাদা পাসওয়ার্ড-লকড এক্সেল ড্যাশবোর্ড লিংক তৈরি করুন।'
                  : 'Create dedicated password-locked Excel spreadsheets that workers open directly via link.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCreatedSheetLinkInfo(null);
                setSheetSourceMode(
                  selectedIds.size > 0
                    ? 'selected'
                    : filteredProfiles.length > 0
                    ? 'filtered'
                    : 'blank'
                );
                setShowCreateSheetModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? '+ নতুন শীট লিংক তৈরি' : '+ Create Worker Sheet'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSheetsSection((v) => !v)}
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
              aria-label="Toggle sheets list"
            >
              {showSheetsSection ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {showSheetsSection && (
          <div className="p-4">
            {customSheets.length === 0 ? (
              <div className="text-center py-6 text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'এখনো কোনো কাস্টম ওয়ার্কার শীট তৈরি হয়নি। "+ নতুন শীট লিংক তৈরি" বাটনে ক্লিক করে পাসওয়ার্ডসহ লিংক বানান।'
                  : 'No custom worker sheets yet. Click "+ Create Worker Sheet" to generate a password-locked link.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {customSheets.map((sheet) => {
                  const shareUrl = `${window.location.origin}/?sheet=${sheet.id}`;
                  return (
                    <div
                      key={sheet.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {sheet.title}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {sheet.rowCount} rows ·{' '}
                            <span className="text-emerald-600 dark:text-emerald-400">
                              Good: {sheet.goodCount}
                            </span>{' '}
                            ·{' '}
                            <span className="text-amber-600 dark:text-amber-400">
                              Issues: {sheet.issueCount}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {isMaster && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditingSheetBrand(sheet);
                                setEditSheetTheme(sheet.themeId || '');
                                setEditSheetBanner(sheet.bannerImage || '');
                              }}
                              title={lang === 'bn' ? 'শীটের থিম ও ছবি' : 'Sheet Theme & Photo'}
                              className="p-1.5 rounded text-slate-500 hover:text-amber-500 hover:bg-amber-500/10"
                            >
                              <Palette className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteCustomSheet(sheet.id, sheet.title)}
                            title="Delete Sheet"
                            className="p-1.5 rounded text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {shareUrl}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">
                          {sheet.enabled === false ? (
                            <span className="text-red-500 font-semibold">Paused · </span>
                          ) : null}
                          {sheet.allowEdit ? 'Edit OK' : 'Read-Only'} ·{' '}
                          {sheet.allowCheck ? 'Check OK' : 'No Check'}
                          {sheet.folderId && sheetFolders.find((f) => f.id === sheet.folderId)
                            ? ` · ${sheetFolders.find((f) => f.id === sheet.folderId)?.name}`
                            : ''}
                          {sheet.assignedWorker ? ` · ${sheet.assignedWorker}` : ''}
                          {sheet.themeId ? ` · Theme: ${sheet.themeId}` : ''}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => copyToClipboard(shareUrl, 'Sheet Link')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 whitespace-nowrap"
                          >
                            <Copy className="w-3 h-3" />
                            <span>{lang === 'bn' ? 'লিংক কপি' : 'Copy Link'}</span>
                          </button>
                          <a
                            href={shareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 whitespace-nowrap"
                          >
                            <span>{lang === 'bn' ? 'খুলুন' : 'Open'}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Cryptography & Quick Verification Workbench */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Upgraded Live 2FA Authenticator (RFC 6238 TOTP · JSON Project · Auto API) */}
        <LiveTotpAuthenticatorCard
          lang={lang}
          onNotify={onNotify}
          copyToClipboard={copyToClipboard}
        />

        {/* Cryptographic Password Generator & Direct App Password Test */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'bn'
                    ? 'শক্তিশালী পাসওয়ার্ড জেনারেটর'
                    : 'Cryptographic Password Generator'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {lang === 'bn'
                    ? 'পাসওয়ার্ড পরিবর্তনের সময় নিরাপদ এন্ট্রপি পাসওয়ার্ড তৈরি করে কপি করুন।'
                    : 'Generate high-entropy passwords before opening Google Password Change.'}
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={pwLength}
                onChange={(e) => setPwLength(Number(e.target.value))}
                className="px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200"
              >
                <option value={16}>16 chars</option>
                <option value={20}>20 chars</option>
                <option value={24}>24 chars</option>
                <option value={32}>32 chars</option>
              </select>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pwSymbols}
                  onChange={(e) => setPwSymbols(e.target.checked)}
                />
                <span>{lang === 'bn' ? 'সিম্বল (!@#)' : 'Symbols (!@#)'}</span>
              </label>

              <button
                type="button"
                onClick={() => void handleGeneratePassword()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 ml-auto"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'পাসওয়ার্ড তৈরি' : 'Generate Password'}</span>
              </button>
            </div>

            {generatedPw && (
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <span className="font-mono text-xs text-slate-900 dark:text-slate-100 break-all">
                  {showGeneratedPw ? generatedPw.password : '•'.repeat(generatedPw.length)}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {generatedPw.entropyBits}b
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowGeneratedPw((v) => !v)}
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {showGeneratedPw ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(generatedPw.password, 'Password')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{lang === 'bn' ? 'কপি' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <hr className="border-slate-200 dark:border-slate-800" />

          <form onSubmit={handleVerifyAppPassword} className="space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn'
                  ? 'কুইক একক Gmail App Password যাচাই'
                  : 'Quick Single App Password Test'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {lang === 'bn'
                  ? 'সরাসরি smtp.gmail.com-এ ১৬-সংখ্যার App Password টেস্ট করুন।'
                  : 'Verify a single 16-character Gmail App Password live against smtp.gmail.com.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="email"
                required
                value={verifyEmail}
                onChange={(e) => setVerifyEmail(e.target.value)}
                placeholder="account@gmail.com"
                className="px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-slate-100"
              />
              <input
                type="password"
                required
                value={verifyAppPw}
                onChange={(e) => setVerifyAppPw(e.target.value)}
                placeholder="16-char App Password"
                className="px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <select
                value={verifyPort}
                onChange={(e) => setVerifyPort(Number(e.target.value) as 587 | 465)}
                className="px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200"
              >
                <option value={587}>smtp.gmail.com:587 (STARTTLS)</option>
                <option value={465}>smtp.gmail.com:465 (TLS)</option>
              </select>

              <button
                type="submit"
                disabled={verifyingAuth}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  {verifyingAuth
                    ? lang === 'bn'
                      ? 'যাচাই চলছে...'
                      : 'Verifying...'
                    : lang === 'bn'
                    ? 'লাইভ যাচাই করুন'
                    : 'Verify App Password'}
                </span>
              </button>
            </div>

            {verifyResult && (
              <div
                className={`px-3 py-2 rounded-lg border text-xs ${
                  verifyResult.authenticated
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                }`}
              >
                <span className="font-semibold">
                  {verifyResult.authenticated ? 'AUTH OK' : 'AUTH FAILED'} ({verifyResult.latencyMs}ms):
                </span>{' '}
                {verifyResult.message}
              </div>
            )}
          </form>
        </div>
      </section>

      {/* Bulk Import Modal (CSV / TSV / Pipe / Semicolon) */}
      {showBulkImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn'
                  ? 'Bulk Import (CSV / Tab / Pipe / Semicolon)'
                  : 'Bulk Import (Auto-Delimiter CSV / TSV / Pipe / Semicolon)'}
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkImportModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn'
                ? 'কলাম ফরম্যাট উদাহরণ: email,recovery_email,2fa_secret,app_password,smtp_port,challenge_flag — ফাইল আপলোড বা নিচে পেস্ট করুন। নিরাপত্তার জন্য সিক্রেট ডিস্কে সেভ হবে না।'
                : 'Supports high_level_gmail_smtp_bot schema: email,recovery_email,2fa_secret,app_password,smtp_port,challenge_flag (or plain email list). Secrets stay in session memory only.'}
            </p>

            <div className="flex items-center gap-2">
              <input
                ref={fileUploadRef}
                type="file"
                accept=".csv,.txt,.tsv"
                onChange={handleLocalFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileUploadRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'CSV/TXT ফাইল বেছে নিন' : 'Choose CSV/TXT File'}</span>
              </button>
            </div>

            <textarea
              rows={7}
              value={bulkRawText}
              onChange={(e) => setBulkRawText(e.target.value)}
              placeholder={`email,recovery_email,totp_secret,app_password,smtp_port,challenge_flag\nalice@gmail.com,rec@gmail.com,JBSWY3DPEHPK3PXP,abcd efgh ijkl mnop,587,false`}
              className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBulkImportModal(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy || !bulkRawText.trim()}
                onClick={() => void handleBulkImportSubmit()}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {lang === 'bn' ? 'ইমপোর্ট করুন' : 'Import Accounts'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Export Modal (CSV / JSON + Verified-Only & TOTP Masking) */}
      {showBulkExportModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'Bulk Export রিপোর্ট' : 'Bulk Export Report'}
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkExportModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'bn' ? 'ফাইল ফরম্যাট' : 'Export Format'}
                </label>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'csv' | 'json')}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="csv">CSV Report (.csv)</option>
                  <option value="json">JSON Report (.json)</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={exportVerifiedOnly}
                  onChange={(e) => setExportVerifiedOnly(e.target.checked)}
                />
                <span>
                  {lang === 'bn'
                    ? 'শুধু SMTP Verified অ্যাকাউন্ট আলাদা করে এক্সপোর্ট'
                    : 'Export SMTP Verified accounts only (verified_accounts)'}
                </span>
              </label>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={exportMaskTotp}
                  onChange={(e) => setExportMaskTotp(e.target.checked)}
                />
                <span>
                  {lang === 'bn'
                    ? 'রিপোর্টে TOTP কোড মাস্ক রাখুন (***MASKED***)'
                    : 'Mask TOTP codes in exported file (***MASKED***)'}
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowBulkExportModal(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBulkExportDownload()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'ডাউনলোড' : 'Download Report'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Profile Inspector Modal */}
      {activeProfile && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold font-mono text-slate-900 dark:text-slate-100">
                  {activeProfile.email}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {activeProfile.label} · {activeProfile.smtpHost || 'smtp.gmail.com'}:
                  {activeProfile.smtpPort || 587}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveProfile(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs border-y border-slate-200 dark:border-slate-800 py-3">
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Recovery Mail</span>
                <span className="font-mono text-slate-900 dark:text-slate-100">
                  {activeProfile.recoveryEmail || '—'}
                </span>
              </div>
              {sessionPasswords[activeProfile.id] && (
                <div className="flex items-center justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Session Password</span>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(sessionPasswords[activeProfile.id], 'Session Password')
                    }
                    className="inline-flex items-center gap-1.5 font-mono text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    <span>•••••••</span>
                    <Copy className="w-3 h-3" />
                    <span>{lang === 'bn' ? 'কপি' : 'Copy'}</span>
                  </button>
                </div>
              )}
              {liveRowTotps[activeProfile.id]?.code && (
                <div className="flex items-center justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Live 2FA Code</span>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(liveRowTotps[activeProfile.id].code, 'TOTP Code')
                    }
                    className="inline-flex items-center gap-1.5 font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    <span>
                      {liveRowTotps[activeProfile.id].code.slice(0, 3)}{' '}
                      {liveRowTotps[activeProfile.id].code.slice(3)} (
                      {liveRowTotps[activeProfile.id].secondsRemaining}s)
                    </span>
                    <Copy className="w-3 h-3" />
                  </button>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Account Health</span>
                <span
                  className={`font-mono font-semibold uppercase ${
                    activeProfile.accountHealth === 'good'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : activeProfile.accountHealth === 'bad'
                      ? 'text-red-600 dark:text-red-400'
                      : activeProfile.accountHealth === 'challenge'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {activeProfile.accountHealth || 'unknown'}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Password Check</span>
                <span className="font-mono text-slate-900 dark:text-slate-100 text-right">
                  {activeProfile.passwordChangeInfo || activeProfile.passwordStatus || 'unknown'}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">2FA Live Check</span>
                <span className="font-mono text-slate-900 dark:text-slate-100 text-right">
                  {activeProfile.twoFaCheckDetail || activeProfile.twoFactorStatus}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Login / SMTP Status</span>
                <span className="font-mono text-slate-900 dark:text-slate-100">
                  {activeProfile.lastStatus || 'untested'}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500 dark:text-slate-400">Password Updated</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {activeProfile.passwordUpdatedAt
                    ? new Date(activeProfile.passwordUpdatedAt).toLocaleString()
                    : 'Not logged'}
                </span>
              </div>
              {activeProfile.lastDetail && (
                <div className="pt-1 text-slate-600 dark:text-slate-300">
                  Detail: <span className="font-mono">{activeProfile.lastDetail}</span>
                </div>
              )}
            </div>

            {activeProfile.links && (
              <div className="grid grid-cols-2 gap-2">
                <a
                  href={activeProfile.links.signInCheck}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    logAndLaunchGoogle(
                      activeProfile.email,
                      'Google Sign-In',
                      activeProfile.links!.signInCheck
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-amber-500/20"
                >
                  <span>Sign-In Check</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <a
                  href={activeProfile.links.passwordChange}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    logAndLaunchGoogle(
                      activeProfile.email,
                      'Password Change',
                      activeProfile.links!.passwordChange
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-amber-500/20"
                >
                  <span>Change Password</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <a
                  href={activeProfile.links.twoFactor}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    logAndLaunchGoogle(
                      activeProfile.email,
                      '2-Step Verification',
                      activeProfile.links!.twoFactor
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-amber-500/20"
                >
                  <span>2FA Settings</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <a
                  href={activeProfile.links.appPasswords}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    logAndLaunchGoogle(
                      activeProfile.email,
                      'App Passwords',
                      activeProfile.links!.appPasswords
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-amber-500/20"
                >
                  <span>App Passwords</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            <div className="flex justify-between items-center pt-1">
              <button
                type="button"
                onClick={() =>
                  void handleUpdateAccount(activeProfile.id, { markPasswordUpdated: true })
                }
                className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-amber-500/50"
              >
                {lang === 'bn' ? 'পাসওয়ার্ড আপডেট লগ করুন' : 'Log Password Updated Today'}
              </button>
              <button
                type="button"
                onClick={() => setActiveProfile(null)}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950"
              >
                {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Custom Password-Protected Worker Excel Sheet Modal */}
      {showCreateSheetModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Share2 className="w-4 h-4 text-amber-500" />
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {lang === 'bn'
                    ? 'নতুন ওয়ার্কার এক্সেল শীট লিংক তৈরি'
                    : 'Create Password-Locked Worker Excel Sheet'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateSheetModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdSheetLinkInfo ? (
              <div className="space-y-4">
                <div className="p-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 space-y-2 text-xs">
                  <div className="font-bold text-emerald-700 dark:text-emerald-300">
                    {lang === 'bn'
                      ? `শীট "${createdSheetLinkInfo.title}" তৈরি হয়েছে! নিচের লিংক ও পাসওয়ার্ড ওয়ার্কারকে দিন:`
                      : `Sheet "${createdSheetLinkInfo.title}" is ready! Share this link and password with your worker:`}
                  </div>
                  <div className="p-2.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] break-all text-slate-900 dark:text-slate-100">
                    {createdSheetLinkInfo.url}
                  </div>
                  <div className="font-mono text-slate-700 dark:text-slate-300">
                    Sheet Password:{' '}
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      {createdSheetLinkInfo.password}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        `MHITSOLUTION · abdulla al noman\nSheet: ${createdSheetLinkInfo.title}\nLink: ${createdSheetLinkInfo.url}\nPassword: ${createdSheetLinkInfo.password}`,
                        'Link + Password'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'লিংক + পাসওয়ার্ড কপি' : 'Copy Link + Password'}</span>
                  </button>
                  <a
                    href={createdSheetLinkInfo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500"
                  >
                    <span>{lang === 'bn' ? 'শীট ওপেন করুন' : 'Open Sheet'}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowCreateSheetModal(false)}
                    className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  >
                    {lang === 'bn' ? 'বন্ধ করুন' : 'Done'}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateCustomSheet} className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'bn' ? 'শীটের নাম (Sheet Title)' : 'Sheet Title'}
                  </label>
                  <input
                    type="text"
                    required
                    value={sheetTitleInput}
                    onChange={(e) => setSheetTitleInput(e.target.value)}
                    placeholder="e.g. Rahim Gmail Check Sheet 01"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'bn'
                      ? 'শীটের পাসওয়ার্ড (যেটা ওয়ার্কারকে দেবেন খোলার জন্য)'
                      : 'Sheet Password (Worker enters this to unlock link)'}
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={sheetPasswordInput}
                    onChange={(e) => setSheetPasswordInput(e.target.value)}
                    placeholder="Set access password for this link..."
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'bn' ? 'কোন অ্যাকাউন্টগুলো এই শীটে থাকবে?' : 'Initial Sheet Data'}
                  </label>
                  <select
                    value={sheetSourceMode}
                    onChange={(e) =>
                      setSheetSourceMode(e.target.value as 'selected' | 'filtered' | 'blank')
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    {selectedIds.size > 0 && (
                      <option value="selected">
                        Selected Rows Only ({filteredProfiles.filter((p) => selectedIds.has(p.id)).length})
                      </option>
                    )}
                    <option value="filtered">
                      All Current Table Rows ({filteredProfiles.length})
                    </option>
                    <option value="blank">Empty Excel Sheet (Worker adds/pastes rows)</option>
                  </select>
                </div>

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sheetAllowEdit}
                      onChange={(e) => setSheetAllowEdit(e.target.checked)}
                    />
                    <span>
                      {lang === 'bn'
                        ? 'ওয়ার্কার Excel-এর মতো সেল এডিট ও নতুন সারি যোগ করতে পারবে'
                        : 'Allow Worker to edit cells, paste & add/delete rows'}
                    </span>
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sheetAllowCheck}
                      onChange={(e) => setSheetAllowCheck(e.target.checked)}
                    />
                    <span>
                      {lang === 'bn'
                        ? 'ওয়ার্কার এই শীট থেকেই অটো Gmail চেক চালাতে পারবে'
                        : 'Allow Worker to run Gmail Auto-Check inside this sheet'}
                    </span>
                  </label>
                </div>

                {isMaster && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {lang === 'bn' ? 'Admin ফোল্ডার (ঐচ্ছিক)' : 'Admin Folder (Optional)'}
                      </label>
                      <select
                        value={sheetFolderInput}
                        onChange={(e) => setSheetFolderInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                      >
                        <option value="">
                          {lang === 'bn' ? 'ফোল্ডারবিহীন (Uncategorized)' : 'Uncategorized'}
                        </option>
                        {sheetFolders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {lang === 'bn' ? 'ওয়ার্কারের নাম (ঐচ্ছিক)' : 'Assigned Worker (Optional)'}
                      </label>
                      <input
                        type="text"
                        value={sheetWorkerInput}
                        onChange={(e) => setSheetWorkerInput(e.target.value)}
                        placeholder="e.g. Rahim"
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                )}

                {isMaster && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2.5">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                      <Palette className="w-3.5 h-3.5 text-amber-500" />
                      <span>
                        {lang === 'bn'
                          ? 'শীটের থিম ও কাস্টম ছবি (ঐচ্ছিক — শুধু Admin)'
                          : 'Sheet Theme & Custom Photo (Optional — Admin Only)'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        value={sheetThemeInput}
                        onChange={(e) => setSheetThemeInput(e.target.value as BrandingThemeId | '')}
                        className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                      >
                        <option value="">
                          {lang === 'bn' ? 'ড্যাশবোর্ডের মূল থিম ব্যবহার করবে' : 'Inherit Global Theme'}
                        </option>
                        {THEME_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {lang === 'bn' ? p.bn : p.en}
                          </option>
                        ))}
                      </select>

                      <label className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer hover:border-amber-500">
                        <Upload className="w-3.5 h-3.5 text-amber-500" />
                        <span className="truncate">
                          {sheetBannerInput
                            ? lang === 'bn'
                              ? 'ছবি সিলেক্ট হয়েছে (বদলান)'
                              : 'Photo Set (Change)'
                            : lang === 'bn'
                            ? 'শীটের আলাদা ছবি দিন'
                            : 'Upload Sheet Photo'}
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (!f) return;
                            void compressImageFileToDataUrl(f, {
                              maxWidth: 1600,
                              maxHeight: 1000,
                              quality: 0.82,
                            })
                              .then((url) => setSheetBannerInput(url))
                              .catch((err) =>
                                onNotify(err instanceof Error ? err.message : 'Image error', 'error')
                              );
                          }}
                        />
                      </label>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateSheetModal(false)}
                    className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  >
                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    {lang === 'bn' ? 'শীট ও লিংক তৈরি করুন' : 'Generate Sheet Link'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Per-Sheet Theme & Custom Photo Modal (Admin Only) */}
      {editingSheetBrand && isMaster && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-amber-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {lang === 'bn'
                    ? `থিম ও ছবি: ${editingSheetBrand.title}`
                    : `Theme & Photo: ${editingSheetBrand.title}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingSheetBrand(null)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSheetBranding} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {lang === 'bn' ? 'শীটের কালার থিম' : 'Sheet Color Theme'}
                </label>
                <select
                  value={editSheetTheme}
                  onChange={(e) => setEditSheetTheme(e.target.value as BrandingThemeId | '')}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="">
                    {lang === 'bn' ? 'মূল অ্যাডমিন থিম ব্যবহার করবে' : 'Use Global Admin Theme'}
                  </option>
                  {THEME_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {lang === 'bn' ? p.bn : p.en}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    {lang === 'bn' ? 'শীটের কাস্টম ব্যাকগ্রাউন্ড ছবি' : 'Custom Sheet Photo'}
                  </label>
                  {editSheetBanner && (
                    <button
                      type="button"
                      onClick={() => setEditSheetBanner('')}
                      className="text-[11px] text-red-500 hover:underline"
                    >
                      {lang === 'bn' ? 'ছবি মুছুন' : 'Clear Photo'}
                    </button>
                  )}
                </div>
                {isSafeDisplayImageSrc(editSheetBanner) && (
                  <img
                    src={editSheetBanner}
                    alt="Sheet Banner Preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-28 rounded-lg object-cover border border-slate-200 dark:border-slate-800"
                  />
                )}
                <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'নতুন ছবি আপলোড করুন' : 'Upload Custom Photo'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      void compressImageFileToDataUrl(f, {
                        maxWidth: 1600,
                        maxHeight: 1000,
                        quality: 0.82,
                      })
                        .then((url) => setEditSheetBanner(url))
                        .catch((err) =>
                          onNotify(err instanceof Error ? err.message : 'Image error', 'error')
                        );
                    }}
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingSheetBrand(null)}
                  className="px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {lang === 'bn' ? 'সেভ করুন' : 'Save Sheet Theme'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
