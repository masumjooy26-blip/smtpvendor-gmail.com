import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Lock,
  MailCheck,
  Moon,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Square,
  Sun,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CustomSheetRow,
  Lang,
  SheetBackgroundJob,
  SheetBrandingView,
  SheetCheckMode,
  SheetCheckRetryMode,
  UnlockedCustomSheet,
} from '../types';
import {
  applyElisThemeAttribute,
  getBgOpacityClass,
  isSafeDisplayImageSrc,
} from '../utils/branding';
import {
  triggerBrowserTextDownload,
  writeReportsToLinkedDesktopFolder,
} from '../utils/desktopReportSave';
import { computeBrowserTotp } from '../utils/totp';
import { MhItSuitePanel } from './MhItSuitePanel';

interface PublicSheetInfo {
  id: string;
  title: string;
  allowEdit: boolean;
  allowCheck: boolean;
  rowCount: number;
  updatedAt: string;
  branding?: SheetBrandingView;
}

interface Props {
  sheetId: string;
  lang: Lang;
  onToggleLang: (lang: Lang) => void;
  dark: boolean;
  onToggleDark: () => void;
  embedded?: boolean;
  initialToken?: string | null;
  initialSheet?: UnlockedCustomSheet | null;
  onCloseEmbedded?: () => void;
  onRowsSaved?: () => void;
  onDownloadCode?: () => void;
  onViewCode?: () => void;
}

type SheetProblemFilter =
  | 'all'
  | 'good'
  | 'wrong_pw'
  | 'twofa_issue'
  | 'captcha_verify'
  | 'disabled_error'
  | 'untested';

const EXCEL_STATUS_PRESETS = [
  'GOOD (PW + 2FA OK)',
  'GOOD · PW CHANGED',
  'GOOD · PW + 2FA UPDATED',
  'GOOD · 2FA ADDED',
  'PW OK (2FA NOT ASKED)',
  'PW OK (NO 2FA)',
  'PW OK · WRONG 2FA',
  'PW OK · 2FA KEY MISSING',
  'PW OK · 2FA SETUP BLOCKED',
  'PW OK · PW CHANGE BLOCKED',
  'WRONG PASSWORD',
  'TOO MANY ATTEMPTS',
  'PHONE VERIFICATION',
  'CHECK YOUR PHONE',
  'SCAN QR CODE',
  '28 DAYS AGO PASSWORD',
  "COULDN'T SIGN YOU IN",
  'NOT FOUND (BAD)',
  'DISABLED (BAD)',
];

function isRealGoodStatus(status: string): boolean {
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
  return u.startsWith('GOOD') || u.startsWith('PW OK') || u.startsWith('2026') || u.includes('SMTP VERIFIED');
}

function classifyRowProblem(row: CustomSheetRow): Exclude<SheetProblemFilter, 'all'> {
  const u = (row.status || '').trim().toUpperCase();
  if (!u) return 'untested';
  if (isRealGoodStatus(u)) return 'good';
  if (
    u.includes('WRONG PASSWORD') ||
    u.includes('28 DAYS') ||
    u.includes("COULDN'T SIGN YOU IN") ||
    u.includes('CHANGED PREVIOUSLY')
  ) {
    return 'wrong_pw';
  }
  if (
    u.includes('2FA') ||
    u.includes('TWO-STEP') ||
    u.includes('PW CHANGE BLOCKED') ||
    u.includes('MISSING')
  ) {
    return 'twofa_issue';
  }
  if (
    u.includes('CAPTCHA') ||
    u.includes('VERIFY') ||
    u.includes('PHONE') ||
    u.includes('QR') ||
    u.includes('CHALLENGE') ||
    u.includes('TOO MANY') ||
    u.includes('SKIPPED')
  ) {
    return 'captcha_verify';
  }
  return 'disabled_error';
}

function getStatusBadgeStyle(status: string): string {
  const u = status.trim().toUpperCase();
  if (!u) {
    return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
  }
  if (isRealGoodStatus(u)) {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (
    u.includes('WRONG') ||
    u.includes('NOT FOUND') ||
    u.includes('DISABLED') ||
    u.includes('FAILED') ||
    u.includes('BAD') ||
    u.includes('INVALID') ||
    u.includes('TOO MANY')
  ) {
    return 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30';
  }
  return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30';
}

function parsePastedLinesToSheetRows(rawText: string): CustomSheetRow[] {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const nowIso = new Date().toISOString();
  const detectDelimiter = (sample: string): string => {
    if (sample.includes('\t')) return '\t';
    if (sample.includes('|')) return '|';
    if (sample.includes(';')) return ';';
    return ',';
  };
  const delim = detectDelimiter(lines[0]);
  const out: CustomSheetRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(delim).map((p) => p.trim().replace(/^"|"$/g, ''));
    const firstLower = (parts[0] || '').toLowerCase();
    if (
      i === 0 &&
      (firstLower === 'email' ||
        firstLower === 'mail' ||
        firstLower === 'gmail' ||
        firstLower === 'account')
    ) {
      continue;
    }
    const email = parts[0] || '';
    const password = parts[1] || '';
    const third = parts[2] || '';
    const fourth = parts[3] || '';
    const fifth = parts[4] || '';
    const sixth = parts[5] || '';
    const seventh = parts[6] || '';

    let recoveryEmail = third;
    let totpSecret = fourth;
    // Smart auto-detection when CSV omits recovery email (email,password,totpSecret)
    if (third && !third.includes('@') && /^[A-Za-z2-7\s]{12,64}$/.test(third)) {
      totpSecret = third;
      recoveryEmail = fourth.includes('@') ? fourth : '';
    }

    if (!email && !password && !totpSecret) continue;
    out.push({
      id: `row_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      email,
      password,
      recoveryEmail,
      totpSecret,
      appPassword: fifth,
      status: sixth,
      notes: seventh,
      updatedAt: nowIso,
    });
  }
  return out;
}

export const SharedExcelSheetPage: React.FC<Props> = ({
  sheetId,
  lang,
  onToggleLang,
  dark,
  onToggleDark,
  embedded = false,
  initialToken = null,
  initialSheet = null,
  onCloseEmbedded,
  onRowsSaved,
  onDownloadCode,
  onViewCode,
}) => {
  const [infoLoading, setInfoLoading] = useState(!initialSheet);
  const [sheetInfo, setSheetInfo] = useState<PublicSheetInfo | null>(() =>
    initialSheet
      ? {
          id: initialSheet.id,
          title: initialSheet.title,
          allowEdit: initialSheet.allowEdit,
          allowCheck: initialSheet.allowCheck,
          rowCount: initialSheet.rows.length,
          updatedAt: initialSheet.updatedAt,
          branding: initialSheet.branding,
        }
      : null
  );
  const [notFoundError, setNotFoundError] = useState<string | null>(null);

  // Kept in memory + per-tab sessionStorage so browser reload does NOT lock or lose work
  const tokenStorageKey = `elis_sheet_token_${sheetId}`;
  const viewStorageKey = `elis_sheet_view_${sheetId}`;

  const [sheetToken, setSheetToken] = useState<string | null>(() => {
    if (initialToken) return initialToken;
    if (!embedded && typeof window !== 'undefined') {
      try {
        return window.sessionStorage.getItem(`elis_sheet_token_${sheetId}`);
      } catch {
        return null;
      }
    }
    return null;
  });
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const [sheet, setSheet] = useState<UnlockedCustomSheet | null>(() => initialSheet);
  const [rows, setRows] = useState<CustomSheetRow[]>(() => initialSheet?.rows || []);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  const [searchQuery, setSearchQuery] = useState('');
  const [problemFilter, setProblemFilter] = useState<SheetProblemFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<50 | 100 | 200>(50);
  const [totpTickSec, setTotpTickSec] = useState(() => Math.floor(Date.now() / 1000));

  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const csvUploadRef = useRef<HTMLInputElement | null>(null);

  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'error' } | null>(null);
  const [worksheetView, setWorksheetView] = useState<'sheet' | 'suite'>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.sessionStorage.getItem(`elis_sheet_view_${sheetId}`);
        if (saved === 'suite' || saved === 'sheet') return saved;
      } catch {
        // ignore
      }
    }
    return 'sheet';
  });

  useEffect(() => {
    try {
      window.sessionStorage.setItem(viewStorageKey, worksheetView);
    } catch {
      // ignore
    }
  }, [viewStorageKey, worksheetView]);

  // Persistent Background Check + CAPTCHA + PW/2FA Update state
  const [bgJob, setBgJob] = useState<SheetBackgroundJob | null>(null);
  const [checkMode, setCheckMode] = useState<SheetCheckMode>('check_and_update');
  const [concurrency, setConcurrency] = useState<1 | 2 | 3>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = Number(window.localStorage.getItem('elis_sheet_concurrency'));
        if (raw === 1 || raw === 2 || raw === 3) return raw;
      } catch {
        // ignore
      }
    }
    return 2;
  });
  const [fastSkipCaptcha, setFastSkipCaptcha] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem('elis_sheet_fast_skip_captcha');
        if (raw === '0') return false;
      } catch {
        // ignore
      }
    }
    return true;
  });
  const [customNewPassword, setCustomNewPassword] = useState('');
  const [autoGenerateNewPassword, setAutoGenerateNewPassword] = useState(true);
  const [autoSetup2fa, setAutoSetup2fa] = useState(true);
  const [captchaInput, setCaptchaInput] = useState('');
  const [submittingCaptcha, setSubmittingCaptcha] = useState(false);
  const [stoppingJob, setStoppingJob] = useState(false);
  const captchaInputRef = useRef<HTMLInputElement | null>(null);
  const lastChallengeIdRef = useRef<string | null>(null);
  const prevJobStatusRef = useRef<SheetBackgroundJob['status'] | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem('elis_sheet_concurrency', String(concurrency));
    } catch {
      // ignore
    }
  }, [concurrency]);

  useEffect(() => {
    try {
      window.localStorage.setItem('elis_sheet_fast_skip_captcha', fastSkipCaptcha ? '1' : '0');
    } catch {
      // ignore
    }
  }, [fastSkipCaptcha]);

  const canEdit = Boolean(embedded || sheet?.allowEdit);
  const canCheck = Boolean(embedded || sheet?.allowCheck);

  const notify = useCallback((msg: string, tone: 'info' | 'error' = 'info') => {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4500);
  }, []);

  const loadInfo = useCallback(async () => {
    setInfoLoading(true);
    setNotFoundError(null);
    try {
      const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/info`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Sheet not found');
      }
      setSheetInfo(data as PublicSheetInfo);
    } catch (err) {
      setNotFoundError(err instanceof Error ? err.message : 'Sheet link invalid or deleted');
    } finally {
      setInfoLoading(false);
    }
  }, [sheetId]);

  const fetchCheckStatus = useCallback(
    async (tok: string): Promise<SheetBackgroundJob | null> => {
      try {
        const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/check-status`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        if (res.status === 401) {
          return null;
        }
        if (!res.ok) return null;
        const data = (await res.json()) as {
          job?: SheetBackgroundJob | null;
          sheet?: UnlockedCustomSheet | null;
        };
        if (data.sheet && !dirtyRef.current) {
          setSheet(data.sheet);
          setRows(data.sheet.rows || []);
        }
        const nextJob = data.job || null;
        const prevStatus = prevJobStatusRef.current;
        prevJobStatusRef.current = nextJob?.status || null;
        setBgJob(nextJob);

        if (
          (prevStatus === 'running' || prevStatus === 'waiting_captcha') &&
          nextJob?.status === 'completed'
        ) {
          onRowsSaved?.();
          notify(
            lang === 'bn'
              ? `ব্যাকগ্রাউন্ড চেক সম্পন্ন হয়েছে (${nextJob.done}/${nextJob.total}) · Good=${nextJob.goodCount} · Issues=${nextJob.issueCount}`
              : `Background check complete (${nextJob.done}/${nextJob.total}) · Good=${nextJob.goodCount} · Issues=${nextJob.issueCount}`
          );
        } else if (
          (prevStatus === 'running' || prevStatus === 'waiting_captcha') &&
          nextJob?.status === 'failed'
        ) {
          notify(nextJob.lastError || 'Background check failed', 'error');
        }
        return nextJob;
      } catch {
        return null;
      }
    },
    [sheetId, lang, notify, onRowsSaved]
  );

  // Restore unlocked standalone sheet on browser reload if valid token is in sessionStorage
  useEffect(() => {
    if (embedded && initialToken && initialSheet) {
      setSheetToken(initialToken);
      setSheet(initialSheet);
      setRows(initialSheet.rows || []);
      setSheetInfo({
        id: initialSheet.id,
        title: initialSheet.title,
        allowEdit: initialSheet.allowEdit,
        allowCheck: initialSheet.allowCheck,
        rowCount: initialSheet.rows.length,
        updatedAt: initialSheet.updatedAt,
        branding: initialSheet.branding,
      });
      setInfoLoading(false);
      setNotFoundError(null);
      setDirty(false);
      void fetchCheckStatus(initialToken);
      return;
    }

    let cancelled = false;
    const savedToken = (() => {
      try {
        return window.sessionStorage.getItem(tokenStorageKey);
      } catch {
        return null;
      }
    })();

    if (savedToken) {
      void (async () => {
        setInfoLoading(true);
        try {
          const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/rows`, {
            headers: { Authorization: `Bearer ${savedToken}` },
          });
          if (res.ok) {
            const data = (await res.json()) as { sheet?: UnlockedCustomSheet };
            if (!cancelled && data.sheet) {
              setSheetToken(savedToken);
              setSheet(data.sheet);
              setRows(data.sheet.rows || []);
              setSheetInfo({
                id: data.sheet.id,
                title: data.sheet.title,
                allowEdit: data.sheet.allowEdit,
                allowCheck: data.sheet.allowCheck,
                rowCount: data.sheet.rows.length,
                updatedAt: data.sheet.updatedAt,
                branding: data.sheet.branding,
              });
              setInfoLoading(false);
              void fetchCheckStatus(savedToken);
              return;
            }
          }
        } catch {
          // fall through to loadInfo
        }
        if (!cancelled) {
          try {
            window.sessionStorage.removeItem(tokenStorageKey);
          } catch {
            // ignore
          }
          setSheetToken(null);
          await loadInfo();
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    void loadInfo();
    return () => {
      cancelled = true;
    };
  }, [embedded, initialToken, initialSheet, loadInfo, sheetId, tokenStorageKey, fetchCheckStatus]);

  // Continuous background job polling (keeps running even across page reload)
  useEffect(() => {
    if (!sheetToken) return;
    if (bgJob && bgJob.status !== 'running' && bgJob.status !== 'waiting_captcha') {
      return;
    }
    const timer = setInterval(() => {
      void fetchCheckStatus(sheetToken);
    }, 900);
    return () => clearInterval(timer);
  }, [sheetToken, bgJob?.status, fetchCheckStatus]);

  // Clear and auto-focus CAPTCHA input whenever a new challenge prompt arrives
  useEffect(() => {
    const cid = bgJob?.pendingCaptcha?.challengeId || null;
    if (cid && cid !== lastChallengeIdRef.current) {
      lastChallengeIdRef.current = cid;
      setCaptchaInput('');
      setTimeout(() => captchaInputRef.current?.focus(), 60);
    } else if (!cid) {
      lastChallengeIdRef.current = null;
    }
  }, [bgJob?.pendingCaptcha?.challengeId]);

  const activeBranding = sheet?.branding || sheetInfo?.branding;
  useEffect(() => {
    if (!embedded) {
      applyElisThemeAttribute(activeBranding?.themeId);
    }
  }, [activeBranding?.themeId, embedded]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordInput) return;
    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = await res.json();
      if (!res.ok || !data.sheetToken || !data.sheet) {
        throw new Error(data.error || 'Incorrect password');
      }
      try {
        window.sessionStorage.setItem(tokenStorageKey, data.sheetToken);
      } catch {
        // ignore storage errors
      }
      setSheetToken(data.sheetToken);
      setSheet(data.sheet);
      setRows(data.sheet.rows || []);
      setDirty(false);
      setPasswordInput('');
      void fetchCheckStatus(data.sheetToken);
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Unlock failed');
    } finally {
      setUnlocking(false);
    }
  }

  function handleLockSheet() {
    // Do NOT kill background worker when simply navigating back or locking view
    if (embedded && onCloseEmbedded) {
      onCloseEmbedded();
      return;
    }
    try {
      window.sessionStorage.removeItem(tokenStorageKey);
    } catch {
      // ignore
    }
    setSheetToken(null);
    setSheet(null);
    setRows([]);
    setSelectedIds(new Set());
    setDirty(false);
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
    notify(lang === 'bn' ? `${label} কপি করা হয়েছে।` : `${label} copied.`);
  }

  async function saveRowsToServer(nextRows: CustomSheetRow[], silent = false): Promise<boolean> {
    if (!sheetToken || !canEdit) return false;
    setSaving(true);
    try {
      const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/rows`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sheetToken}`,
        },
        body: JSON.stringify({ rows: nextRows }),
      });
      const data = await res.json();
      if (res.status === 401) {
        handleLockSheet();
        throw new Error('Sheet session expired. Please open or unlock again.');
      }
      if (!res.ok) throw new Error(data.error || 'Save failed');
      setSheet(data.sheet);
      setRows(data.sheet.rows || []);
      setDirty(false);
      onRowsSaved?.();
      if (!silent) {
        notify(lang === 'bn' ? 'শীট সংরক্ষণ হয়েছে!' : 'Sheet saved successfully!');
      }
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'error');
      return false;
    } finally {
      setSaving(false);
    }
  }

  function updateCell(rowId: string, field: keyof CustomSheetRow, value: string) {
    if (!canEdit) return;
    setRows((prev) =>
      prev.map((r) =>
        r.id === rowId ? { ...r, [field]: value, updatedAt: new Date().toISOString() } : r
      )
    );
    setDirty(true);
  }

  function handleAddEmptyRow() {
    if (!canEdit) return;
    const newRow: CustomSheetRow = {
      id: `row_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      email: '',
      password: '',
      recoveryEmail: '',
      totpSecret: '',
      appPassword: '',
      status: '',
      notes: '',
      updatedAt: new Date().toISOString(),
    };
    setRows((prev) => [newRow, ...prev]);
    setCurrentPage(1);
    setDirty(true);
  }

  function handleDeleteSelectedRows() {
    if (!canEdit || selectedIds.size === 0) return;
    const next = rows.filter((r) => !selectedIds.has(r.id));
    setRows(next);
    setSelectedIds(new Set());
    setDirty(true);
    notify(
      lang === 'bn'
        ? `${selectedIds.size}টি সারি মুছে ফেলা হয়েছে (Save-এ ক্লিক করে সেভ করুন)।`
        : `Removed ${selectedIds.size} row(s). Click Save Sheet to persist.`
    );
  }

  function handleAppendParsedRows(raw: string) {
    if (!canEdit) return;
    const parsed = parsePastedLinesToSheetRows(raw);
    if (parsed.length === 0) {
      notify(lang === 'bn' ? 'কোনো বৈধ সারি পাওয়া যায়নি।' : 'No rows found in input.', 'error');
      return;
    }
    const next = [...rows, ...parsed];
    setRows(next);
    setDirty(true);
    setShowPasteModal(false);
    setPasteText('');
    void saveRowsToServer(next);
  }

  async function handleCsvFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    handleAppendParsedRows(text);
  }

  async function handleRunSheetAutoCheck(retryMode: SheetCheckRetryMode = 'all') {
    if (!sheetToken || !canCheck) return;
    if (dirty && canEdit) {
      const savedOk = await saveRowsToServer(rows, true);
      if (!savedOk) return;
    }

    const isTargetedRetry =
      retryMode === 'resume' || retryMode === 'retry_captcha' || retryMode === 'retry_failed';
    const targetList =
      selectedIds.size > 0
        ? filteredRows.filter((r) => selectedIds.has(r.id) && r.email.includes('@'))
        : filteredRows.filter((r) => r.email.includes('@'));

    if (!isTargetedRetry && targetList.length === 0) {
      notify(lang === 'bn' ? 'চেক করার মতো কোনো Gmail সারি নেই।' : 'No valid email rows to check.', 'error');
      return;
    }

    try {
      const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/check-start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sheetToken}`,
        },
        body: JSON.stringify({
          rowIds: isTargetedRetry ? undefined : targetList.map((r) => r.id),
          checkMode,
          concurrency,
          skipCaptchaImmediately: fastSkipCaptcha,
          retryMode,
          newPassword: customNewPassword.trim() || undefined,
          autoGenerateNewPassword: checkMode === 'check_and_update' && autoGenerateNewPassword,
          autoSetup2fa: checkMode === 'check_and_update' && autoSetup2fa,
          resumeStopped: retryMode === 'resume',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Start check failed (${res.status})`);
      }
      if (data.job) {
        prevJobStatusRef.current = data.job.status;
        setBgJob(data.job);
      }
      if (data.sheet && !dirtyRef.current) {
        setSheet(data.sheet);
        setRows(data.sheet.rows || []);
      }
      notify(
        retryMode === 'resume'
          ? lang === 'bn'
            ? `আগের ঠিক জায়গা থেকে ${concurrency}x স্পিডে রিজিউম হয়েছে!`
            : `Resumed from exact checkpoint (${concurrency}x speed)!`
          : retryMode === 'retry_captcha'
          ? lang === 'bn'
            ? 'CAPTCHA/ভেরিফিকেশন সারিগুলো আবার চেক হচ্ছে!'
            : 'Retrying CAPTCHA & verification rows!'
          : retryMode === 'retry_failed'
          ? lang === 'bn'
            ? 'ব্যর্থ সারিগুলো আবার চেক হচ্ছে!'
            : 'Retrying failed rows!'
          : lang === 'bn'
          ? `ব্যাকগ্রাউন্ড অটো-চেক শুরু হয়েছে (${concurrency}x প্যারালাল — রিলোড করলেও চলবে)!`
          : `Started background check (${concurrency}x parallel — continues across reload)!`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to start check', 'error');
    }
  }

  async function handleStopBackgroundCheck() {
    if (!sheetToken) return;
    setStoppingJob(true);
    try {
      const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/check-stop`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sheetToken}` },
      });
      const data = await res.json();
      if (res.ok && data.job) {
        prevJobStatusRef.current = data.job.status;
        setBgJob(data.job);
      }
      notify(lang === 'bn' ? 'ব্যাকগ্রাউন্ড চেক থামানো হয়েছে।' : 'Background check stopped.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Stop failed', 'error');
    } finally {
      setStoppingJob(false);
    }
  }

  async function handleSubmitCaptcha(action: 'submit' | 'skip' | 'refresh') {
    if (!sheetToken || !bgJob?.pendingCaptcha) return;
    if (action === 'submit' && !captchaInput.trim()) {
      notify(lang === 'bn' ? 'ছবিতে দেখা ক্যাপচা কোড লিখুন।' : 'Enter CAPTCHA text first.', 'error');
      return;
    }
    setSubmittingCaptcha(true);
    try {
      const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/check-captcha`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sheetToken}`,
        },
        body: JSON.stringify({
          challengeId: bgJob.pendingCaptcha.challengeId,
          action,
          captchaText: action === 'submit' ? captchaInput.trim() : '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'CAPTCHA submit failed');
      }
      if (data.job) {
        prevJobStatusRef.current = data.job.status;
        setBgJob(data.job);
      }
      if (action !== 'refresh') {
        setCaptchaInput('');
      }
      notify(
        action === 'submit'
          ? lang === 'bn'
            ? 'CAPTCHA সাবমিট হয়েছে — পাসওয়ার্ড ও 2FA কাজ এগোচ্ছে...'
            : 'CAPTCHA submitted — continuing password & 2FA flow...'
          : action === 'refresh'
          ? lang === 'bn'
            ? 'নতুন ক্যাপচা ছবি লোড হচ্ছে...'
            : 'Loading a fresh CAPTCHA image...'
          : lang === 'bn'
          ? 'এই অ্যাকাউন্টটি স্কিপ করা হয়েছে।'
          : 'Skipped this account.'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'CAPTCHA submit failed', 'error');
    } finally {
      setSubmittingCaptcha(false);
    }
  }

  async function handleDownloadCsv() {
    if (!sheetToken) return;
    try {
      const res = await fetch(`/api/sheets/public/${encodeURIComponent(sheetId)}/export`, {
        headers: { Authorization: `Bearer ${sheetToken}` },
      });
      if (!res.ok) throw new Error('Download failed');
      const disp = res.headers.get('Content-Disposition') || '';
      const m = disp.match(/filename="([^"]+)"/);
      const filename = m ? m[1] : `${sheet?.title || sheetId}.csv`;
      const csvText = await res.text();
      const written = await writeReportsToLinkedDesktopFolder(
        [{ filename, content: csvText }],
        true
      );
      if (written) {
        notify(
          lang === 'bn'
            ? `${filename} সরাসরি Desktop ফোল্ডার (${written.folderName})-এ সেভ হয়েছে!`
            : `Saved ${filename} directly to Desktop (${written.folderName})!`
        );
      }
      triggerBrowserTextDownload(filename, csvText);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Download failed', 'error');
    }
  }

  const problemStats = useMemo(() => {
    const counts: Record<Exclude<SheetProblemFilter, 'all'>, number> = {
      good: 0,
      wrong_pw: 0,
      twofa_issue: 0,
      captcha_verify: 0,
      disabled_error: 0,
      untested: 0,
    };
    for (const r of rows) {
      counts[classifyRowProblem(r)]++;
    }
    return counts;
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (problemFilter !== 'all' && classifyRowProblem(r) !== problemFilter) {
        return false;
      }
      if (!q) return true;
      return (
        r.email.toLowerCase().includes(q) ||
        r.recoveryEmail.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
      );
    });
  }, [rows, searchQuery, problemFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, problemFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  const hasVisibleTotp = useMemo(
    () => paginatedRows.some((r) => Boolean(r.totpSecret?.trim())),
    [paginatedRows]
  );

  useEffect(() => {
    if (!hasVisibleTotp) return;
    const timer = setInterval(() => {
      setTotpTickSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [hasVisibleTotp]);

  const visibleTotps = useMemo(() => {
    void totpTickSec;
    const out: Record<string, { code: string; secondsRemaining: number }> = {};
    for (const r of paginatedRows) {
      if (!r.totpSecret?.trim()) continue;
      const computed = computeBrowserTotp(r.totpSecret);
      if (computed) out[r.id] = computed;
    }
    return out;
  }, [paginatedRows, totpTickSec]);

  const allFilteredSelected =
    filteredRows.length > 0 && filteredRows.every((r) => selectedIds.has(r.id));
  const someFilteredSelected =
    !allFilteredSelected && filteredRows.some((r) => selectedIds.has(r.id));

  function toggleHeaderSelectAll() {
    if (allFilteredSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredRows.map((r) => r.id)));
    }
  }

  function handleCopyExcel(statusOnly = false) {
    const source =
      selectedIds.size > 0
        ? filteredRows.filter((r) => selectedIds.has(r.id))
        : filteredRows;
    if (source.length === 0) {
      notify(lang === 'bn' ? 'কপি করার মতো সারি নেই।' : 'No rows to copy.', 'error');
      return;
    }
    if (statusOnly) {
      copyToClipboard(source.map((r) => r.status || 'UNTESTED').join('\n'), `${source.length} Status`);
      return;
    }
    const header = 'Email\tPassword\tRecovery Mail\t2FA Secret\tApp Password\tStatus\tNotes';
    const lines = source.map(
      (r) =>
        `${r.email}\t${r.password}\t${r.recoveryEmail}\t${r.totpSecret}\t${r.appPassword}\t${r.status}\t${r.notes}`
    );
    copyToClipboard([header, ...lines].join('\n'), `${source.length} Excel Rows`);
  }

  const goodCount = useMemo(
    () => rows.filter((r) => isRealGoodStatus(r.status || '')).length,
    [rows]
  );

  const issueCount = useMemo(
    () =>
      rows.filter((r) => {
        const u = (r.status || '').trim();
        return Boolean(u) && !isRealGoodStatus(u);
      }).length,
    [rows]
  );

  if (infoLoading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center p-6 text-sm">
        {lang === 'bn' ? 'এক্সেল শীট লিংক লোড হচ্ছে...' : 'Loading custom worker sheet...'}
      </div>
    );
  }

  if (notFoundError || !sheetInfo) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-red-500/30 bg-slate-900 p-8 text-center space-y-4">
          <div className="text-lg font-bold text-amber-400">
            MHITSOLUTION · abdulla al noman
          </div>
          <p className="text-sm text-red-400">{notFoundError || 'Sheet not found.'}</p>
          <a
            href="/"
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 hover:bg-slate-700"
          >
            Go to Main Login
          </a>
        </div>
      </div>
    );
  }

  const sheetBgSrc = isSafeDisplayImageSrc(activeBranding?.bannerImage)
    ? activeBranding?.bannerImage
    : null;
  const sheetAvatarSrc = isSafeDisplayImageSrc(activeBranding?.avatarImage)
    ? activeBranding?.avatarImage
    : null;
  const sheetBrandTitle = activeBranding?.brandTitle || 'MHITSOLUTION · abdulla al noman';

  // Locked Gate — Only needs the per-sheet password shared by Master Admin
  if (!sheetToken || !sheet) {
    return (
      <div className="relative min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between p-4 overflow-hidden">
        {sheetBgSrc && (
          <img
            src={sheetBgSrc}
            alt="Shared Sheet Background"
            referrerPolicy="no-referrer"
            className={`fixed inset-0 w-full h-full object-cover pointer-events-none select-none z-0 ${getBgOpacityClass(
              activeBranding?.bgOpacity
            )}`}
          />
        )}
        <div className="relative z-10 flex justify-end items-center gap-2 max-w-5xl w-full mx-auto">
          <button
            type="button"
            onClick={() => onToggleLang(lang === 'bn' ? 'en' : 'bn')}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 border border-slate-800 text-slate-300"
          >
            {lang === 'bn' ? 'English' : 'বাংলা'}
          </button>
        </div>

        <div className="relative z-10 w-full max-w-md mx-auto rounded-2xl border border-slate-800 bg-slate-900/95 backdrop-blur-sm p-7 space-y-5 shadow-2xl">
          <div className="flex items-center gap-3">
            {sheetAvatarSrc ? (
              <img
                src={sheetAvatarSrc}
                alt="Admin Brand"
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-xl object-cover border border-amber-500/30 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5 text-amber-400" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-base font-bold text-white truncate">
                {sheetBrandTitle}
              </h1>
              <p className="text-xs text-amber-400 truncate font-medium">
                {sheetInfo.title} ({sheetInfo.rowCount} rows)
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            {lang === 'bn'
              ? 'এই কাস্টম এক্সেল শীটটি খোলার জন্য অ্যাডমিনের দেওয়া পাসওয়ার্ড লিখুন।'
              : 'Enter the sheet access password provided by Master Admin to unlock this Excel dashboard.'}
          </p>

          <form onSubmit={handleUnlock} className="space-y-3">
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoFocus
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder={lang === 'bn' ? 'শীট পাসওয়ার্ড লিখুন...' : 'Enter sheet password...'}
                className="w-full pl-9 pr-10 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:border-amber-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {unlockError && (
              <div className="px-3 py-2 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-300">
                {unlockError}
              </div>
            )}

            <button
              type="submit"
              disabled={unlocking || !passwordInput}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
            >
              <Unlock className="w-4 h-4" />
              <span>
                {unlocking
                  ? lang === 'bn'
                    ? 'খোলা হচ্ছে...'
                    : 'Unlocking...'
                  : lang === 'bn'
                  ? 'এক্সেল শীট খুলুন'
                  : 'Open Excel Sheet'}
              </span>
            </button>
          </form>
        </div>

        <div className="relative z-10 text-center text-[11px] text-slate-500">
          MHITSOLUTION · Worker Dedicated Sheet Portal
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        embedded
          ? 'relative rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col overflow-hidden shadow-sm'
          : 'relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col'
      }
    >
      {sheetBgSrc && (
        <img
          src={sheetBgSrc}
          alt="Sheet Background Wallpaper"
          referrerPolicy="no-referrer"
          className={`${embedded ? 'absolute' : 'fixed'} inset-0 w-full h-full object-cover pointer-events-none select-none z-0 ${getBgOpacityClass(
            activeBranding?.bgOpacity
          )}`}
        />
      )}
      {/* Top Header */}
      <header className="relative z-10 h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {embedded && onCloseEmbedded && (
            <button
              type="button"
              onClick={onCloseEmbedded}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-amber-500/15 hover:text-amber-600 dark:hover:text-amber-400 shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'ফিরে যান' : 'Back'}</span>
            </button>
          )}
          {sheetAvatarSrc ? (
            <img
              src={sheetAvatarSrc}
              alt="Admin Brand"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-amber-500/30 shrink-0"
            />
          ) : (
            <FileSpreadsheet className="w-5 h-5 text-amber-500 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {sheetBrandTitle}
            </div>
            <div className="text-xs font-medium text-amber-600 dark:text-amber-400 truncate">
              {sheet.title} · {rows.length} rows
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onViewCode && (
            <button
              type="button"
              onClick={onViewCode}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Code2 className="w-3.5 h-3.5 text-sky-500" />
              <span>{lang === 'bn' ? 'কোড দেখুন' : 'Full Code'}</span>
            </button>
          )}
          {onDownloadCode && (
            <button
              type="button"
              onClick={onDownloadCode}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'কোড ডাউনলোড' : 'Download Code'}</span>
            </button>
          )}

          <div className="hidden sm:flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
            <button
              type="button"
              onClick={() => onToggleLang('bn')}
              className={`px-2 py-1 rounded ${
                lang === 'bn'
                  ? 'bg-white dark:bg-slate-900 font-semibold shadow-sm'
                  : 'text-slate-500'
              }`}
            >
              বাংলা
            </button>
            <button
              type="button"
              onClick={() => onToggleLang('en')}
              className={`px-2 py-1 rounded ${
                lang === 'en'
                  ? 'bg-white dark:bg-slate-900 font-semibold shadow-sm'
                  : 'text-slate-500'
              }`}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleDark}
            className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
            aria-label="Toggle theme"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {!embedded && (
            <button
              type="button"
              onClick={handleLockSheet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-red-500/15 hover:text-red-500"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'লক' : 'Lock'}</span>
            </button>
          )}
        </div>
      </header>

      {toast && (
        <div
          className={`mx-6 mt-4 px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
            toast.tone === 'error'
              ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
          }`}
        >
          <span>{toast.msg}</span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <main className="relative z-10 flex-1 p-5 max-w-[1600px] w-full mx-auto space-y-4">
        {/* Worksheet Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setWorksheetView('sheet')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                worksheetView === 'sheet'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{lang === 'bn' ? 'এক্সেল শীট (Rows)' : 'Excel Worksheet'}</span>
            </button>
            <button
              type="button"
              onClick={() => setWorksheetView('suite')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                worksheetView === 'suite'
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <MailCheck className="w-4 h-4" />
              <span>
                {lang === 'bn'
                  ? 'MH.it Tools (SMTP Checker · IMAP Extractor · Desktop Reports)'
                  : 'MH.it Tools (SMTP Checker · IMAP Extractor · Desktop Reports)'}
              </span>
            </button>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 px-2">
            {lang === 'bn'
              ? 'সব রিপোর্ট ফাইল Desktop ফোল্ডারে সেভ ও প্রিভিউ করা যাবে'
              : 'All report files can be saved & viewed directly from Desktop'}
          </span>
        </div>

        {worksheetView === 'suite' ? (
          <MhItSuitePanel
            lang={lang}
            mode="sheet"
            sheetId={sheetId}
            sheetToken={sheetToken}
            allowCheck={canCheck}
            allowEdit={canEdit}
            sheetRows={rows}
            onAppendRowsToSheet={(newRows) => {
              const next = [...rows, ...newRows];
              setRows(next);
              setDirty(true);
              setWorksheetView('sheet');
              void saveRowsToServer(next);
            }}
            onNotify={notify}
          />
        ) : (
          <>
            {/* Metrics & Controls */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex justify-between items-center">
                <span className="font-sans text-slate-500 dark:text-slate-400">Total Rows</span>
                <span className="text-lg font-bold">{rows.length}</span>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex justify-between items-center">
                <span className="font-sans text-slate-500 dark:text-slate-400">Good</span>
                <span className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                  {goodCount}
                </span>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex justify-between items-center">
                <span className="font-sans text-slate-500 dark:text-slate-400">Issues</span>
                <span className="text-lg font-bold text-amber-600 dark:text-amber-400">
                  {issueCount}
                </span>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex justify-between items-center">
                <span className="font-sans text-slate-500 dark:text-slate-400">Selected</span>
                <span className="text-lg font-bold text-sky-600 dark:text-sky-400">
                  {selectedIds.size}
                </span>
              </div>
            </div>

            {/* Excel Action Toolbar */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  lang === 'bn'
                    ? 'ইমেইল, Status বা নোট খুঁজুন...'
                    : 'Search email, status, or notes...'
                }
                className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canEdit && (
                <>
                  <input
                    ref={csvUploadRef}
                    type="file"
                    accept=".csv,.txt,.tsv"
                    onChange={(e) => void handleCsvFileSelected(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={handleAddEmptyRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? '+ সারি যোগ' : '+ Add Row'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPasteModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-amber-500" />
                    <span>{lang === 'bn' ? 'Excel পেস্ট' : 'Paste Excel'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => csvUploadRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5 text-emerald-500" />
                    <span>CSV</span>
                  </button>
                </>
              )}

              {canCheck &&
                (bgJob?.status === 'running' || bgJob?.status === 'waiting_captcha' ? (
                  <button
                    type="button"
                    disabled={stoppingJob}
                    onClick={() => void handleStopBackgroundCheck()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Square className="w-3 h-3" />
                    <span>
                      Stop ({bgJob.done}/{bgJob.total})
                    </span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {bgJob && bgJob.done < bgJob.total && (
                        <button
                          type="button"
                          onClick={() => void handleRunSheetAutoCheck('resume')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>
                            {lang === 'bn'
                              ? `আগের জায়গা থেকে চালু (${bgJob.done}/${bgJob.total} · ${bgJob.remainingCount ?? bgJob.total - bgJob.done} বাকি)`
                              : `Resume (${bgJob.done}/${bgJob.total} — ${bgJob.remainingCount ?? bgJob.total - bgJob.done} left)`}
                          </span>
                        </button>
                      )}
                    {problemStats.captcha_verify > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleRunSheetAutoCheck('retry_captcha')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500 whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>
                          {lang === 'bn'
                            ? `Retry CAPTCHA (${problemStats.captcha_verify})`
                            : `Retry CAPTCHA (${problemStats.captcha_verify})`}
                        </span>
                      </button>
                    )}
                    {issueCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleRunSheetAutoCheck('retry_failed')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>
                          {lang === 'bn'
                            ? `Retry Failed (${issueCount})`
                            : `Retry Failed (${issueCount})`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={rows.length === 0}
                      onClick={() => void handleRunSheetAutoCheck('all')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap"
                    >
                      <MailCheck className="w-3.5 h-3.5" />
                      <span>
                        {selectedIds.size > 0
                          ? `Auto-Check Selected (${selectedIds.size})`
                          : lang === 'bn'
                          ? 'সব Gmail অটো-চেক'
                          : 'Auto-Check Gmail'}
                      </span>
                    </button>
                  </div>
                ))}

              <button
                type="button"
                disabled={filteredRows.length === 0}
                onClick={() => handleCopyExcel(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 hover:bg-emerald-500/20 disabled:opacity-40 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Excel</span>
              </button>

              <button
                type="button"
                disabled={filteredRows.length === 0}
                onClick={() => handleCopyExcel(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Status</span>
              </button>

              <button
                type="button"
                disabled={rows.length === 0}
                onClick={() => void handleDownloadCsv()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>

              {canEdit && selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleDeleteSelectedRows}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-red-500/10 text-red-600 dark:text-red-300 border border-red-500/25 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete ({selectedIds.size})</span>
                </button>
              )}

              {canEdit && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveRowsToServer(rows)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    dirty
                      ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {saving ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : dirty ? (
                    <Save className="w-3.5 h-3.5" />
                  ) : (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  )}
                  <span>{dirty ? (lang === 'bn' ? 'সেভ করুন*' : 'Save Changes*') : 'Saved'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Automation Options (CAPTCHA + PW Update + 2FA Setup + Real Problem Filter) */}
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col gap-2.5 text-xs">
            {canCheck && (
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5">
                  <button
                    type="button"
                    disabled={bgJob?.status === 'running' || bgJob?.status === 'waiting_captcha'}
                    onClick={() => setCheckMode('check_only')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                      checkMode === 'check_only'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {lang === 'bn' ? 'শুধু চেক' : 'Verify Only'}
                  </button>
                  <button
                    type="button"
                    disabled={bgJob?.status === 'running' || bgJob?.status === 'waiting_captcha'}
                    onClick={() => setCheckMode('check_and_update')}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                      checkMode === 'check_and_update'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {lang === 'bn'
                      ? 'CAPTCHA ফিল + PW ও 2FA আপডেট'
                      : 'CAPTCHA Fill + Update PW & 2FA'}
                  </button>
                </div>

                {/* Speed / Parallel Worker Selector */}
                <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5">
                  <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    {lang === 'bn' ? 'স্পিড' : 'Speed'}
                  </span>
                  {(
                    [
                      { value: 1, label: '1x Safe' },
                      { value: 2, label: '2x Fast' },
                      { value: 3, label: '3x Turbo' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={bgJob?.status === 'running' || bgJob?.status === 'waiting_captcha'}
                      onClick={() => setConcurrency(opt.value)}
                      className={`px-2 py-1 rounded text-[11px] font-mono font-semibold transition-colors disabled:opacity-50 ${
                        concurrency === opt.value
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Fast Skip vs Manual Prompt on CAPTCHA */}
                <button
                  type="button"
                  disabled={bgJob?.status === 'running' || bgJob?.status === 'waiting_captcha'}
                  onClick={() => setFastSkipCaptcha((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                    fastSkipCaptcha
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-amber-500/40'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>
                    {fastSkipCaptcha
                      ? lang === 'bn'
                        ? 'CAPTCHA এলে সাথে সাথে রিপোর্ট (No Wait)'
                        : 'Fast Skip CAPTCHA (No Wait)'
                      : lang === 'bn'
                      ? 'ম্যানুয়াল CAPTCHA প্রম্পট'
                      : 'Manual CAPTCHA Prompt'}
                  </span>
                </button>

                {checkMode === 'check_and_update' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={autoGenerateNewPassword}
                        onChange={(e) => setAutoGenerateNewPassword(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-700"
                      />
                      <span>
                        {lang === 'bn' ? 'অটো নতুন পাসওয়ার্ড' : 'Auto-Generate New PW'}
                      </span>
                    </label>
                    {!autoGenerateNewPassword && (
                      <input
                        type="password"
                        value={customNewPassword}
                        onChange={(e) => setCustomNewPassword(e.target.value)}
                        placeholder={
                          lang === 'bn'
                            ? 'সব অ্যাকাউন্টের নতুন পাসওয়ার্ড (ঐচ্ছিক)...'
                            : 'Custom new password (optional)...'
                        }
                        className="px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] w-56"
                      />
                    )}
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={autoSetup2fa}
                        onChange={(e) => setAutoSetup2fa(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-700"
                      />
                      <span>
                        {lang === 'bn'
                          ? 'অটো 2FA Authenticator সেটআপ'
                          : 'Auto-Setup 2FA (TOTP)'}
                      </span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* 100% Real Problem Filter Breakdown */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${rows.length})`, tone: 'slate' },
                  { id: 'good', label: `Good (${problemStats.good})`, tone: 'emerald' },
                  { id: 'wrong_pw', label: `Wrong PW (${problemStats.wrong_pw})`, tone: 'red' },
                  {
                    id: 'twofa_issue',
                    label: `2FA / Update Blocked (${problemStats.twofa_issue})`,
                    tone: 'amber',
                  },
                  {
                    id: 'captcha_verify',
                    label: `CAPTCHA / Phone (${problemStats.captcha_verify})`,
                    tone: 'amber',
                  },
                  {
                    id: 'disabled_error',
                    label: `Disabled / Bad / Error (${problemStats.disabled_error})`,
                    tone: 'red',
                  },
                  { id: 'untested', label: `Untested (${problemStats.untested})`, tone: 'slate' },
                ] as const
              ).map((tab) => {
                const active = problemFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setProblemFilter(tab.id)}
                    className={`px-2 py-1 rounded-md border font-mono text-[11px] transition-colors ${
                      active
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100 font-semibold'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-amber-500/40'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Background Worker Status Banner */}
          {(bgJob?.status === 'running' || bgJob?.status === 'waiting_captcha') && (
            <div className="px-4 py-2.5 border-b border-amber-500/30 bg-amber-500/10 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300 min-w-0">
                  <Activity className="w-4 h-4 animate-pulse shrink-0" />
                  <span className="truncate">
                    Worker {bgJob.concurrency || concurrency}x (
                    {bgJob.checkMode === 'check_and_update' ? 'CAPTCHA + PW + 2FA' : 'Verify'}):{' '}
                    {bgJob.activeEmails && bgJob.activeEmails.length > 0
                      ? bgJob.activeEmails.join(', ')
                      : bgJob.currentEmail}{' '}
                    — {bgJob.currentStage}
                  </span>
                </div>
                <span className="font-mono tabular-nums font-semibold shrink-0">
                  {bgJob.done} / {bgJob.total} (
                  {Math.round((bgJob.done / Math.max(1, bgJob.total)) * 100)}%)
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-amber-500/20 overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.round((bgJob.done / Math.max(1, bgJob.total)) * 100))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Compact Completion Summary Bar */}
          {bgJob?.status === 'completed' && bgJob.done > 0 && (
            <div className="px-4 py-2.5 border-b border-emerald-500/30 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
                <Check className="w-4 h-4 shrink-0" />
                <span>
                  {lang === 'bn'
                    ? `চেক সম্পন্ন (${bgJob.done}/${bgJob.total}) · Good: ${goodCount} · Issue: ${issueCount}`
                    : `Check complete (${bgJob.done}/${bgJob.total}) · Good: ${goodCount} · Issues: ${issueCount}`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyExcel(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-semibold"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadCsv()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white font-semibold"
                >
                  <Download className="w-3 h-3" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>
          )}

          {/* Interactive CAPTCHA Prompt Card when Google shows a CAPTCHA */}
          {bgJob?.status === 'waiting_captcha' && bgJob.pendingCaptcha && (
            <div className="p-4 border-b border-sky-500/40 bg-sky-500/10 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-sky-900 dark:text-sky-200">
                  <ShieldCheck className="w-4 h-4 text-sky-500 shrink-0" />
                  <span>
                    {lang === 'bn'
                      ? `Google CAPTCHA এসেছে: ${bgJob.pendingCaptcha.email}`
                      : `Google CAPTCHA Challenge: ${bgJob.pendingCaptcha.email}`}
                  </span>
                  {(bgJob.captchaQueueCount || 0) > 0 && (
                    <span className="px-2 py-0.5 rounded bg-sky-600 text-white text-[11px] font-mono">
                      +{bgJob.captchaQueueCount} queued
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-mono text-sky-700 dark:text-sky-300">
                  {bgJob.done + 1} / {bgJob.total}
                </span>
              </div>
              <p
                className={`text-xs ${
                  /incorrect|retry|wrong|again|try/i.test(bgJob.pendingCaptcha.promptText)
                    ? 'font-semibold text-red-600 dark:text-red-400'
                    : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                {bgJob.pendingCaptcha.promptText}
              </p>
              <div className="flex flex-wrap items-start gap-4">
                {bgJob.pendingCaptcha.imageBase64?.startsWith('data:image/png;base64,') ? (
                  <img
                    src={bgJob.pendingCaptcha.imageBase64}
                    alt="Google CAPTCHA Challenge"
                    className="max-w-[340px] max-h-48 rounded-lg border border-slate-300 dark:border-slate-700 bg-white object-contain"
                  />
                ) : (
                  <div className="px-4 py-3 rounded-lg border border-dashed border-sky-400 bg-white/70 dark:bg-slate-900/60 text-xs text-slate-600 dark:text-slate-300">
                    {lang === 'bn'
                      ? 'ছবি লোড হয়নি — Refresh Image চাপুন অথবা Skip করুন।'
                      : 'Image not available — click Refresh Image or Skip.'}
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSubmitCaptcha('submit');
                  }}
                  className="flex-1 min-w-[240px] space-y-2.5"
                >
                  <input
                    ref={captchaInputRef}
                    type="text"
                    autoFocus
                    value={captchaInput}
                    onChange={(e) => setCaptchaInput(e.target.value)}
                    placeholder={
                      lang === 'bn'
                        ? 'ছবির লেখাটি এখানে লিখুন (Enter চাপুন)...'
                        : 'Type the CAPTCHA text shown in image (press Enter)...'
                    }
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-sm focus:border-amber-500 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={submittingCaptcha || !captchaInput.trim()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {lang === 'bn'
                          ? 'CAPTCHA সাবমিট ও PW/2FA চালান'
                          : 'Submit CAPTCHA & Continue'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={submittingCaptcha}
                      onClick={() => void handleSubmitCaptcha('refresh')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${submittingCaptcha ? 'animate-spin' : ''}`} />
                      <span>{lang === 'bn' ? 'ছবি রিফ্রেশ' : 'Refresh Image'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={submittingCaptcha}
                      onClick={() => void handleSubmitCaptcha('skip')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700 disabled:opacity-50"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                      <span>{lang === 'bn' ? 'এই একাউন্ট স্কিপ করুন' : 'Skip Account'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Spreadsheet Grid */}
          {filteredRows.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn'
                ? 'এই ফিল্টার বা শীটে কোনো সারি পাওয়া যায়নি।'
                : 'No rows match the current filter or this sheet is empty.'}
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
                        aria-label="Select all rows"
                        className="rounded border-slate-300 dark:border-slate-700 cursor-pointer"
                      />
                    </th>
                    <th className="px-2 py-2.5 w-10 border-r border-slate-200 dark:border-slate-800">
                      #
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[210px] border-r border-slate-200 dark:border-slate-800">
                      Email
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[140px] border-r border-slate-200 dark:border-slate-800">
                      Password
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[170px] border-r border-slate-200 dark:border-slate-800">
                      Recovery Mail
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[200px] border-r border-slate-200 dark:border-slate-800">
                      2FA Secret / Live Code
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[140px] border-r border-slate-200 dark:border-slate-800">
                      App Password
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[190px] border-r border-slate-200 dark:border-slate-800">
                      Status
                    </th>
                    <th className="px-2.5 py-2.5 min-w-[180px]">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {paginatedRows.map((row, idx) => {
                    const globalIdx = (safePage - 1) * pageSize + idx;
                    const checked = selectedIds.has(row.id);
                    const revealed = revealedIds.has(row.id);
                    const totp = visibleTotps[row.id];
                    const isChecking =
                      (bgJob?.status === 'running' || bgJob?.status === 'waiting_captcha') &&
                      (bgJob.currentRowId === row.id ||
                        Boolean(bgJob.activeEmails?.includes(row.email)));

                    return (
                      <tr
                        key={row.id}
                        className={`${
                          isChecking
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
                            onChange={() =>
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(row.id)) next.delete(row.id);
                                else next.add(row.id);
                                return next;
                              })
                            }
                            className="rounded border-slate-300 dark:border-slate-700"
                          />
                        </td>
                        <td className="px-2 py-1.5 font-mono tabular-nums text-slate-500 border-r border-slate-200 dark:border-slate-800">
                          {globalIdx + 1}
                        </td>
                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              readOnly={!canEdit}
                              value={row.email}
                              onChange={(e) => updateCell(row.id, 'email', e.target.value)}
                              className="w-full px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-amber-500"
                            />
                            {row.email && (
                              <button
                                type="button"
                                onClick={() => copyToClipboard(row.email, 'Email')}
                                className="p-0.5 text-slate-400 hover:text-amber-500 shrink-0"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <input
                              type={revealed ? 'text' : 'password'}
                              readOnly={!canEdit}
                              value={row.password}
                              onChange={(e) => updateCell(row.id, 'password', e.target.value)}
                              className="w-full px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-amber-500"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(row.id)) next.delete(row.id);
                                  else next.add(row.id);
                                  return next;
                                })
                              }
                              className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
                            >
                              {revealed ? (
                                <EyeOff className="w-3 h-3" />
                              ) : (
                                <Eye className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <input
                            type="text"
                            readOnly={!canEdit}
                            value={row.recoveryEmail}
                            onChange={(e) => updateCell(row.id, 'recoveryEmail', e.target.value)}
                            className="w-full px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </td>
                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <input
                              type={revealed ? 'text' : 'password'}
                              readOnly={!canEdit}
                              value={row.totpSecret}
                              onChange={(e) => updateCell(row.id, 'totpSecret', e.target.value)}
                              placeholder="2FA Key"
                              className="w-24 px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-amber-500"
                            />
                            {totp && (
                              <button
                                type="button"
                                onClick={() => copyToClipboard(totp.code, '2FA Code')}
                                className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono font-bold text-[11px] text-amber-600 dark:text-amber-400 whitespace-nowrap"
                              >
                                {totp.code.slice(0, 3)} {totp.code.slice(3)} ({totp.secondsRemaining}s)
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <input
                            type={revealed ? 'text' : 'password'}
                            readOnly={!canEdit}
                            value={row.appPassword}
                            onChange={(e) => updateCell(row.id, 'appPassword', e.target.value)}
                            className="w-full px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </td>
                        <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                          <input
                            type="text"
                            list="excel-status-presets"
                            readOnly={!canEdit}
                            value={isChecking ? 'CHECKING LIVE...' : row.status}
                            onChange={(e) => updateCell(row.id, 'status', e.target.value)}
                            placeholder="Status..."
                            className={`w-full px-2 py-1 rounded border font-mono text-[11px] font-bold uppercase focus:outline-none ${getStatusBadgeStyle(
                              isChecking ? 'CHECKING' : row.status
                            )}`}
                          />
                        </td>
                        <td className="p-1">
                          <input
                            type="text"
                            readOnly={!canEdit}
                            value={row.notes}
                            onChange={(e) => updateCell(row.id, 'notes', e.target.value)}
                            placeholder="Notes..."
                            className="w-full px-1.5 py-1 rounded bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-950 text-xs focus:outline-none focus:ring-1 focus:ring-amber-500"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <datalist id="excel-status-presets">
                {EXCEL_STATUS_PRESETS.map((preset) => (
                  <option key={preset} value={preset} />
                ))}
              </datalist>
            </div>
          )}

          {/* Pagination Footer */}
          {filteredRows.length > 0 && (
            <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                Showing {(safePage - 1) * pageSize + 1}–
                {Math.min(safePage * pageSize, filteredRows.length)} of {filteredRows.length}
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value) as 50 | 100 | 200);
                    setCurrentPage(1);
                  }}
                  className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono"
                >
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                  <option value={200}>200 / page</option>
                </select>
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <span className="font-mono tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
          </>
        )}
      </main>

      {/* Paste Excel / CSV Modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {lang === 'bn' ? 'Excel / CSV সারি পেস্ট করুন' : 'Paste Excel / CSV Rows'}
              </h3>
              <button type="button" onClick={() => setShowPasteModal(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Format: <span className="font-mono">email, password, recovery_email, 2fa_secret, app_password, status, notes</span> (Excel থেকে সরাসরি Copy করে এখানে Paste করুন)
            </p>
            <textarea
              rows={8}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={`user1@gmail.com\tPass123\trec@gmail.com\tJBSWY3DPEHPK3PXP`}
              className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleAppendParsedRows(pasteText)}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
              >
                {lang === 'bn' ? 'শীটে যোগ ও সেভ করুন' : 'Append & Save Rows'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
