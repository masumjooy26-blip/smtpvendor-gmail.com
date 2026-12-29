import {
  AlertTriangle,
  AtSign,
  CheckCheck,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderOpen,
  FolderSync,
  HardDrive,
  Inbox,
  Key,
  Layers,
  MailCheck,
  Pause,
  Play,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  User,
  Users,
  X,
  Zap,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CustomSheetRow, Lang } from '../types';
import { authFetch, downloadProtectedFile } from '../utils/authFetch';
import {
  clearStoredDesktopDirHandle,
  getStoredDesktopDirHandle,
  isDirectoryPickerSupported,
  isInCrossOriginSubframe,
  pickDesktopReportsFolder,
  triggerBrowserTextDownload,
  writeReportsToLinkedDesktopFolder,
} from '../utils/desktopReportSave';
import { LiveReliabilityDashboard } from './LiveReliabilityDashboard';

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

export interface ReportFile {
  filename: string;
  size: number;
  updated_at: string;
  download_url: string;
}

interface SmtpResultRow {
  status: 'VALID' | 'FAIL';
  host: string;
  username: string;
  port: number | string;
  solution: string;
  raw: string;
}

interface ImapLogRow {
  status: 'OK' | 'FAIL';
  account: string;
  server: string;
  found: number;
  detail: string;
  raw: string;
}

interface ExtractedContactRow {
  idx: number;
  email: string;
  name: string;
  domain: string;
}

interface PersistentJobMeta {
  state: 'IDLE' | 'RUNNING' | 'PAUSED_OFFLINE' | 'STOPPED' | 'COMPLETED';
  networkOnline: boolean;
  retryInSec: number;
  pending: number;
  sessionLog: string[];
  outputFiles: string[];
}

interface Props {
  lang: Lang;
  mode: 'dashboard' | 'sheet';
  sheetId?: string;
  sheetToken?: string | null;
  allowCheck?: boolean;
  allowEdit?: boolean;
  sheetRows?: CustomSheetRow[];
  onAppendRowsToSheet?: (newRows: CustomSheetRow[]) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

type MainTab = 'smtp' | 'imap' | 'reports' | 'reliability';
type ImapSubView = 'live' | 'vault';

function resolveInitialMainTab(): MainTab {
  const saved = localStorage.getItem('mhit_activeTab');
  if (saved === 'smtp' || saved === 'imap' || saved === 'reports' || saved === 'reliability') return saved;
  if (saved === 'extractor' || saved === 'accounts' || saved === 'records') return 'imap';
  return 'smtp';
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const MhItSuitePanel: React.FC<Props> = ({
  lang,
  mode,
  sheetId,
  sheetToken,
  allowCheck = true,
  allowEdit = true,
  sheetRows = [],
  onAppendRowsToSheet,
  onNotify,
}) => {
  // Original 3-Tab Structure: Bulk SMTP Checker | IMAP Contact Extractor | Desktop Reports
  const [activeTab, setActiveTab] = useState<MainTab>(resolveInitialMainTab);

  // Sub-view strictly inside IMAP Contact Extractor tab
  const [imapSubView, setImapSubView] = useState<ImapSubView>(() => {
    const saved = localStorage.getItem('mhit_imapSubView');
    if (saved === 'live' || saved === 'vault') return saved;
    return 'live';
  });

  // Enterprise Data Vault & Reports States (isolated inside IMAP Contact Extractor + Desktop Reports)
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [records, setRecords] = useState<ExtractedRecord[]>([]);
  const [reports, setReports] = useState<ReportFile[]>([]);

  // Persistent Inputs (anti-data-loss across reloads/closes)
  const [rawTextImport, setRawTextImport] = useState<string>(() => {
    return localStorage.getItem('mhit_rawTextImport') || '';
  });

  const [searchQuery, setSearchQuery] = useState(() => localStorage.getItem('mhit_searchQuery') || '');
  const [domainFilter, setDomainFilter] = useState(() => localStorage.getItem('mhit_domainFilter') || '');
  const [recordsPage, setRecordsPage] = useState(1);
  const [mailboxScope, setMailboxScope] = useState<'All Mail' | 'INBOX Only' | 'Sent Mail'>(() => {
    const saved = localStorage.getItem('mhit_mailboxScope');
    if (saved === 'All Mail' || saved === 'INBOX Only' || saved === 'Sent Mail') return saved;
    return 'All Mail';
  });

  const [loading, setLoading] = useState(false);
  const [isAutoRunning, setIsAutoRunning] = useState<boolean>(() => {
    return localStorage.getItem('mhit_isAutoRunning') === 'true';
  });
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [copiedStatus, setCopiedStatus] = useState<string | null>(null);
  const [selectedRowId, setSelectedRowId] = useState<number | null>(null);

  // Bulk Contact Import Vault State
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);
  const [bulkDataText, setBulkDataText] = useState<string>(() => {
    return localStorage.getItem('mhit_bulkDataText') || '';
  });
  const [bulkSourceTag, setBulkSourceTag] = useState<string>(() => {
    return localStorage.getItem('mhit_bulkSourceTag') || 'My Uploaded Lead Sheet';
  });
  const [bulkImportLoading, setBulkImportLoading] = useState(false);
  const [bulkImportResult, setBulkImportResult] = useState<string | null>(null);

  // Live Data Inspector Modal States (triggered inside IMAP Contact Extractor)
  const [isLiveInspectorOpen, setIsLiveInspectorOpen] = useState(false);
  const [inspectorAccountFilter, setInspectorAccountFilter] = useState<string | null>(null);
  const [inspectorSearch, setInspectorSearch] = useState('');

  // 1-Click 2FA & Password Security Links Modal States (inside IMAP Contact Extractor)
  const [isSecurityLinksModalOpen, setIsSecurityLinksModalOpen] = useState(false);
  const [securityModalAccount, setSecurityModalAccount] = useState<Account | null>(null);
  const [testingLiveStatus, setTestingLiveStatus] = useState(false);
  const [autoDetectOnReturn, setAutoDetectOnReturn] = useState(false);
  const [liveTestResult, setLiveTestResult] = useState<{
    success: boolean;
    smtpOk: boolean;
    imapOk: boolean;
    detail: string;
  } | null>(null);

  // Desktop Reports Folder Linker
  const [linkedDesktopName, setLinkedDesktopName] = useState<string | null>(null);
  const [previewReport, setPreviewReport] = useState<{ filename: string; content: string } | null>(null);

  // Bulk SMTP Checker state (Tab 1) with persistent inputs and checkpoint resume
  const [smtpText, setSmtpText] = useState<string>(() => {
    return localStorage.getItem('mhit_smtpText') || '';
  });
  const [mailTo, setMailTo] = useState<string>(() => {
    return localStorage.getItem('mhit_mailTo') || 'yourmail@mail.com';
  });
  const [smtpWorkers, setSmtpWorkers] = useState<number>(() => {
    return Number(localStorage.getItem('mhit_smtpWorkers')) || 6;
  });
  const [smtpTimeout, setSmtpTimeout] = useState<number>(() => {
    return Number(localStorage.getItem('mhit_smtpTimeout')) || 12;
  });
  const [smtpRate, setSmtpRate] = useState(() => localStorage.getItem('mhit_smtpRate') || '0');
  const [smtpDryRun, setSmtpDryRun] = useState<boolean>(() => {
    return localStorage.getItem('mhit_smtpDryRun') !== 'false';
  });
  const [smtpRunning, setSmtpRunning] = useState(false);
  const [smtpProgress, setSmtpProgress] = useState<{ done: number; total: number; ok: number; fail: number }>(() => {
    const saved = localStorage.getItem('mhit_smtpProgress');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        // fallback
      }
    }
    return { done: 0, total: 0, ok: 0, fail: 0 };
  });
  const [smtpStatusText, setSmtpStatusText] = useState<string>(() => {
    return localStorage.getItem('mhit_smtpStatusText') || 'IDLE (Ready)';
  });
  const [smtpRows, setSmtpRows] = useState<SmtpResultRow[]>(() => {
    try {
      const s = localStorage.getItem('mhit_smtpRows');
      return s ? JSON.parse(s) : [];
    } catch {
      return [];
    }
  });
  const [validSmtpLines, setValidSmtpLines] = useState<string[]>(() => {
    try {
      const s = localStorage.getItem('mhit_validSmtpLines');
      return s ? JSON.parse(s) : [];
    } catch {
      return [];
    }
  });
  const smtpAbortRef = useRef<AbortController | null>(null);
  const smtpFileInputRef = useRef<HTMLInputElement | null>(null);

  // IMAP Live Stream & Raw Text Extractor state (Tab 2) with persistent inputs & checkpoint resume
  const [imapAccountsText, setImapAccountsText] = useState<string>(() => {
    return localStorage.getItem('mhit_imapAccountsText') || '';
  });
  const [imapFolderMode, setImapFolderMode] = useState<'BOTH' | 'INBOX' | 'SENT'>(() => {
    const saved = localStorage.getItem('mhit_imapFolderMode');
    if (saved === 'BOTH' || saved === 'INBOX' || saved === 'SENT') return saved;
    return 'BOTH';
  });
  const [imapMaxMsgs, setImapMaxMsgs] = useState<number>(() => {
    return Number(localStorage.getItem('mhit_imapMaxMsgs')) || 10000;
  });
  const [imapWorkers, setImapWorkers] = useState<number>(() => {
    return Number(localStorage.getItem('mhit_imapWorkers')) || 6;
  });
  const [extDomainFilter, setExtDomainFilter] = useState(() => localStorage.getItem('mhit_extDomainFilter') || '');
  const [extLowercase, setExtLowercase] = useState(true);
  const [extAutosave, setExtAutosave] = useState(true);
  const [imapRunning, setImapRunning] = useState(false);
  const [extProgress, setExtProgress] = useState<{ done: number; total: number; imapOk: number; imapFail: number }>(() => {
    try {
      const s = localStorage.getItem('mhit_extProgress');
      return s ? JSON.parse(s) : { done: 0, total: 0, imapOk: 0, imapFail: 0 };
    } catch {
      return { done: 0, total: 0, imapOk: 0, imapFail: 0 };
    }
  });
  const [imapLogs, setImapLogs] = useState<ImapLogRow[]>(() => {
    try {
      const s = localStorage.getItem('mhit_imapLogs');
      return s ? JSON.parse(s) : [];
    } catch {
      return [];
    }
  });
  const [extractedContacts, setExtractedContacts] = useState<ExtractedContactRow[]>(() => {
    try {
      const s = localStorage.getItem('mhit_extractedContacts');
      return s ? JSON.parse(s) : [];
    } catch {
      return [];
    }
  });

  // Raw Text Contact Extractor states (within IMAP Contact Extractor tab)
  const [rawExtractText, setRawExtractText] = useState<string>(() => {
    return localStorage.getItem('mhit_rawExtractText') || '';
  });
  const [textExtractLoading, setTextExtractLoading] = useState(false);
  const [extractedPhones, setExtractedPhones] = useState<string[]>([]);

  const imapAbortRef = useRef<AbortController | null>(null);
  const imapFileInputRef = useRef<HTMLInputElement | null>(null);
  const rawExtractFileRef = useRef<HTMLInputElement | null>(null);

  const [persistentSmtpMeta, setPersistentSmtpMeta] = useState<PersistentJobMeta>({
    state: 'IDLE',
    networkOnline: true,
    retryInSec: 0,
    pending: 0,
    sessionLog: [],
    outputFiles: [],
  });
  const [persistentImapMeta, setPersistentImapMeta] = useState<PersistentJobMeta>({
    state: 'IDLE',
    networkOnline: true,
    retryInSec: 0,
    pending: 0,
    sessionLog: [],
    outputFiles: [],
  });
  const [scanningFolder, setScanningFolder] = useState(false);

  const autoRunTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const extractInFlightRef = useRef(false);
  const checkpointsHydratedRef = useRef(false);

  // Persist inputs to localStorage
  useEffect(() => {
    localStorage.setItem('mhit_activeTab', activeTab);
  }, [activeTab]);

  useEffect(() => {
    localStorage.setItem('mhit_imapSubView', imapSubView);
  }, [imapSubView]);

  useEffect(() => {
    localStorage.setItem('mhit_rawTextImport', rawTextImport);
  }, [rawTextImport]);

  useEffect(() => {
    localStorage.setItem('mhit_mailboxScope', mailboxScope);
  }, [mailboxScope]);

  useEffect(() => {
    localStorage.setItem('mhit_bulkDataText', bulkDataText);
  }, [bulkDataText]);

  useEffect(() => {
    localStorage.setItem('mhit_bulkSourceTag', bulkSourceTag);
  }, [bulkSourceTag]);

  useEffect(() => {
    localStorage.setItem('mhit_smtpText', smtpText);
  }, [smtpText]);

  useEffect(() => {
    localStorage.setItem('mhit_mailTo', mailTo);
  }, [mailTo]);

  useEffect(() => {
    localStorage.setItem('mhit_smtpWorkers', String(smtpWorkers));
  }, [smtpWorkers]);

  useEffect(() => {
    localStorage.setItem('mhit_smtpTimeout', String(smtpTimeout));
  }, [smtpTimeout]);

  useEffect(() => {
    localStorage.setItem('mhit_smtpDryRun', String(smtpDryRun));
  }, [smtpDryRun]);

  useEffect(() => {
    localStorage.setItem('mhit_imapAccountsText', imapAccountsText);
  }, [imapAccountsText]);

  useEffect(() => {
    localStorage.setItem('mhit_imapFolderMode', imapFolderMode);
  }, [imapFolderMode]);

  useEffect(() => {
    localStorage.setItem('mhit_imapMaxMsgs', String(imapMaxMsgs));
  }, [imapMaxMsgs]);

  useEffect(() => {
    localStorage.setItem('mhit_searchQuery', searchQuery);
    setRecordsPage(1);
  }, [searchQuery]);

  useEffect(() => {
    localStorage.setItem('mhit_domainFilter', domainFilter);
    setRecordsPage(1);
  }, [domainFilter]);

  useEffect(() => {
    localStorage.setItem('mhit_isAutoRunning', String(isAutoRunning));
  }, [isAutoRunning]);

  useEffect(() => {
    localStorage.setItem('mhit_smtpRate', smtpRate);
  }, [smtpRate]);

  useEffect(() => {
    localStorage.setItem('mhit_smtpStatusText', smtpStatusText);
  }, [smtpStatusText]);

  useEffect(() => {
    localStorage.setItem('mhit_smtpRows', JSON.stringify(smtpRows.slice(0, 300)));
  }, [smtpRows]);

  useEffect(() => {
    localStorage.setItem('mhit_validSmtpLines', JSON.stringify(validSmtpLines.slice(0, 5000)));
  }, [validSmtpLines]);

  useEffect(() => {
    localStorage.setItem('mhit_imapWorkers', String(imapWorkers));
  }, [imapWorkers]);

  useEffect(() => {
    localStorage.setItem('mhit_extDomainFilter', extDomainFilter);
  }, [extDomainFilter]);

  useEffect(() => {
    localStorage.setItem('mhit_rawExtractText', rawExtractText);
  }, [rawExtractText]);

  useEffect(() => {
    if (extProgress.total > 0) {
      localStorage.setItem('mhit_extProgress', JSON.stringify(extProgress));
    }
  }, [extProgress]);

  useEffect(() => {
    localStorage.setItem('mhit_imapLogs', JSON.stringify(imapLogs.slice(0, 200)));
  }, [imapLogs]);

  useEffect(() => {
    localStorage.setItem('mhit_extractedContacts', JSON.stringify(extractedContacts.slice(0, 1000)));
  }, [extractedContacts]);

  useEffect(() => {
    if (smtpProgress.total > 0) {
      localStorage.setItem('mhit_smtpProgress', JSON.stringify(smtpProgress));
    }
  }, [smtpProgress]);

  // Universal Authenticated Fetch Helper (uses authFetch in dashboard mode, sheetToken in sheet mode)
  const safeFetchJson = useCallback(
    async (url: string, options?: RequestInit) => {
      try {
        const headers = new Headers(options?.headers || {});
        if (!headers.has('Content-Type') && !(options?.body instanceof FormData)) {
          headers.set('Content-Type', 'application/json');
        }
        let res: Response;
        if (mode === 'sheet' && sheetToken) {
          if (!headers.has('Authorization')) {
            headers.set('Authorization', `Bearer ${sheetToken}`);
          }
          res = await fetch(url, { ...options, headers });
        } else {
          res = await authFetch(url, { ...options, headers });
        }
        if (!res.ok) {
          throw new Error(`HTTP error ${res.status}`);
        }
        return await res.json();
      } catch (err) {
        console.warn(`Fetch warning for ${url}:`, err);
        return null;
      }
    },
    [mode, sheetToken]
  );

  // Fetch Vault + Reports Data
  const fetchData = useCallback(async () => {
    if (mode === 'sheet' && sheetId) {
      const sheetRep = await safeFetchJson(`/api/sheets/public/${sheetId}/mh-it/reports`);
      if (sheetRep && Array.isArray(sheetRep.files)) {
        setReports(
          sheetRep.files.map((f: { filename: string; size: number; createdAt?: string; updated_at?: string }) => ({
            filename: f.filename,
            size: f.size,
            updated_at: f.createdAt || f.updated_at || new Date().toISOString(),
            download_url: `/api/sheets/public/${sheetId}/mh-it/reports/${encodeURIComponent(f.filename)}?download=1`,
          }))
        );
      }
      return;
    }

    const [accountsRes, recordsRes, reportsRes] = await Promise.all([
      safeFetchJson('/api/vault/accounts'),
      safeFetchJson('/api/vault/records'),
      safeFetchJson('/api/vault/reports'),
    ]);

    if (Array.isArray(accountsRes)) setAccounts(accountsRes);
    if (Array.isArray(recordsRes)) setRecords(recordsRes);
    if (Array.isArray(reportsRes)) setReports(reportsRes);

    // Hydrate server-side checkpoints once if localStorage is empty
    if (!checkpointsHydratedRef.current) {
      checkpointsHydratedRef.current = true;
      const cp = await safeFetchJson('/api/vault/checkpoints');
      if (cp?.smtpJob && !localStorage.getItem('mhit_smtpText') && cp.smtpJob.rawText) {
        setSmtpText(cp.smtpJob.rawText);
        setSmtpProgress({
          done: cp.smtpJob.done || 0,
          total: cp.smtpJob.total || 0,
          ok: cp.smtpJob.ok || 0,
          fail: cp.smtpJob.fail || 0,
        });
        if (Array.isArray(cp.smtpJob.recentRows)) setSmtpRows(cp.smtpJob.recentRows);
        if (Array.isArray(cp.smtpJob.validLines)) setValidSmtpLines(cp.smtpJob.validLines);
        if (cp.smtpJob.statusText) setSmtpStatusText(cp.smtpJob.statusText);
      }
      if (cp?.imapStreamJob && !localStorage.getItem('mhit_imapAccountsText') && cp.imapStreamJob.rawText) {
        setImapAccountsText(cp.imapStreamJob.rawText);
        setExtProgress({
          done: cp.imapStreamJob.done || 0,
          total: cp.imapStreamJob.total || 0,
          imapOk: cp.imapStreamJob.okAccs || 0,
          imapFail: cp.imapStreamJob.failAccs || 0,
        });
        if (Array.isArray(cp.imapStreamJob.logs)) setImapLogs(cp.imapStreamJob.logs);
      }
    }
  }, [mode, safeFetchJson, sheetId]);

  const syncPersistentJobsStatus = useCallback(async () => {
    if (mode !== 'dashboard') return;
    const data = await safeFetchJson('/api/mh-it/jobs/status');
    if (!data || typeof data !== 'object') return;

    if (data.smtp) {
      const s = data.smtp;
      setPersistentSmtpMeta({
        state: s.state || 'IDLE',
        networkOnline: s.networkOnline !== false,
        retryInSec: Number(s.retryInSec || 0),
        pending: Number(s.pending || 0),
        sessionLog: Array.isArray(s.sessionLog) ? s.sessionLog : [],
        outputFiles: Array.isArray(s.outputFiles) ? s.outputFiles : [],
      });
      const activeSmtp = s.state === 'RUNNING' || s.state === 'PAUSED_OFFLINE';
      setSmtpRunning(activeSmtp);
      if (s.total > 0 || s.state !== 'IDLE') {
        setSmtpProgress({
          done: Number(s.done || 0),
          total: Number(s.total || 0),
          ok: Number(s.ok || 0),
          fail: Number(s.fail || 0),
        });
        if (s.statusMessage) setSmtpStatusText(String(s.statusMessage));
        if (Array.isArray(s.recentRows)) setSmtpRows(s.recentRows);
        if (Array.isArray(s.validRawLines)) setValidSmtpLines(s.validRawLines);
      }
    }

    if (data.imap) {
      const im = data.imap;
      setPersistentImapMeta({
        state: im.state || 'IDLE',
        networkOnline: im.networkOnline !== false,
        retryInSec: Number(im.retryInSec || 0),
        pending: Number(im.pending || 0),
        sessionLog: Array.isArray(im.sessionLog) ? im.sessionLog : [],
        outputFiles: Array.isArray(im.outputFiles) ? im.outputFiles : [],
      });
      const activeImap = im.state === 'RUNNING' || im.state === 'PAUSED_OFFLINE';
      setImapRunning(activeImap);
      if (im.total > 0 || im.state !== 'IDLE') {
        setExtProgress({
          done: Number(im.done || 0),
          total: Number(im.total || 0),
          imapOk: Number(im.okAccs || 0),
          imapFail: Number(im.failAccs || 0),
        });
        if (Array.isArray(im.recentLogs)) setImapLogs(im.recentLogs);
        if (Array.isArray(im.contacts)) setExtractedContacts(im.contacts);
      }
    }
  }, [mode, safeFetchJson]);

  useEffect(() => {
    void fetchData();
    void syncPersistentJobsStatus();
    const interval = setInterval(() => void fetchData(), 4500);
    return () => clearInterval(interval);
  }, [fetchData, syncPersistentJobsStatus]);

  useEffect(() => {
    if (mode !== 'dashboard') return;
    const isAnyActive =
      smtpRunning ||
      imapRunning ||
      persistentSmtpMeta.state === 'RUNNING' ||
      persistentSmtpMeta.state === 'PAUSED_OFFLINE' ||
      persistentImapMeta.state === 'RUNNING' ||
      persistentImapMeta.state === 'PAUSED_OFFLINE';
    if (!isAnyActive) return;
    const timer = setInterval(() => {
      void syncPersistentJobsStatus();
    }, 1200);
    return () => clearInterval(timer);
  }, [
    mode,
    smtpRunning,
    imapRunning,
    persistentSmtpMeta.state,
    persistentImapMeta.state,
    syncPersistentJobsStatus,
  ]);

  // Check linked Desktop Folder handle on mount
  useEffect(() => {
    (async () => {
      const handle = await getStoredDesktopDirHandle();
      if (handle) setLinkedDesktopName(handle.name);
    })();
  }, []);

  const handleLinkDesktop = async () => {
    if (isInCrossOriginSubframe()) {
      setActiveTab('reports');
      if (mode !== 'sheet') {
        const res = await safeFetchJson('/api/mh-it/reports/open-desktop-folder', { method: 'POST' });
        if (res?.opened) {
          onNotify(
            lang === 'bn'
              ? 'Desktop ফোল্ডার খোলা হয়েছে এবং Desktop Reports ট্যাবে নেওয়া হয়েছে।'
              : 'Opened MH_it_Reports folder on desktop and switched to Desktop Reports tab.',
            'info'
          );
          return;
        }
      }
      onNotify(
        lang === 'bn'
          ? 'প্রিভিউ ফ্রেমে সরাসরি ফোল্ডার পিকার ব্লক থাকে; সব রিপোর্ট Desktop Reports ট্যাবে সংরক্ষিত আছে (১-ক্লিকে ডাউনলোড করুন)।'
          : 'Direct folder picker is restricted inside embedded frames. All reports are saved in the Desktop Reports tab for 1-click download.',
        'info'
      );
      return;
    }
    if (!isDirectoryPickerSupported()) {
      setActiveTab('reports');
      onNotify('Browser File System Access is not supported here. Use Desktop Reports downloads.', 'info');
      return;
    }
    try {
      const handle = await pickDesktopReportsFolder();
      if (handle) {
        setLinkedDesktopName(handle.name);
        onNotify(`Linked desktop folder: ${handle.name}`, 'info');
      } else {
        setActiveTab('reports');
        onNotify('Folder selection cancelled or restricted in this view. Use Desktop Reports tab to download.', 'info');
      }
    } catch (err) {
      setActiveTab('reports');
      onNotify(
        err instanceof Error ? err.message : 'Unable to open folder picker; use Desktop Reports tab instead.',
        'info'
      );
    }
  };

  const handleUnlinkDesktop = async () => {
    await clearStoredDesktopDirHandle();
    setLinkedDesktopName(null);
    onNotify('Unlinked desktop folder.', 'info');
  };

  // Multi-Format Pipe Accounts Import into Permanent Vault (inside IMAP Contact Extractor)
  const handlePipeImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawTextImport.trim()) return;
    setImportStatus(null);
    try {
      const res = await safeFetchJson('/api/vault/accounts', {
        method: 'POST',
        body: JSON.stringify({ rawText: rawTextImport }),
      });
      if (res && res.success) {
        setImportStatus(`Registered ${res.count} account(s) in permanent vault!`);
        setRawTextImport('');
        void fetchData();
      } else {
        setImportStatus(res?.error || 'Import failed. Check format.');
      }
    } catch {
      setImportStatus('Network error during import.');
    }
  };

  const handleDeleteAccount = async (account_id: string, email: string) => {
    try {
      await safeFetchJson(`/api/vault/accounts/${account_id}`, { method: 'DELETE' });
      void fetchData();
      onNotify(`Account ${email} deleted from vault.`, 'info');
    } catch (err) {
      console.error('Delete account error:', err);
    }
  };

  const handleRequeueAccount = async (acc: Account, resetUid = false) => {
    const res = await safeFetchJson(`/api/vault/accounts/${acc.account_id}/requeue`, {
      method: 'POST',
      body: JSON.stringify({ resetUid }),
    });
    if (res?.success) {
      onNotify(`Queued ${acc.email} to resume from UID ${resetUid ? 0 : acc.last_uid || 0}.`, 'info');
      void fetchData();
    }
  };

  const handleDeleteRecord = async (recordId: number) => {
    try {
      await safeFetchJson(`/api/vault/records/${recordId}`, { method: 'DELETE' });
      void fetchData();
      setCopiedStatus(`Record #${recordId} deleted.`);
      setTimeout(() => setCopiedStatus(null), 2000);
    } catch (err) {
      console.error('Delete record error:', err);
    }
  };

  // Bulk Upload User's Existing Contact Lists into ALL DATA permanent storage
  const handleBulkContactsUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkDataText.trim()) return;
    setBulkImportLoading(true);
    setBulkImportResult(null);
    try {
      const res = await safeFetchJson('/api/vault/records/bulk-import', {
        method: 'POST',
        body: JSON.stringify({
          rawData: bulkDataText,
          sourceLabel: bulkSourceTag.trim() || 'User Bulk Storage',
        }),
      });
      if (res && res.success) {
        setBulkImportResult(
          `Stored ${res.importedCount} unique contacts! (${res.duplicatesFiltered} duplicates filtered)`
        );
        setBulkDataText('');
        void fetchData();
        onNotify(`Stored ${res.importedCount} unique contacts permanently!`, 'info');
      } else {
        setBulkImportResult('Error importing contacts list.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setBulkImportResult(`Network error: ${msg}`);
    } finally {
      setBulkImportLoading(false);
    }
  };

  // Active status checker across ALL DATA vault
  const handleCheckActiveStatus = async () => {
    try {
      setLoading(true);
      const res = await safeFetchJson('/api/vault/records/check-active', { method: 'POST' });
      if (res && res.success) {
        setCopiedStatus(`Verified ${res.verifiedCount} active contacts!`);
        setTimeout(() => setCopiedStatus(null), 3000);
        onNotify(`Active check complete: ${res.verifiedCount} verified.`, 'info');
      }
      void fetchData();
    } finally {
      setLoading(false);
    }
  };

  // Real Incremental UID Step Extraction Cycle (with checkpoint resume)
  const runExtractionCycle = useCallback(async () => {
    if (extractInFlightRef.current || mode === 'sheet') return;
    extractInFlightRef.current = true;
    try {
      const res = await safeFetchJson('/api/vault/accounts/step-extract', {
        method: 'POST',
        body: JSON.stringify({ scope: mailboxScope }),
      });

      if (res && res.success) {
        if (res.extractedCount > 0) {
          setCopiedStatus(
            `Extracted ${res.extractedCount} new contacts from ${res.account?.email || 'account'}! (UID: ${res.lastUid})`
          );
          setTimeout(() => setCopiedStatus(null), 3000);
        }
        if (res.error && res.error.includes('All registered accounts have completed')) {
          setIsAutoRunning(false);
          onNotify('All queued accounts completed extraction!', 'info');
        }
      } else if (res && res.error) {
        if (res.error.includes('No accounts registered')) {
          setIsAutoRunning(false);
        }
        onNotify(`Extraction note: ${res.error}`, 'info');
      }
      void fetchData();
    } catch (err) {
      console.error('Extraction cycle error:', err);
    } finally {
      extractInFlightRef.current = false;
    }
  }, [fetchData, mailboxScope, mode, onNotify, safeFetchJson]);

  const handleStepExtractClick = async () => {
    setLoading(true);
    await runExtractionCycle();
    setLoading(false);
  };

  // Continuous Auto-Run High-Speed Engine with non-overlapping mutex & resume capability
  useEffect(() => {
    if (isAutoRunning && mode !== 'sheet') {
      void runExtractionCycle();
      autoRunTimerRef.current = setInterval(() => {
        void runExtractionCycle();
      }, 1500);
    } else {
      if (autoRunTimerRef.current) {
        clearInterval(autoRunTimerRef.current);
        autoRunTimerRef.current = null;
      }
    }
    return () => {
      if (autoRunTimerRef.current) {
        clearInterval(autoRunTimerRef.current);
        autoRunTimerRef.current = null;
      }
    };
  }, [isAutoRunning, mode, runExtractionCycle]);

  const formatTime = (isoString?: string) => {
    if (!isoString) return '—';
    try {
      return new Date(isoString).toLocaleTimeString();
    } catch {
      return isoString;
    }
  };

  const parseContactData = (rawJson: string): ContactData => {
    try {
      const parsed = JSON.parse(rawJson);
      return typeof parsed === 'object' && parsed !== null ? (parsed as ContactData) : { email: rawJson };
    } catch {
      return { email: rawJson, name: 'Contact', domain: 'unknown' };
    }
  };

  const uniqueDomains = Array.from(
    new Set(records.map((r) => parseContactData(r.record_data).domain).filter(Boolean))
  ) as string[];

  const filteredRecords = records.filter((rec) => {
    const contact = parseContactData(rec.record_data);
    const email = (contact.email || '').toLowerCase();
    const name = (contact.name || '').toLowerCase();
    const domain = (contact.domain || '').toLowerCase();

    if (domainFilter && domain !== domainFilter.toLowerCase()) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        email.includes(q) ||
        name.includes(q) ||
        domain.includes(q) ||
        rec.account_id.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const inspectorRecords = records.filter((rec) => {
    if (inspectorAccountFilter && rec.account_id !== inspectorAccountFilter) return false;
    const contact = parseContactData(rec.record_data);
    if (inspectorSearch.trim()) {
      const q = inspectorSearch.toLowerCase();
      return (
        (contact.email || '').toLowerCase().includes(q) ||
        (contact.name || '').toLowerCase().includes(q) ||
        rec.account_id.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleCopySingleEmail = (email: string) => {
    void navigator.clipboard.writeText(email);
    setCopiedStatus(`Copied: ${email}`);
    setTimeout(() => setCopiedStatus(null), 2000);
  };

  const handleCopyRow = (rec: ExtractedRecord) => {
    const contact = parseContactData(rec.record_data);
    const rowText = `${contact.name || ''}\t${contact.email || ''}\t${contact.domain || ''}\t${contact.status || 'ACTIVE'}\t${contact.source || ''}`;
    void navigator.clipboard.writeText(rowText);
    setCopiedStatus(`Row copied: ${contact.email}`);
    setTimeout(() => setCopiedStatus(null), 2000);
  };

  const handleCopyAllEmailsOnly = () => {
    const emails = filteredRecords
      .map((r) => parseContactData(r.record_data).email)
      .filter(Boolean)
      .join('\n');
    void navigator.clipboard.writeText(emails);
    setCopiedStatus(`Copied ${filteredRecords.length} emails!`);
    setTimeout(() => setCopiedStatus(null), 2500);
  };

  const handleExportCSV = () => {
    const rows = [['Name', 'Email', 'Domain', 'Status', 'Source', 'Account ID', 'Extracted At']];
    for (const r of filteredRecords) {
      const c = parseContactData(r.record_data);
      rows.push([
        c.name || '',
        c.email || '',
        c.domain || '',
        c.status || 'ACTIVE',
        c.source || '',
        r.account_id,
        r.created_at,
      ]);
    }
    const csvContent = rows
      .map((e) => e.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    triggerBrowserTextDownload(`MH_it_Contacts_Export_${Date.now()}.csv`, csvContent);
  };

  // Google & Email Provider 1-Click Security Links Builder
  const getSecurityLinksForEmail = (emailAddr: string) => {
    const clean = emailAddr.trim();
    const domain = clean.split('@').pop()?.toLowerCase() || '';
    const makeGoogleChooser = (target: string) =>
      `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(
        clean
      )}&continue=${encodeURIComponent(target)}`;

    if (domain.includes('google') || domain.includes('gmail')) {
      return [
        {
          id: '2fa',
          title: '2-Step Verification (2FA)',
          desc: 'Manage Two-Factor Authentication & Phone / Prompt verification',
          url: makeGoogleChooser('https://myaccount.google.com/signinoptions/two-step-verification'),
          badge: '2FA Settings',
        },
        {
          id: 'app_pass',
          title: 'App Passwords Generator',
          desc: 'Generate 16-character App Password for SMTP & IMAP bypass',
          url: makeGoogleChooser('https://myaccount.google.com/apppasswords'),
          badge: 'App Password',
        },
        {
          id: 'password',
          title: 'Password Security Checkup',
          desc: 'Verify main Google account password & recent security alerts',
          url: makeGoogleChooser('https://myaccount.google.com/signinoptions/password'),
          badge: 'Password Check',
        },
        {
          id: 'activity',
          title: 'Security Notifications & Devices',
          desc: 'Approve new sign-ins and review logged-in computers',
          url: makeGoogleChooser('https://myaccount.google.com/notifications'),
          badge: 'Device Activity',
        },
      ];
    } else if (
      domain.includes('outlook') ||
      domain.includes('hotmail') ||
      domain.includes('live') ||
      domain.includes('microsoft') ||
      domain.includes('office365')
    ) {
      return [
        {
          id: '2fa',
          title: 'Microsoft 2-Step Verification',
          desc: 'Manage two-step verification and Microsoft Authenticator',
          url: 'https://account.live.com/proofs/manage/additional',
          badge: '2FA Settings',
        },
        {
          id: 'app_pass',
          title: 'Microsoft App Passwords',
          desc: 'Create app passwords for SMTP and IMAP senders',
          url: 'https://account.live.com/proofs/AppPassword',
          badge: 'App Passwords',
        },
        {
          id: 'password',
          title: 'Change Password',
          desc: 'Update your Microsoft account password',
          url: 'https://account.live.com/password/change',
          badge: 'Password Change',
        },
      ];
    } else if (domain.includes('yahoo')) {
      return [
        {
          id: '2fa',
          title: 'Yahoo 2-Step Verification',
          desc: 'Two-step verification & Account Key settings',
          url: 'https://login.yahoo.com/account/security',
          badge: '2FA Settings',
        },
        {
          id: 'app_pass',
          title: 'Generate Yahoo App Password',
          desc: 'Generate third-party app password for SMTP/IMAP',
          url: 'https://login.yahoo.com/account/security/app-passwords/list',
          badge: 'App Password',
        },
      ];
    }

    return [
      {
        id: 'webmail',
        title: 'Webmail Login Portal',
        desc: `Access webmail inbox for @${domain}`,
        url: `https://mail.${domain}`,
        badge: 'Webmail',
      },
      {
        id: 'cpanel',
        title: 'cPanel / Email Server',
        desc: `Manage mail server accounts for @${domain}`,
        url: `https://${domain}:2096`,
        badge: 'cPanel',
      },
    ];
  };

  const handleOpenSecurityModal = (acc?: Account) => {
    const savedId = localStorage.getItem('mhit_securityCheckAccountId');
    const target =
      acc ||
      (savedId ? accounts.find((a) => a.account_id === savedId) : undefined) ||
      accounts[0] ||
      null;
    if (target) {
      localStorage.setItem('mhit_securityCheckAccountId', target.account_id);
    }
    setSecurityModalAccount(target);
    setLiveTestResult(null);
    setIsSecurityLinksModalOpen(true);
  };

  const handleTestAccountLiveStatus = useCallback(
    async (accountId: string) => {
      setTestingLiveStatus(true);
      setLiveTestResult(null);
      try {
        const res = await safeFetchJson(`/api/vault/accounts/${accountId}/test-live`, {
          method: 'POST',
        });
        if (res) {
          setLiveTestResult(res);
          if (res.success) {
            onNotify('Live check passed: account credentials verified!', 'info');
          } else {
            onNotify(`Live check note: ${res.detail}`, 'error');
          }
          void fetchData();
        }
      } finally {
        setTestingLiveStatus(false);
      }
    },
    [fetchData, onNotify, safeFetchJson]
  );

  // Auto-detect when returning after checking 2FA/Password link
  useEffect(() => {
    if (!autoDetectOnReturn || !securityModalAccount) return;
    const onFocus = () => {
      if (!testingLiveStatus) {
        void handleTestAccountLiveStatus(securityModalAccount.account_id);
        setAutoDetectOnReturn(false);
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [autoDetectOnReturn, handleTestAccountLiveStatus, securityModalAccount, testingLiveStatus]);

  const handleOpenAllSecurityLinks = async (emailAddr: string) => {
    const links = getSecurityLinksForEmail(emailAddr);
    setAutoDetectOnReturn(true);
    if (mode !== 'sheet') {
      for (const item of links.slice(0, 3)) {
        await safeFetchJson('/api/accounts/open-google', {
          method: 'POST',
          body: JSON.stringify({ email: emailAddr, actionLabel: item.title, url: item.url }),
        });
      }
    }
    onNotify(
      `Prepared 1-click 2FA & Password links for ${emailAddr}. Auto-detect runs when you return.`,
      'info'
    );
  };

  // Bulk SMTP Checker Execution (Tab 1) with Checkpoint Resume
  const handleStartSmtpCheck = async (startIndex = 0) => {
    if (mode === 'sheet' && !allowCheck) {
      onNotify('Checking is disabled on this shared worksheet.', 'error');
      return;
    }
    const allLines = smtpText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => Boolean(l) && !l.startsWith('#'));

    if (allLines.length === 0) {
      onNotify('Provide at least one SMTP line (Format 1 or Format 2).', 'error');
      return;
    }

    const effectiveStartIndex = Math.max(0, Math.min(allLines.length - 1, startIndex));

    if (mode === 'dashboard') {
      setSmtpRunning(true);
      const started = await safeFetchJson('/api/mh-it/jobs/smtp/start', {
        method: 'POST',
        body: JSON.stringify({
          lines: allLines,
          mailTo,
          workers: smtpWorkers,
          timeoutSec: smtpTimeout,
          ratePerSec: Number(smtpRate) || 0,
          dryRun: smtpDryRun,
          resume: startIndex > 0,
        }),
      });
      if (started?.ok) {
        await syncPersistentJobsStatus();
        onNotify(
          startIndex > 0
            ? `Resumed persistent SMTP worker (${smtpWorkers} workers). Safe to switch tabs without losing progress.`
            : `Started persistent SMTP batch (${allLines.length} lines · ${smtpWorkers} workers).`,
          'info'
        );
      } else {
        setSmtpRunning(false);
        onNotify('Failed to start persistent SMTP job.', 'error');
      }
      return;
    }

    const linesToRun = allLines.slice(effectiveStartIndex);

    setSmtpRunning(true);
    let runningOk = effectiveStartIndex === 0 ? 0 : smtpProgress.ok;
    let runningFail = effectiveStartIndex === 0 ? 0 : smtpProgress.fail;
    let currentRows = effectiveStartIndex === 0 ? [] : smtpRows;
    let currentValid = effectiveStartIndex === 0 ? [] : validSmtpLines;

    if (effectiveStartIndex === 0) {
      setSmtpRows([]);
      setValidSmtpLines([]);
      setSmtpProgress({ done: 0, total: allLines.length, ok: 0, fail: 0 });
    } else {
      setSmtpProgress((prev) => ({ ...prev, total: allLines.length }));
    }
    setSmtpStatusText(`RUNNING (Row ${effectiveStartIndex + 1} / ${allLines.length})`);

    const controller = new AbortController();
    smtpAbortRef.current = controller;

    const pushServerSmtpCheckpoint = (doneCount: number, statusTxt: string) => {
      if (mode === 'sheet') return;
      void safeFetchJson('/api/vault/checkpoints/smtp', {
        method: 'POST',
        body: JSON.stringify({
          job: {
            rawText: smtpText,
            done: doneCount,
            total: allLines.length,
            ok: runningOk,
            fail: runningFail,
            validLines: currentValid.slice(0, 5000),
            failLines: [],
            recentRows: currentRows.slice(0, 200),
            statusText: statusTxt,
            updatedAt: new Date().toISOString(),
          },
        }),
      });
    };

    try {
      const streamUrl =
        mode === 'sheet' && sheetId
          ? `/api/sheets/public/${sheetId}/mh-it/smtp-check-stream`
          : '/api/mh-it/smtp-check-stream';

      const reqInit: RequestInit = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(mode === 'sheet' && sheetToken ? { Authorization: `Bearer ${sheetToken}` } : {}),
        },
        body: JSON.stringify({
          lines: linesToRun,
          mailTo,
          workers: smtpWorkers,
          timeoutSec: smtpTimeout,
          ratePerSec: Number(smtpRate) || 0,
          dryRun: smtpDryRun,
        }),
        signal: controller.signal,
      };

      const res = mode === 'sheet' ? await fetch(streamUrl, reqInit) : await authFetch(streamUrl, reqInit);

      if (!res.ok || !res.body) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let lastSavedDone = effectiveStartIndex;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n');
        buffer = parts.pop() || '';

        for (const part of parts) {
          if (!part.trim()) continue;
          try {
            const ev = JSON.parse(part);
            if (ev.type === 'result') {
              const absoluteDone = effectiveStartIndex + ev.done;
              if (ev.row.status === 'VALID') {
                runningOk++;
                currentValid = [...currentValid, ev.row.raw];
                setValidSmtpLines(currentValid);
              } else {
                runningFail++;
              }
              currentRows = [ev.row, ...currentRows].slice(0, 500);
              setSmtpRows(currentRows);
              setSmtpProgress({
                done: absoluteDone,
                total: allLines.length,
                ok: runningOk,
                fail: runningFail,
              });
              if (absoluteDone - lastSavedDone >= 10) {
                lastSavedDone = absoluteDone;
                pushServerSmtpCheckpoint(absoluteDone, `RUNNING (${absoluteDone}/${allLines.length})`);
              }
            } else if (ev.type === 'complete') {
              const absoluteDone = effectiveStartIndex + ev.done;
              const finalText = ev.aborted ? 'STOPPED (Checkpoint Saved)' : 'FINISHED';
              setSmtpStatusText(finalText);
              pushServerSmtpCheckpoint(absoluteDone, finalText);
              if (Array.isArray(ev.reportPayloads)) {
                void writeReportsToLinkedDesktopFolder(ev.reportPayloads);
              }
              void fetchData();
              onNotify(
                `SMTP check complete: ${ev.okCount}/${ev.done} valid. Reports saved to MH_it_Reports/.`,
                'info'
              );
            }
          } catch {
            // ignore JSON parse chunk issues
          }
        }
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        setSmtpStatusText('STOPPED (Checkpoint Saved)');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setSmtpStatusText(`INTERRUPTED (Row ${smtpProgress.done}/${allLines.length})`);
        onNotify(`SMTP check interrupted at row ${smtpProgress.done}: ${msg}`, 'error');
      }
    } finally {
      setSmtpRunning(false);
      smtpAbortRef.current = null;
    }
  };

  const handleStopSmtpCheck = async () => {
    if (mode === 'dashboard') {
      await safeFetchJson('/api/mh-it/jobs/smtp/stop', { method: 'POST' });
      await syncPersistentJobsStatus();
      onNotify(`Stopped SMTP job cleanly at ${smtpProgress.done}/${smtpProgress.total}. Resume anytime.`, 'info');
      return;
    }
    smtpAbortRef.current?.abort();
    setSmtpRunning(false);
    setSmtpStatusText('STOPPED (Checkpoint Saved)');
    onNotify(`Stopped at row ${smtpProgress.done}. Click "Resume From Checkpoint" to continue.`, 'info');
  };

  // IMAP Live Stream Extractor Execution (Tab 2) with Checkpoint Resume
  const handleStartImapExtract = async (startIndex = 0) => {
    if (mode === 'sheet' && !allowCheck) {
      onNotify('Checking is disabled on this shared worksheet.', 'error');
      return;
    }
    const allLines = imapAccountsText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => Boolean(l) && !l.startsWith('#'));
    if (allLines.length === 0) {
      onNotify('Provide at least one IMAP account line.', 'error');
      return;
    }

    const effectiveStart = Math.max(0, Math.min(allLines.length - 1, startIndex));

    if (mode === 'dashboard') {
      setImapRunning(true);
      const started = await safeFetchJson('/api/mh-it/jobs/imap/start', {
        method: 'POST',
        body: JSON.stringify({
          accountLines: allLines,
          folderMode: imapFolderMode,
          maxMsgsPerFolder: imapMaxMsgs,
          workers: imapWorkers,
          domainFilter: extDomainFilter,
          lowercaseEmails: extLowercase,
          autosave: extAutosave,
          resume: startIndex > 0,
        }),
      });
      if (started?.ok) {
        await syncPersistentJobsStatus();
        onNotify(
          startIndex > 0
            ? `Resumed persistent IMAP extraction (${imapWorkers} workers).`
            : `Started persistent IMAP extraction (${allLines.length} accounts · ${imapWorkers} workers).`,
          'info'
        );
      } else {
        setImapRunning(false);
        onNotify('Failed to start persistent IMAP extraction.', 'error');
      }
      return;
    }

    const linesToRun = allLines.slice(effectiveStart);

    setImapRunning(true);
    let okCount = effectiveStart === 0 ? 0 : extProgress.imapOk;
    let failCount = effectiveStart === 0 ? 0 : extProgress.imapFail;
    let currentLogs = effectiveStart === 0 ? [] : imapLogs;

    if (effectiveStart === 0) {
      setImapLogs([]);
      setExtractedContacts([]);
      setExtProgress({ done: 0, total: allLines.length, imapOk: 0, imapFail: 0 });
    } else {
      setExtProgress((prev) => ({ ...prev, total: allLines.length }));
    }

    const controller = new AbortController();
    imapAbortRef.current = controller;

    try {
      const streamUrl =
        mode === 'sheet' && sheetId
          ? `/api/sheets/public/${sheetId}/mh-it/imap-extract-stream`
          : '/api/mh-it/imap-extract-stream';

      const reqInit: RequestInit = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(mode === 'sheet' && sheetToken ? { Authorization: `Bearer ${sheetToken}` } : {}),
        },
        body: JSON.stringify({
          accountLines: linesToRun,
          folderMode: imapFolderMode,
          maxMsgsPerFolder: imapMaxMsgs,
          workers: imapWorkers,
          domainFilter: extDomainFilter,
          lowercaseEmails: extLowercase,
          autosave: extAutosave,
        }),
        signal: controller.signal,
      };

      const res = mode === 'sheet' ? await fetch(streamUrl, reqInit) : await authFetch(streamUrl, reqInit);

      if (!res.ok || !res.body) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n');
        buffer = parts.pop() || '';

        for (const part of parts) {
          if (!part.trim()) continue;
          try {
            const ev = JSON.parse(part);
            if (ev.type === 'start') {
              setExtProgress((p) => ({ ...p, total: allLines.length }));
            } else if (ev.type === 'account_done') {
              const absDone = effectiveStart + ev.done;
              if (ev.logRow.status === 'OK') okCount++;
              else failCount++;
              currentLogs = [ev.logRow, ...currentLogs].slice(0, 300);
              setImapLogs(currentLogs);
              setExtProgress({
                done: absDone,
                total: allLines.length,
                imapOk: okCount,
                imapFail: failCount,
              });
              if (Array.isArray(ev.newContacts)) {
                setExtractedContacts((prev) => {
                  const seen = new Set(prev.map((c) => c.email.toLowerCase()));
                  const appended = ev.newContacts.filter(
                    (c: ExtractedContactRow) => !seen.has(c.email.toLowerCase())
                  );
                  return [...prev, ...appended].slice(-10000);
                });
              }
              if (mode !== 'sheet') {
                void safeFetchJson('/api/vault/checkpoints/imap', {
                  method: 'POST',
                  body: JSON.stringify({
                    job: {
                      rawText: imapAccountsText,
                      done: absDone,
                      total: allLines.length,
                      okAccs: okCount,
                      failAccs: failCount,
                      logs: currentLogs.slice(0, 100),
                      updatedAt: new Date().toISOString(),
                    },
                  }),
                });
              }
            } else if (ev.type === 'complete') {
              if (Array.isArray(ev.reportPayloads)) {
                void writeReportsToLinkedDesktopFolder(ev.reportPayloads);
              }
              void fetchData();
              onNotify(
                `IMAP extraction complete: ${ev.contacts?.length || 0} unique contacts extracted.`,
                'info'
              );
            }
          } catch {
            // ignore chunk parse issue
          }
        }
      }
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        onNotify(`IMAP extract interrupted at account ${extProgress.done}: ${msg}`, 'error');
      }
    } finally {
      setImapRunning(false);
      imapAbortRef.current = null;
    }
  };

  const handleStopImapExtract = async () => {
    if (mode === 'dashboard') {
      await safeFetchJson('/api/mh-it/jobs/imap/stop', { method: 'POST' });
      await syncPersistentJobsStatus();
      onNotify(`Stopped IMAP extraction cleanly at ${extProgress.done}/${extProgress.total}. Resume anytime.`, 'info');
      return;
    }
    imapAbortRef.current?.abort();
  };

  const handleScanInputFolder = async (target: 'smtp' | 'imap') => {
    if (mode !== 'dashboard') return;
    setScanningFolder(true);
    try {
      const res = await safeFetchJson('/api/mh-it/jobs/scan-folder', {
        method: 'POST',
        body: JSON.stringify({ subdir: 'MH_it_Reports/input' }),
      });
      if (res && Array.isArray(res.lines)) {
        if (res.lines.length === 0) {
          onNotify(
            `Scanned ${res.filesScanned} file(s) in ${res.folder}: 0 lines found. Drop .txt/.csv files there and re-scan.`,
            'info'
          );
        } else {
          const joined = res.lines.join('\n');
          if (target === 'smtp') setSmtpText(joined);
          else setImapAccountsText(joined);
          onNotify(
            `Loaded ${res.totalUniqueLines} deduplicated lines from ${res.filesScanned} file(s) in ${res.folder}.`,
            'info'
          );
        }
      } else {
        onNotify('Unable to scan MH_it_Reports/input folder.', 'error');
      }
    } finally {
      setScanningFolder(false);
    }
  };

  // Raw Text Contact Extractor (inside IMAP Contact Extractor tab)
  const handleRunTextExtract = async () => {
    if (!rawExtractText.trim()) {
      onNotify('Paste raw text or load file(s) first.', 'error');
      return;
    }
    setTextExtractLoading(true);
    try {
      const url =
        mode === 'sheet' && sheetId
          ? `/api/sheets/public/${sheetId}/mh-it/text-extract`
          : '/api/mh-it/text-extract';
      const data = await safeFetchJson(url, {
        method: 'POST',
        body: JSON.stringify({
          rawText: rawExtractText,
          domainFilter: extDomainFilter,
          lowercaseEmails: extLowercase,
          autosave: extAutosave,
        }),
      });
      if (data) {
        if (Array.isArray(data.pairs)) {
          setExtractedContacts(
            data.pairs.map((p: { email: string; name?: string; domain?: string }, idx: number) => ({
              idx: idx + 1,
              email: p.email,
              name: p.name || '',
              domain: p.domain || (p.email.split('@')[1] || ''),
            }))
          );
        }
        if (Array.isArray(data.phones)) {
          setExtractedPhones(data.phones);
        }
        if (Array.isArray(data.reportPayloads)) {
          void writeReportsToLinkedDesktopFolder(data.reportPayloads);
        }
        void fetchData();
        onNotify(
          `Extracted ${data.emails?.length || 0} email(s) and ${data.phones?.length || 0} phone(s).`,
          'info'
        );
      }
    } finally {
      setTextExtractLoading(false);
    }
  };

  const RECORDS_PER_PAGE = 100;
  const totalRecordPages = Math.max(1, Math.ceil(filteredRecords.length / RECORDS_PER_PAGE));
  const safeRecordsPage = Math.min(recordsPage, totalRecordPages);
  const paginatedRecords = useMemo(() => {
    const start = (safeRecordsPage - 1) * RECORDS_PER_PAGE;
    return filteredRecords.slice(start, start + RECORDS_PER_PAGE);
  }, [filteredRecords, safeRecordsPage]);

  const handlePushFilteredToWorksheet = () => {
    if (!onAppendRowsToSheet || !allowEdit) return;
    const rowsToPush: CustomSheetRow[] = filteredRecords.slice(0, 500).map((r, i) => {
      const c = parseContactData(r.record_data);
      return {
        id: `mhit_${Date.now()}_${i}`,
        email: c.email || r.record_key,
        password: '',
        recoveryEmail: '',
        totpSecret: '',
        appPassword: '',
        status: c.status || 'ACTIVE',
        notes: `${c.name || ''} (${c.source || 'Vault'})`.trim(),
        updatedAt: r.created_at || new Date().toISOString(),
      };
    });
    if (rowsToPush.length === 0) return;
    onAppendRowsToSheet(rowsToPush);
    onNotify(`Appended ${rowsToPush.length} record(s) to worksheet.`, 'info');
  };

  const handlePushLiveExtractedToWorksheet = () => {
    if (!onAppendRowsToSheet || !allowEdit || extractedContacts.length === 0) return;
    const now = new Date().toISOString();
    const rowsToPush: CustomSheetRow[] = extractedContacts.slice(0, 500).map((c, i) => ({
      id: `mhit_imap_${Date.now()}_${i}`,
      email: c.email,
      password: '',
      recoveryEmail: '',
      totpSecret: '',
      appPassword: '',
      status: 'EXTRACTED',
      notes: `${c.name || ''} (@${c.domain})`.trim(),
      updatedAt: now,
    }));
    onAppendRowsToSheet(rowsToPush);
    onNotify(`Appended ${rowsToPush.length} extracted contact(s) to worksheet.`, 'info');
  };

  const handleDownloadReportFile = async (f: ReportFile) => {
    try {
      if (mode === 'sheet' && sheetToken) {
        const res = await fetch(f.download_url, {
          headers: { Authorization: `Bearer ${sheetToken}` },
        });
        if (!res.ok) throw new Error(`Download failed (${res.status})`);
        const content = await res.text();
        triggerBrowserTextDownload(f.filename, content);
      } else {
        await downloadProtectedFile(f.download_url, f.filename);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Download failed', 'error');
    }
  };

  const completedCount = accounts.filter((a) => a.status === 'COMPLETED').length;
  const pendingCount = accounts.filter((a) => a.status === 'PENDING').length;
  const inProgressCount = accounts.filter((a) => a.status === 'IN_PROGRESS').length;

  return (
    <div className="space-y-4">
      {/* Original Top Header & Native 3-Tab Switcher */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <Server className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                MH.it —{' '}
                {lang === 'bn'
                  ? 'বাল্ক SMTP চেকার, IMAP কন্টাক্ট এক্সট্র্যাক্টর ও ডেস্কটপ রিপোর্ট'
                  : 'Bulk SMTP Checker, IMAP Contact Extractor & Desktop Reports'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? '১০০% রিয়েল SMTP/IMAP ভেরিফিকেশন · ফরম্যাট ১ (host|user|pass) ও ফরম্যাট ২ (user|pass|) · চেকপয়েন্ট রিজিউম'
                  : '100% Real SMTP/IMAP Verification · Format 1 (host|user|pass) & Format 2 (user|pass|) · Checkpoint Resume'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mode === 'dashboard' && (
              <button
                type="button"
                onClick={() => void downloadProtectedFile('/api/mh-it/windows-app-zip', 'MH_it_Windows_Desktop_App.zip')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                title="Download standalone Windows Desktop Tray App + .bat launcher + .exe builder"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'Windows Desktop App (.zip)' : 'Windows PC App (.zip)'}</span>
              </button>
            )}
            {linkedDesktopName ? (
              <button
                type="button"
                onClick={handleUnlinkDesktop}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                title="Click to unlink folder"
              >
                <FolderSync className="w-3.5 h-3.5" />
                <span>{linkedDesktopName}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleLinkDesktop}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'Desktop ফোল্ডার' : 'Desktop Folder'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Original 3 Tabs Bar */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
          <button
            type="button"
            onClick={() => setActiveTab('smtp')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'smtp'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <MailCheck className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'Bulk SMTP Checker' : 'Bulk SMTP Checker'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('imap')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'imap'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'IMAP Contact Extractor' : 'IMAP Contact Extractor'}</span>
            {mode !== 'sheet' && records.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-black/15 dark:bg-white/15 font-mono text-[10px]">
                {records.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'reports'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'Desktop Reports' : 'Desktop Reports'}</span>
            {reports.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-black/15 font-mono text-[10px]">
                {reports.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reliability')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'reliability'
                ? 'bg-purple-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-purple-400" />
            <span>{lang === 'bn' ? 'ক্র্যাশ রিকভারি ও গার্ড' : 'Crash Recovery & Anti-Lag'}</span>
          </button>
        </div>
      </section>

      {/* ==================== TAB: AUTONOMOUS CRASH RECOVERY & RELIABILITY ==================== */}
      {activeTab === 'reliability' && (
        <LiveReliabilityDashboard lang={lang} onNotify={onNotify} />
      )}

      {/* ==================== TAB 1: BULK SMTP CHECKER ==================== */}
      {activeTab === 'smtp' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* SMTP Input Card */}
            <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {lang === 'bn' ? 'SMTP অ্যাকাউন্ট ইনপুট (১০০% রিয়েল চেক)' : 'SMTP Accounts Input (100% Real Check)'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Format 1: <code className="font-mono">host|username|password</code> &nbsp;|&nbsp; Format 2:{' '}
                    <code className="font-mono">username|password|</code>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {mode === 'dashboard' && (
                    <button
                      type="button"
                      disabled={scanningFolder}
                      onClick={() => void handleScanInputFolder('smtp')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                      title="Scan MH_it_Reports/input/ CSV & TXT files and deduplicate"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{scanningFolder ? 'Scanning...' : 'Scan input/ Folder'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => smtpFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'ফাইল লোড' : 'Load File'}</span>
                  </button>
                </div>
                <input
                  type="file"
                  ref={smtpFileInputRef}
                  accept=".txt,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      const reader = new FileReader();
                      reader.onload = (evt) => setSmtpText(String(evt.target?.result || ''));
                      reader.readAsText(file);
                    }
                  }}
                />
              </div>

              <textarea
                value={smtpText}
                onChange={(e) => setSmtpText(e.target.value)}
                rows={8}
                placeholder={'smtp.gmail.com|user@gmail.com|app_password\nuser@gmail.com|app_password|\nsmtp.office365.com|user@outlook.com|pass'}
                className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                    Send Test To:
                  </label>
                  <input
                    type="email"
                    value={mailTo}
                    onChange={(e) => setMailTo(e.target.value)}
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                    Workers:
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={smtpWorkers}
                    onChange={(e) => setSmtpWorkers(Number(e.target.value))}
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                    Timeout (Sec):
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={60}
                    value={smtpTimeout}
                    onChange={(e) => setSmtpTimeout(Number(e.target.value))}
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                    Rate / Sec (0=max):
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={smtpRate}
                    onChange={(e) => setSmtpRate(e.target.value)}
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smtpDryRun}
                    onChange={(e) => setSmtpDryRun(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700"
                  />
                  <span>Dry-Run (Verify SMTP Auth Only)</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  {!smtpRunning ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleStartSmtpCheck(0)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{lang === 'bn' ? 'SMTP চেক শুরু করুন' : 'Start SMTP Check'}</span>
                      </button>
                      {smtpProgress.done > 0 && smtpProgress.done < smtpProgress.total && (
                        <button
                          type="button"
                          onClick={() => void handleStartSmtpCheck(smtpProgress.done)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Resume (Row {smtpProgress.done + 1})</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStopSmtpCheck}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Stop &amp; Save Checkpoint</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* SMTP Progress Card */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  SMTP Progress
                </h4>
                {mode === 'dashboard' && (
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                      persistentSmtpMeta.networkOnline
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                    }`}
                  >
                    {persistentSmtpMeta.networkOnline
                      ? 'NET ONLINE'
                      : `OFFLINE · RETRY ${persistentSmtpMeta.retryInSec}s`}
                  </span>
                )}
              </div>

              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                {smtpStatusText}
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono text-slate-700 dark:text-slate-300">
                  <span>Checked</span>
                  <span>
                    {smtpProgress.done} / {smtpProgress.total}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-200"
                    style={{
                      width: `${smtpProgress.total > 0 ? (smtpProgress.done / smtpProgress.total) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5">
                  <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">TOTAL</div>
                  <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {smtpProgress.total}
                  </div>
                </div>
                <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-2.5">
                  <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">PENDING</div>
                  <div className="text-xl font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                    {mode === 'dashboard'
                      ? persistentSmtpMeta.pending
                      : Math.max(0, smtpProgress.total - smtpProgress.done)}
                  </div>
                </div>
                <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 p-2.5">
                  <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">WORKING</div>
                  <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {smtpProgress.ok}
                  </div>
                </div>
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 p-2.5">
                  <div className="text-[10px] font-semibold text-rose-700 dark:text-rose-400">INVALID</div>
                  <div className="text-xl font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                    {smtpProgress.fail}
                  </div>
                </div>
              </div>

              {mode === 'dashboard' && persistentSmtpMeta.sessionLog.length > 0 && (
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 max-h-28 overflow-y-auto text-[10px] font-mono text-slate-300 space-y-0.5">
                  {persistentSmtpMeta.sessionLog.slice(0, 12).map((line, i) => (
                    <div key={i} className="truncate">{line}</div>
                  ))}
                </div>
              )}

              {validSmtpLines.length > 0 && (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(validSmtpLines.join('\n'));
                      onNotify(`Copied ${validSmtpLines.length} valid SMTP accounts!`, 'info');
                    }}
                    className="w-full py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Valid ({validSmtpLines.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerBrowserTextDownload(`valid_smtp_${Date.now()}.txt`, validSmtpLines.join('\n') + '\n')
                    }
                    className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Valid (.txt)
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* SMTP Results Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Live Verification Results ({smtpRows.length})
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                587 STARTTLS · 465 SSL · 2525
              </span>
            </div>
            <div className="overflow-x-auto max-h-[360px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                  <tr>
                    <th className="p-3 w-20">STATUS</th>
                    <th className="p-3 w-44">HOST</th>
                    <th className="p-3">USERNAME</th>
                    <th className="p-3 w-20">PORT</th>
                    <th className="p-3">DETAIL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                  {smtpRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-500 dark:text-slate-400">
                        No checks run yet. Enter SMTP credentials above and start.
                      </td>
                    </tr>
                  ) : (
                    smtpRows.map((r, i) => (
                      <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="p-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              r.status === 'VALID'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="p-3 text-slate-700 dark:text-slate-300">{r.host}</td>
                        <td className="p-3 text-slate-900 dark:text-slate-100 font-semibold">{r.username}</td>
                        <td className="p-3 text-slate-600 dark:text-slate-300">{r.port}</td>
                        <td className="p-3 text-slate-500 dark:text-slate-400 truncate max-w-sm">{r.solution}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: IMAP CONTACT EXTRACTOR (UPGRADED) ==================== */}
      {activeTab === 'imap' && (
        <div className="space-y-4">
          {/* Sub-Mode Bar Strictly Inside IMAP Contact Extractor */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setImapSubView('live')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  imapSubView === 'live'
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Inbox className="w-3.5 h-3.5" />
                <span>
                  {lang === 'bn' ? 'লাইভ IMAP ও টেক্সট এক্সট্র্যাক্টর' : 'Live IMAP & Text Extractor'}
                </span>
              </button>

              {mode !== 'sheet' && (
                <button
                  type="button"
                  onClick={() => setImapSubView('vault')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    imapSubView === 'vault'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'bn'
                      ? 'ALL DATA ভল্ট, Auto-Run ও Excel CRM'
                      : 'ALL DATA Vault, Auto-Run & Excel CRM'}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-black/15 font-mono text-[10px]">
                    {records.length}
                  </span>
                </button>
              )}
            </div>

            {mode !== 'sheet' && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenSecurityModal()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>1-Click 2FA &amp; Pass Check</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsAutoRunning(!isAutoRunning)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                    isAutoRunning
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                  }`}
                >
                  {isAutoRunning ? (
                    <>
                      <Pause className="w-3.5 h-3.5 animate-pulse" />
                      <span>AUTO-RUN ON (PAUSE)</span>
                    </>
                  ) : (
                    <>
                      <Zap className="w-3.5 h-3.5" />
                      <span>AUTO-RUN HIGH SPEED</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* SUB-VIEW A: LIVE IMAP STREAM & RAW TEXT EXTRACTOR */}
          {imapSubView === 'live' && (
            <div className="space-y-4">
              {/* Live Real IMAP (TLS 993) Extractor */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Live Real IMAP (TLS 993) Contact Extractor
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Format 1 (<code className="font-mono">host|username|password</code>) &amp; Format 2 (
                      <code className="font-mono">username|password|</code>) — extracts Inbox + Sent contacts with checkpoint resume.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {mode === 'dashboard' && (
                      <button
                        type="button"
                        disabled={scanningFolder}
                        onClick={() => void handleScanInputFolder('imap')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>{scanningFolder ? 'Scanning...' : 'Scan input/ Folder'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => imapFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      <Upload className="w-3.5 h-3.5" /> Load Account List
                    </button>
                  </div>
                  <input
                    type="file"
                    ref={imapFileInputRef}
                    accept=".txt,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (evt) => setImapAccountsText(String(evt.target?.result || ''));
                        reader.readAsText(file);
                      }
                    }}
                  />
                </div>

                <textarea
                  value={imapAccountsText}
                  onChange={(e) => setImapAccountsText(e.target.value)}
                  rows={5}
                  placeholder={'user@gmail.com|app_password|\nuser@outlook.com|password\nimap.domain.com|client@domain.com|pass'}
                  className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                />

                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                      Folders to Scan:
                    </label>
                    <select
                      value={imapFolderMode}
                      onChange={(e) => setImapFolderMode(e.target.value as 'BOTH' | 'INBOX' | 'SENT')}
                      className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    >
                      <option value="BOTH">BOTH (Inbox + Sent)</option>
                      <option value="INBOX">INBOX Only</option>
                      <option value="SENT">SENT Only</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                      Max Msgs/Folder:
                    </label>
                    <input
                      type="number"
                      min={50}
                      max={100000}
                      value={imapMaxMsgs}
                      onChange={(e) => setImapMaxMsgs(Number(e.target.value))}
                      className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                      Workers (1-15):
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={imapWorkers}
                      onChange={(e) => setImapWorkers(Number(e.target.value))}
                      className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                      Domain Filter (opt):
                    </label>
                    <input
                      type="text"
                      value={extDomainFilter}
                      onChange={(e) => setExtDomainFilter(e.target.value)}
                      placeholder="e.g. gmail.com"
                      className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex flex-col justify-end gap-1.5 pb-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={extAutosave}
                        onChange={(e) => setExtAutosave(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-700"
                      />
                      <span>Auto-Save Reports</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={extLowercase}
                        onChange={(e) => setExtLowercase(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-700"
                      />
                      <span>Lowercase Emails</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!imapRunning ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleStartImapExtract(0)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Start IMAP Extraction</span>
                        </button>
                        {extProgress.done > 0 && extProgress.done < extProgress.total && (
                          <button
                            type="button"
                            onClick={() => void handleStartImapExtract(extProgress.done)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Resume (Account #{extProgress.done + 1})</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleStopImapExtract()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white"
                      >
                        <Square className="w-3.5 h-3.5" />
                        <span>Stop (Save Checkpoint)</span>
                      </button>
                    )}

                    {mode === 'sheet' && allowEdit && onAppendRowsToSheet && extractedContacts.length > 0 && (
                      <button
                        type="button"
                        onClick={handlePushLiveExtractedToWorksheet}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Push to Worksheet ({extractedContacts.length})</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-600 dark:text-slate-300">
                    <span>
                      Total: {extProgress.total} · OK: {extProgress.imapOk} · Fail: {extProgress.imapFail} · Pending:{' '}
                      {mode === 'dashboard'
                        ? persistentImapMeta.pending
                        : Math.max(0, extProgress.total - extProgress.done)}{' '}
                      · Contacts: {extractedContacts.length}
                    </span>
                    {mode === 'dashboard' && (
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          persistentImapMeta.networkOnline
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                        }`}
                      >
                        {persistentImapMeta.networkOnline
                          ? 'NET ONLINE'
                          : `OFFLINE · RETRY ${persistentImapMeta.retryInSec}s`}
                      </span>
                    )}
                  </div>
                </div>
                {mode === 'dashboard' && persistentImapMeta.sessionLog.length > 0 && (
                  <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 max-h-24 overflow-y-auto text-[10px] font-mono text-slate-300 space-y-0.5">
                    {persistentImapMeta.sessionLog.slice(0, 10).map((line, i) => (
                      <div key={i} className="truncate">{line}</div>
                    ))}
                  </div>
                )}
              </div>

              {/* Raw Text / File Contact Extractor (Inside IMAP Contact Extractor tab) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Text &amp; File Email / Phone Extractor
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Paste raw dump, CSV, or email headers to extract deduplicated contacts &amp; phones cleanly.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => rawExtractFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <Upload className="w-3.5 h-3.5" /> Load Text/CSV
                  </button>
                  <input
                    type="file"
                    ref={rawExtractFileRef}
                    accept=".txt,.csv,.log,.eml"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (evt) => setRawExtractText(String(evt.target?.result || ''));
                        reader.readAsText(file);
                      }
                    }}
                  />
                </div>

                <textarea
                  value={rawExtractText}
                  onChange={(e) => setRawExtractText(e.target.value)}
                  rows={3}
                  placeholder="Paste any raw text, email logs, or CSV content here..."
                  className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRunTextExtract()}
                    disabled={textExtractLoading || !rawExtractText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-50"
                  >
                    {textExtractLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    <span>Extract Emails &amp; Phones</span>
                  </button>
                  {extractedPhones.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(extractedPhones.join('\n'));
                        onNotify(`Copied ${extractedPhones.length} phone number(s)!`, 'info');
                      }}
                      className="text-xs font-mono text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      Copy {extractedPhones.length} Extracted Phones
                    </button>
                  )}
                </div>
              </div>

              {/* Live IMAP Logs & Extracted Contacts Stream */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      IMAP Authentication Logs ({imapLogs.length})
                    </span>
                  </div>
                  <div className="overflow-x-auto max-h-[340px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                        <tr>
                          <th className="p-2.5">STATUS</th>
                          <th className="p-2.5">ACCOUNT</th>
                          <th className="p-2.5">FOUND</th>
                          <th className="p-2.5">DETAIL</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                        {imapLogs.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="p-6 text-center text-slate-500 dark:text-slate-400">
                              No IMAP logs yet.
                            </td>
                          </tr>
                        ) : (
                          imapLogs.map((l, idx) => (
                            <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="p-2.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    l.status === 'OK'
                                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {l.status}
                                </span>
                              </td>
                              <td className="p-2.5 text-slate-900 dark:text-slate-100 truncate max-w-[140px]">
                                {l.account}
                              </td>
                              <td className="p-2.5 font-bold text-sky-600 dark:text-sky-400">{l.found}</td>
                              <td className="p-2.5 text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                                {l.detail}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Extracted Contacts Stream ({extractedContacts.length})
                    </span>
                    {extractedContacts.length > 0 && (
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            const txt = extractedContacts.map((c) => c.email).join('\n');
                            void navigator.clipboard.writeText(txt);
                            onNotify(`Copied ${extractedContacts.length} emails!`, 'info');
                          }}
                          className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          Copy All Emails
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const csv = [
                              'email,name,domain',
                              ...extractedContacts.map(
                                (c) =>
                                  `"${c.email.replace(/"/g, '""')}","${(c.name || '').replace(/"/g, '""')}","${c.domain.replace(/"/g, '""')}"`
                              ),
                            ].join('\n');
                            triggerBrowserTextDownload(`imap_contacts_${Date.now()}.csv`, csv);
                          }}
                          className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                          Export CSV
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="overflow-x-auto max-h-[340px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                        <tr>
                          <th className="p-2.5 w-12">#</th>
                          <th className="p-2.5">EMAIL</th>
                          <th className="p-2.5">NAME</th>
                          <th className="p-2.5">DOMAIN</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                        {extractedContacts.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="p-6 text-center text-slate-500 dark:text-slate-400">
                              No contacts extracted yet.
                            </td>
                          </tr>
                        ) : (
                          extractedContacts.slice(0, 500).map((c, idx) => (
                            <tr
                              key={idx}
                              onClick={() => handleCopySingleEmail(c.email)}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                            >
                              <td className="p-2.5 text-slate-500">{c.idx}</td>
                              <td className="p-2.5 text-sky-600 dark:text-sky-400 font-semibold">{c.email}</td>
                              <td className="p-2.5 text-slate-700 dark:text-slate-300">{c.name || '—'}</td>
                              <td className="p-2.5 text-slate-500 dark:text-slate-400">@{c.domain}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SUB-VIEW B: PERMANENT VAULT AUTO-RUN & ALL DATA EXCEL CRM (INSIDE IMAP TAB) */}
          {imapSubView === 'vault' && mode !== 'sheet' && (
            <div className="space-y-4">
              {/* Vault Stats & Controls Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Registered Vault Accounts
                    </div>
                    <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {accounts.length}
                    </div>
                  </div>
                  <Users className="w-5 h-5 text-sky-600 dark:text-sky-400" />
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Completed / Pending
                    </div>
                    <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {completedCount} <span className="text-sm font-normal text-slate-400">/ {pendingCount + inProgressCount}</span>
                    </div>
                  </div>
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                </div>

                <div
                  onClick={() => {
                    setInspectorAccountFilter(null);
                    setIsLiveInspectorOpen(true);
                  }}
                  className="rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/30 p-4 flex items-center justify-between cursor-pointer hover:border-sky-500 transition"
                  title="Inspect live vault data"
                >
                  <div>
                    <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-sky-500 animate-ping" />
                      ALL DATA (PERMANENT)
                    </div>
                    <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {records.length}
                    </div>
                  </div>
                  <Layers className="w-5 h-5 text-sky-600 dark:text-sky-400" />
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs">
                    <Filter className="w-3.5 h-3.5 text-slate-400" />
                    <select
                      value={mailboxScope}
                      onChange={(e) => setMailboxScope(e.target.value as 'All Mail' | 'INBOX Only' | 'Sent Mail')}
                      className="flex-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
                    >
                      <option value="All Mail">All Mail (Inbox + Sent)</option>
                      <option value="INBOX Only">INBOX Only</option>
                      <option value="Sent Mail">Sent Mail Only</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleStepExtractClick}
                    disabled={loading || isAutoRunning}
                    className="w-full py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                  >
                    {loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    <span>Step Extract Next Account</span>
                  </button>
                </div>
              </div>

              {/* Register Accounts into Permanent Background Vault */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Register Senders to Permanent Extraction Vault
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Format 1 (<code className="font-mono">host|username|password</code>) &amp; Format 2 (
                      <code className="font-mono">username|password|</code>). Never auto-deleted; tracks UID checkpoints.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenSecurityModal()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <Key className="w-3.5 h-3.5" /> 1-Click 2FA &amp; Passwords
                  </button>
                </div>
                <form onSubmit={handlePipeImport} className="space-y-3">
                  <textarea
                    value={rawTextImport}
                    onChange={(e) => setRawTextImport(e.target.value)}
                    rows={3}
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                    placeholder={'smtp.gmail.com|user@gmail.com|app_password\nuser@gmail.com|app_password|'}
                    required
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                    >
                      Register Accounts to Vault
                    </button>
                    {importStatus && (
                      <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        {importStatus}
                      </span>
                    )}
                  </div>
                </form>
              </div>

              {/* Registered Vault Accounts Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Registered Extraction Accounts ({accounts.length})
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    UID Incremental Resume Ready
                  </span>
                </div>
                <div className="overflow-x-auto max-h-[300px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                      <tr>
                        <th className="p-3">EMAIL / IMAP</th>
                        <th className="p-3 w-28">STATUS</th>
                        <th className="p-3 w-28">FOLDER</th>
                        <th className="p-3 w-24">LAST UID</th>
                        <th className="p-3 w-28">DATA</th>
                        <th className="p-3 w-40">2FA / RESUME</th>
                        <th className="p-3 w-24">UPDATED</th>
                        <th className="p-3 w-14 text-center">DEL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {accounts.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="p-6 text-center text-slate-500 dark:text-slate-400">
                            No accounts registered in vault yet.
                          </td>
                        </tr>
                      ) : (
                        accounts.map((acc) => {
                          const accRecords = records.filter((r) => r.account_id === acc.account_id);
                          return (
                            <tr key={acc.account_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="p-3">
                                <div className="font-semibold text-slate-900 dark:text-slate-100">{acc.email}</div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                  {acc.imap_host || 'auto'}
                                </div>
                              </td>
                              <td className="p-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                    acc.status === 'COMPLETED'
                                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                      : acc.status === 'IN_PROGRESS'
                                      ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400 animate-pulse'
                                      : acc.status === 'FAILED'
                                      ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {acc.status}
                                </span>
                              </td>
                              <td className="p-3 font-mono text-slate-600 dark:text-slate-300">
                                {acc.current_folder || mailboxScope}
                              </td>
                              <td className="p-3 font-mono text-sky-600 dark:text-sky-400 font-semibold">
                                {acc.last_uid || 0}
                              </td>
                              <td className="p-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInspectorAccountFilter(acc.account_id);
                                    setIsLiveInspectorOpen(true);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-mono text-slate-800 dark:text-slate-200"
                                >
                                  <Eye className="w-3 h-3" /> {accRecords.length}
                                </button>
                              </td>
                              <td className="p-3">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenSecurityModal(acc)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                                  >
                                    <ShieldCheck className="w-3 h-3 text-sky-500" /> 2FA
                                  </button>
                                  {(acc.status === 'FAILED' || acc.status === 'COMPLETED') && (
                                    <button
                                      type="button"
                                      onClick={() => void handleRequeueAccount(acc, false)}
                                      className="px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 text-[11px] font-medium"
                                    >
                                      Resume
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="p-3 font-mono text-slate-500 dark:text-slate-400">
                                {formatTime(acc.updated_at)}
                              </td>
                              <td className="p-3 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAccount(acc.account_id, acc.email)}
                                  className="p-1 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-500"
                                  title="Manually delete account"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* ALL DATA Excel CRM Sheet Toolbar + Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>ALL DATA Spreadsheet (Permanent CRM View)</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Click any row or email to copy · Never auto-cleared unless manually deleted.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsBulkImportOpen(!isBulkImportOpen)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {isBulkImportOpen ? 'Hide Bulk Upload' : 'Bulk Sheet Import'}
                    </button>
                    <button
                      type="button"
                      onClick={handleCheckActiveStatus}
                      disabled={loading}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                    >
                      <CheckCheck className="w-3.5 h-3.5" /> Check Active Status
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyAllEmailsOnly}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy All Emails
                    </button>
                    <button
                      type="button"
                      onClick={handleExportCSV}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500 hover:bg-amber-400 text-slate-950"
                    >
                      <Download className="w-3.5 h-3.5" /> Export CSV
                    </button>
                  </div>
                </div>

                {isBulkImportOpen && (
                  <form
                    onSubmit={handleBulkContactsUpload}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="md:col-span-2">
                        <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                          Paste Raw Emails / Contact Rows (Deduped automatically):
                        </label>
                        <textarea
                          value={bulkDataText}
                          onChange={(e) => setBulkDataText(e.target.value)}
                          rows={4}
                          placeholder={'John Doe, john@example.com\nSarah Connor | sarah@enterprise.io\nclient101@gmail.com'}
                          className="w-full rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                          required
                        />
                      </div>
                      <div className="flex flex-col justify-between gap-2">
                        <div>
                          <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                            List Source Tag:
                          </label>
                          <input
                            type="text"
                            value={bulkSourceTag}
                            onChange={(e) => setBulkSourceTag(e.target.value)}
                            className="w-full rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={bulkImportLoading || !bulkDataText.trim()}
                          className="w-full py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          {bulkImportLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                          Import to ALL DATA
                        </button>
                      </div>
                    </div>
                    {bulkImportResult && (
                      <div className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                        {bulkImportResult}
                      </div>
                    )}
                  </form>
                )}

                {/* Search & Domain Filter */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                    <Search className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search by User Name, Email, Domain, or Account..."
                      className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <AtSign className="w-3.5 h-3.5 text-slate-400" />
                    <select
                      value={domainFilter}
                      onChange={(e) => setDomainFilter(e.target.value)}
                      className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-100"
                    >
                      <option value="">All Domains ({records.length})</option>
                      {uniqueDomains.map((dom) => (
                        <option key={dom} value={dom}>
                          @{dom}
                        </option>
                      ))}
                    </select>
                    {copiedStatus && (
                      <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded">
                        {copiedStatus}
                      </span>
                    )}
                  </div>
                </div>

                {/* Excel Table */}
                <div className="overflow-x-auto max-h-[500px] border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                      <tr>
                        <th className="p-2.5 w-16">#ID</th>
                        <th className="p-2.5 w-40">NAME</th>
                        <th className="p-2.5">EMAIL</th>
                        <th className="p-2.5 w-32">DOMAIN</th>
                        <th className="p-2.5 w-24">STATUS</th>
                        <th className="p-2.5 w-28">SOURCE</th>
                        <th className="p-2.5 w-28">ACCOUNT</th>
                        <th className="p-2.5 w-24">TIME</th>
                        <th className="p-2.5 w-12 text-center">DEL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {filteredRecords.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="p-6 text-center text-slate-500 dark:text-slate-400">
                            No contact records yet.
                          </td>
                        </tr>
                      ) : (
                        paginatedRecords.map((rec) => {
                          const contact = parseContactData(rec.record_data);
                          const isSelected = selectedRowId === rec.id;
                          return (
                            <tr
                              key={rec.id}
                              onClick={() => {
                                setSelectedRowId(rec.id);
                                handleCopyRow(rec);
                              }}
                              className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                                isSelected ? 'bg-sky-50 dark:bg-sky-950/30' : ''
                              }`}
                            >
                              <td className="p-2.5 font-mono text-slate-500">#{rec.id}</td>
                              <td className="p-2.5 text-slate-800 dark:text-slate-200">
                                <span className="inline-flex items-center gap-1">
                                  <User className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate max-w-[140px]">{contact.name || 'Contact'}</span>
                                </span>
                              </td>
                              <td className="p-2.5 font-mono font-semibold text-sky-600 dark:text-sky-400">
                                <div className="flex items-center justify-between gap-2">
                                  <span>{contact.email || rec.record_key}</span>
                                  {contact.email && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleCopySingleEmail(contact.email as string);
                                      }}
                                      className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400"
                                      title="Copy email only"
                                    >
                                      <Copy className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="p-2.5 font-mono text-slate-600 dark:text-slate-300">
                                @{contact.domain || 'domain'}
                              </td>
                              <td className="p-2.5">
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                                  {contact.status || 'ACTIVE'}
                                </span>
                              </td>
                              <td className="p-2.5 font-mono text-slate-500 dark:text-slate-400">
                                {contact.source || 'INBOX'}
                              </td>
                              <td className="p-2.5 font-mono text-slate-500 dark:text-slate-400">
                                {rec.account_id}
                              </td>
                              <td className="p-2.5 font-mono text-slate-500 dark:text-slate-400">
                                {formatTime(rec.created_at)}
                              </td>
                              <td className="p-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteRecord(rec.id);
                                  }}
                                  className="p-1 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-500"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pagination + Sheet Push */}
                {(filteredRecords.length > RECORDS_PER_PAGE || (allowEdit && onAppendRowsToSheet)) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                    <span>
                      Showing {(safeRecordsPage - 1) * RECORDS_PER_PAGE + 1}–
                      {Math.min(safeRecordsPage * RECORDS_PER_PAGE, filteredRecords.length)} of{' '}
                      {filteredRecords.length} ({sheetRows.length ? `Sheet: ${sheetRows.length}` : 'Vault CRM'})
                    </span>
                    <div className="flex items-center gap-2">
                      {allowEdit && onAppendRowsToSheet && (
                        <button
                          type="button"
                          onClick={handlePushFilteredToWorksheet}
                          className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px]"
                        >
                          Push to Worksheet
                        </button>
                      )}
                      {filteredRecords.length > RECORDS_PER_PAGE && (
                        <>
                          <button
                            type="button"
                            disabled={safeRecordsPage <= 1}
                            onClick={() => setRecordsPage((p) => Math.max(1, p - 1))}
                            className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 disabled:opacity-40"
                          >
                            Prev
                          </button>
                          <span>
                            Page {safeRecordsPage} / {totalRecordPages}
                          </span>
                          <button
                            type="button"
                            disabled={safeRecordsPage >= totalRecordPages}
                            onClick={() => setRecordsPage((p) => Math.min(totalRecordPages, p + 1))}
                            className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 disabled:opacity-40"
                          >
                            Next
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: DESKTOP REPORTS ==================== */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-amber-500" />
                <span>Desktop Reports Directory (MH_it_Reports/)</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                All verified SMTP results, IMAP extraction CSVs, and logs are saved here cleanly.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {mode !== 'sheet' && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile('/api/mh-it/windows-app-zip', 'MH_it_Windows_Desktop_App.zip')
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white"
                  >
                    <Download className="w-3.5 h-3.5" /> Windows PC App (.zip)
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await safeFetchJson('/api/mh-it/reports/save-to-desktop', {
                        method: 'POST',
                        body: JSON.stringify({}),
                      });
                      if (res?.desktopMirrored) {
                        onNotify('Mirrored all reports to Windows Desktop MH_it_Reports/', 'info');
                      } else {
                        onNotify('Saved in workspace reports; download directly below.', 'info');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white"
                  >
                    <Download className="w-3.5 h-3.5" /> Sync to Desktop
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await safeFetchJson('/api/mh-it/reports/open-desktop-folder', { method: 'POST' });
                      if (res) onNotify('Opened Windows Desktop reports folder.', 'info');
                      else onNotify('Windows Bridge is offline on this PC.', 'error');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> Open Folder
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void fetchData()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>
          </div>

          {previewReport && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100">
                  {previewReport.filename}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewReport(null)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-800 dark:text-slate-200 max-h-64 overflow-auto whitespace-pre-wrap">
                {previewReport.content}
              </pre>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                <tr>
                  <th className="p-3.5">REPORT FILE NAME</th>
                  <th className="p-3.5 w-28">SIZE</th>
                  <th className="p-3.5 w-44">UPDATED AT</th>
                  <th className="p-3.5 w-52 text-center">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                {reports.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-8 text-center text-slate-500 dark:text-slate-400">
                      No report files generated yet.
                    </td>
                  </tr>
                ) : (
                  reports.map((f, idx) => (
                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="p-3.5 text-slate-900 dark:text-slate-100 font-semibold flex items-center gap-2">
                        <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                        <span>{f.filename}</span>
                      </td>
                      <td className="p-3.5 text-slate-500 dark:text-slate-400">{formatFileSize(f.size)}</td>
                      <td className="p-3.5 text-slate-500 dark:text-slate-400">
                        {new Date(f.updated_at).toLocaleString()}
                      </td>
                      <td className="p-3.5 text-center">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              const apiBase =
                                mode === 'sheet' && sheetId
                                  ? `/api/sheets/public/${sheetId}/mh-it/reports/${encodeURIComponent(f.filename)}`
                                  : `/api/mh-it/reports/${encodeURIComponent(f.filename)}`;
                              const data = await safeFetchJson(apiBase);
                              if (data?.content !== undefined) {
                                setPreviewReport({ filename: f.filename, content: String(data.content) });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs"
                          >
                            <Eye className="w-3 h-3" /> View
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownloadReportFile(f)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs"
                          >
                            <Download className="w-3 h-3" /> Download
                          </button>
                          {mode !== 'sheet' && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await safeFetchJson(
                                  `/api/mh-it/reports/${encodeURIComponent(f.filename)}`,
                                  { method: 'DELETE' }
                                );
                                if (res?.deleted) void fetchData();
                              }}
                              className="p-1 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-500"
                              title="Delete report file"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== 1-CLICK 2FA & PASSWORD SECURITY MODAL ==================== */}
      {isSecurityLinksModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-500/10 flex items-center justify-center text-sky-600 dark:text-sky-400">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    1-Click 2FA Setup, App Passwords &amp; Security Links
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Target Account:{' '}
                    <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">
                      {securityModalAccount?.email || 'Select Account'}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsSecurityLinksModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {accounts.length > 1 && (
                <div>
                  <label className="text-xs font-medium text-slate-500 dark:text-slate-400 block mb-1">
                    Select Account:
                  </label>
                  <select
                    value={securityModalAccount?.account_id || ''}
                    onChange={(e) => {
                      const found = accounts.find((a) => a.account_id === e.target.value);
                      if (found) {
                        setSecurityModalAccount(found);
                        setLiveTestResult(null);
                      }
                    }}
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  >
                    {accounts.map((a) => (
                      <option key={a.account_id} value={a.account_id}>
                        {a.email} ({a.status})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => securityModalAccount && void handleOpenAllSecurityLinks(securityModalAccount.email)}
                  disabled={!securityModalAccount}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-40"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open All Security Links
                </button>
                <button
                  type="button"
                  onClick={() => securityModalAccount && void handleTestAccountLiveStatus(securityModalAccount.account_id)}
                  disabled={!securityModalAccount || testingLiveStatus}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40"
                >
                  {testingLiveStatus ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                  Auto-Detect &amp; Verify Now
                </button>
                {autoDetectOnReturn && (
                  <span className="text-[11px] font-mono text-sky-600 dark:text-sky-400 bg-sky-500/10 px-2.5 py-1 rounded">
                    Auto-Detect Armed
                  </span>
                )}
              </div>

              {liveTestResult && (
                <div
                  className={`p-3 rounded-xl border text-xs font-mono flex items-start gap-2 ${
                    liveTestResult.success
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {liveTestResult.success ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <div>{liveTestResult.detail}</div>
                </div>
              )}

              <div className="space-y-2">
                {securityModalAccount ? (
                  getSecurityLinksForEmail(securityModalAccount.email).map((link) => (
                    <a
                      key={link.id}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        setAutoDetectOnReturn(true);
                        if (mode !== 'sheet') {
                          void safeFetchJson('/api/accounts/open-google', {
                            method: 'POST',
                            body: JSON.stringify({
                              email: securityModalAccount.email,
                              actionLabel: link.title,
                              url: link.url,
                            }),
                          });
                        }
                      }}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-sky-500 flex items-center justify-between transition"
                    >
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          <span>{link.title}</span>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {link.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{link.desc}</p>
                      </div>
                      <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
                    </a>
                  ))
                ) : (
                  <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    Register an account in the Vault first.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== LIVE DATA INSPECTOR MODAL ==================== */}
      {isLiveInspectorOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-4xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 font-mono">
                Live Vault Data Inspector {inspectorAccountFilter ? `(${inspectorAccountFilter})` : '(All Accounts)'}
              </h3>
              <button
                type="button"
                onClick={() => setIsLiveInspectorOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                value={inspectorSearch}
                onChange={(e) => setInspectorSearch(e.target.value)}
                placeholder="Search vault records..."
                className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              />
              <span className="text-xs font-mono text-sky-600 dark:text-sky-400 whitespace-nowrap">
                {inspectorRecords.length} records
              </span>
            </div>
            <div className="p-4 overflow-y-auto flex-1 font-mono text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="p-2">#ID</th>
                    <th className="p-2">NAME</th>
                    <th className="p-2">EMAIL</th>
                    <th className="p-2">DOMAIN</th>
                    <th className="p-2">FOLDER</th>
                    <th className="p-2">ACCOUNT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {inspectorRecords.slice(0, 100).map((r) => {
                    const c = parseContactData(r.record_data);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="p-2 text-slate-500">#{r.id}</td>
                        <td className="p-2 text-slate-900 dark:text-slate-100">{c.name || 'Contact'}</td>
                        <td className="p-2 text-sky-600 dark:text-sky-400 font-semibold">{c.email || r.record_key}</td>
                        <td className="p-2 text-slate-600 dark:text-slate-300">@{c.domain}</td>
                        <td className="p-2 text-slate-500 dark:text-slate-400">{c.source || 'INBOX'}</td>
                        <td className="p-2 text-slate-500 dark:text-slate-400">{r.account_id}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
