import {
  Activity,
  Check,
  Code2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Folder,
  FolderOpen,
  FolderPlus,
  KeyRound,
  LayoutGrid,
  Link2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AdminCustomSheetDetail,
  BrandingThemeId,
  CustomSheetSummary,
  Lang,
  ShareTrackerSnapshot,
  SheetAccessLog,
  SheetFolderRecord,
  UnlockedCustomSheet,
} from '../types';
import { authFetch, downloadProtectedFile } from '../utils/authFetch';
import { triggerBrowserTextDownload } from '../utils/desktopReportSave';
import { SharedExcelSheetPage } from './SharedExcelSheetPage';

interface Props {
  lang: Lang;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

const FOLDER_COLOR_DOT: Record<BrandingThemeId, string> = {
  amber: 'bg-amber-500',
  emerald: 'bg-emerald-500',
  sky: 'bg-sky-500',
  violet: 'bg-violet-500',
  rose: 'bg-rose-500',
};

const FOLDER_COLORS: Array<{ id: BrandingThemeId; label: string }> = [
  { id: 'amber', label: 'Amber' },
  { id: 'emerald', label: 'Emerald' },
  { id: 'sky', label: 'Sky' },
  { id: 'violet', label: 'Violet' },
  { id: 'rose', label: 'Rose' },
];

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getEventLabel(eventType: SheetAccessLog['eventType'], lang: Lang): string {
  switch (eventType) {
    case 'created':
      return lang === 'bn' ? 'শীট তৈরি' : 'CREATED';
    case 'link_opened':
      return lang === 'bn' ? 'লিংক ভিজিট' : 'LINK VISIT';
    case 'unlocked':
      return lang === 'bn' ? 'আনলক সফল' : 'UNLOCKED';
    case 'unlock_failed':
      return lang === 'bn' ? 'ভুল পাসওয়ার্ড' : 'WRONG PW';
    case 'rows_saved':
      return lang === 'bn' ? 'ডাটা সেভ' : 'ROWS SAVED';
    case 'auto_check':
      return lang === 'bn' ? 'রিয়েল অটো-চেক' : 'AUTO-CHECK';
    case 'csv_exported':
      return lang === 'bn' ? 'CSV এক্সপোর্ট' : 'CSV EXPORT';
    case 'admin_updated':
      return lang === 'bn' ? 'Admin আপডেট' : 'ADMIN EDIT';
    default:
      return String(eventType).toUpperCase();
  }
}

function getEventTone(eventType: SheetAccessLog['eventType']): string {
  switch (eventType) {
    case 'unlocked':
    case 'auto_check':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'unlock_failed':
      return 'text-red-600 dark:text-red-400';
    case 'admin_updated':
    case 'created':
      return 'text-amber-600 dark:text-amber-400';
    default:
      return 'text-sky-600 dark:text-sky-400';
  }
}

export const AdminShareTrackerPanel: React.FC<Props> = ({ lang, onNotify }) => {
  const [snapshot, setSnapshot] = useState<ShareTrackerSnapshot>({
    folders: [],
    sheets: [],
    logs: [],
    workers: [],
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Filter states persisted across page reloads
  const [selectedFolderFilter, setSelectedFolderFilter] = useState<string>(() => {
    if (typeof window === 'undefined') return 'all';
    try {
      return window.sessionStorage.getItem('elis_share_folder_filter') || 'all';
    } catch {
      return 'all';
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused'>(() => {
    if (typeof window === 'undefined') return 'all';
    try {
      const saved = window.sessionStorage.getItem('elis_share_status_filter');
      return saved === 'active' || saved === 'paused' ? saved : 'all';
    } catch {
      return 'all';
    }
  });
  const [logEventFilter, setLogEventFilter] = useState<string>('all');
  const [logSheetFilter, setLogSheetFilter] = useState<string>('all');

  useEffect(() => {
    try {
      window.sessionStorage.setItem('elis_share_folder_filter', selectedFolderFilter);
    } catch {
      // ignore
    }
  }, [selectedFolderFilter]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem('elis_share_status_filter', statusFilter);
    } catch {
      // ignore
    }
  }, [statusFilter]);

  // New / Edit Folder Modal
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [editingFolder, setEditingFolder] = useState<SheetFolderRecord | null>(null);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderColorInput, setFolderColorInput] = useState<BrandingThemeId>('amber');
  const [folderDescInput, setFolderDescInput] = useState('');

  // Quick Create Sheet inside Share Tracker
  const [showCreateSheetModal, setShowCreateSheetModal] = useState(false);
  const [newSheetTitle, setNewSheetTitle] = useState('');
  const [newSheetPassword, setNewSheetPassword] = useState('');
  const [newSheetFolderId, setNewSheetFolderId] = useState('');
  const [newSheetWorker, setNewSheetWorker] = useState('');
  const [newSheetAllowEdit, setNewSheetAllowEdit] = useState(true);
  const [newSheetAllowCheck, setNewSheetAllowCheck] = useState(true);
  const [createdSheetInfo, setCreatedSheetInfo] = useState<{
    id: string;
    title: string;
    url: string;
    password: string;
  } | null>(null);

  // Embedded Excel Worksheet + MH.it Tools Workspace inside Admin Share Track
  const [activeEmbeddedWorkspace, setActiveEmbeddedWorkspace] = useState<{
    sheetToken: string;
    sheet: UnlockedCustomSheet;
  } | null>(null);
  const [openingEmbeddedId, setOpeningEmbeddedId] = useState<string | null>(null);
  const [embeddedDark, setEmbeddedDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true
  );
  const [embeddedLang, setEmbeddedLang] = useState<Lang>(lang);
  useEffect(() => {
    setEmbeddedLang(lang);
  }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.sessionStorage.getItem('elis_share_embedded_workspace');
      if (!raw) return;
      const parsed = JSON.parse(raw) as { sheetId?: string; sheetToken?: string };
      if (!parsed.sheetId || !parsed.sheetToken) return;
      void (async () => {
        try {
          const res = await fetch(
            `/api/sheets/public/${encodeURIComponent(parsed.sheetId!)}/rows`,
            {
              headers: { Authorization: `Bearer ${parsed.sheetToken}` },
            }
          );
          if (!res.ok) {
            window.sessionStorage.removeItem('elis_share_embedded_workspace');
            return;
          }
          const data = (await res.json()) as { sheet?: UnlockedCustomSheet };
          if (data.sheet) {
            setActiveEmbeddedWorkspace({
              sheetToken: parsed.sheetToken!,
              sheet: data.sheet,
            });
          }
        } catch {
          // ignore transient reload failure
        }
      })();
    } catch {
      // ignore storage errors
    }
  }, []);

  // Full Source Code Viewer & Download Modal
  const [downloadingCode, setDownloadingCode] = useState(false);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [loadingCodeFiles, setLoadingCodeFiles] = useState(false);
  const [codeFiles, setCodeFiles] = useState<
    Array<{ path: string; label: string; content: string }>
  >([]);
  const [selectedCodePath, setSelectedCodePath] = useState<string>(
    'src/components/SharedExcelSheetPage.tsx'
  );

  // Sheet Inspector & Admin Settings Modal
  const [inspectDetail, setInspectDetail] = useState<AdminCustomSheetDetail | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editFolderId, setEditFolderId] = useState('');
  const [editWorker, setEditWorker] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [editAllowEdit, setEditAllowEdit] = useState(true);
  const [editAllowCheck, setEditAllowCheck] = useState(true);
  const [editEnabled, setEditEnabled] = useState(true);

  // 2-step delete confirmation IDs (avoids window.confirm)
  const [confirmDeleteSheetId, setConfirmDeleteSheetId] = useState<string | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      const res = await authFetch('/api/share-tracker');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load share tracker');
      setSnapshot(data as ShareTrackerSnapshot);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load share tracker', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  function copyToClipboard(text: string, label: string) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.className = 'fixed opacity-0 pointer-events-none';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    onNotify(lang === 'bn' ? `${label} কপি হয়েছে।` : `${label} copied.`);
  }

  const folderMap = useMemo(() => {
    const m = new Map<string, SheetFolderRecord>();
    for (const f of snapshot.folders) m.set(f.id, f);
    return m;
  }, [snapshot.folders]);

  const metrics = useMemo(() => {
    let activeCount = 0;
    let pausedCount = 0;
    let totalUnlocks = 0;
    let totalFailed = 0;
    let totalGood = 0;
    let totalIssues = 0;
    for (const s of snapshot.sheets) {
      if (s.enabled !== false) activeCount++;
      else pausedCount++;
      totalUnlocks += Number(s.unlockCount || 0);
      totalFailed += Number(s.failedUnlockCount || 0);
      totalGood += Number(s.goodCount || 0);
      totalIssues += Number(s.issueCount || 0);
    }
    return {
      totalSheets: snapshot.sheets.length,
      activeCount,
      pausedCount,
      totalUnlocks,
      totalFailed,
      totalGood,
      totalIssues,
    };
  }, [snapshot.sheets]);

  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let uncategorized = 0;
    for (const s of snapshot.sheets) {
      if (s.folderId && folderMap.has(s.folderId)) {
        counts.set(s.folderId, (counts.get(s.folderId) || 0) + 1);
      } else {
        uncategorized++;
      }
    }
    return { counts, uncategorized };
  }, [snapshot.sheets, folderMap]);

  const filteredSheets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.sheets.filter((s) => {
      if (selectedFolderFilter === 'uncategorized') {
        if (s.folderId && folderMap.has(s.folderId)) return false;
      } else if (selectedFolderFilter !== 'all') {
        if (s.folderId !== selectedFolderFilter) return false;
      }
      if (statusFilter === 'active' && s.enabled === false) return false;
      if (statusFilter === 'paused' && s.enabled !== false) return false;
      if (q) {
        const match =
          s.title.toLowerCase().includes(q) ||
          s.id.toLowerCase().includes(q) ||
          (s.assignedWorker || '').toLowerCase().includes(q) ||
          (s.notes || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [snapshot.sheets, selectedFolderFilter, statusFilter, searchQuery, folderMap]);

  const filteredLogs = useMemo(() => {
    return snapshot.logs.filter((log) => {
      if (logEventFilter !== 'all' && log.eventType !== logEventFilter) return false;
      if (logSheetFilter !== 'all' && log.sheetId !== logSheetFilter) return false;
      if (
        selectedFolderFilter !== 'all' &&
        selectedFolderFilter !== 'uncategorized' &&
        log.folderId !== selectedFolderFilter &&
        logSheetFilter === 'all'
      ) {
        return false;
      }
      return true;
    });
  }, [snapshot.logs, logEventFilter, logSheetFilter, selectedFolderFilter]);

  function openNewFolderModal() {
    setEditingFolder(null);
    setFolderNameInput('');
    setFolderColorInput('amber');
    setFolderDescInput('');
    setShowFolderModal(true);
  }

  function openEditFolderModal(folder: SheetFolderRecord) {
    setEditingFolder(folder);
    setFolderNameInput(folder.name);
    setFolderColorInput(folder.color || 'amber');
    setFolderDescInput(folder.description || '');
    setShowFolderModal(true);
  }

  async function handleSaveFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!folderNameInput.trim()) return;
    setBusy(true);
    try {
      const url = editingFolder
        ? `/api/sheet-folders/${editingFolder.id}`
        : '/api/sheet-folders';
      const method = editingFolder ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: folderNameInput.trim(),
          color: folderColorInput,
          description: folderDescInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save folder');
      setShowFolderModal(false);
      await loadSnapshot();
      onNotify(
        editingFolder
          ? lang === 'bn'
            ? `"${folderNameInput.trim()}" ফোল্ডার আপডেট হয়েছে।`
            : `Updated folder "${folderNameInput.trim()}".`
          : lang === 'bn'
          ? `"${folderNameInput.trim()}" ফোল্ডার তৈরি হয়েছে।`
          : `Created folder "${folderNameInput.trim()}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Folder save failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteFolder(id: string) {
    setBusy(true);
    try {
      const res = await authFetch(`/api/sheet-folders/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete folder failed');
      setConfirmDeleteFolderId(null);
      if (selectedFolderFilter === id) {
        setSelectedFolderFilter('all');
      }
      await loadSnapshot();
      onNotify(
        lang === 'bn'
          ? 'ফোল্ডার ডিলিট হয়েছে (ভেতরের শীট Uncategorized-এ রয়েছে)।'
          : 'Folder deleted (sheets moved to Uncategorized).'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete folder', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateQuickSheet(e: React.FormEvent) {
    e.preventDefault();
    if (!newSheetTitle.trim() || newSheetPassword.length < 3) return;
    setBusy(true);
    try {
      const res = await authFetch('/api/sheets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newSheetTitle.trim(),
          password: newSheetPassword,
          folderId: newSheetFolderId || undefined,
          assignedWorker: newSheetWorker.trim() || undefined,
          allowEdit: newSheetAllowEdit,
          allowCheck: newSheetAllowCheck,
          rows: [],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.sheet) throw new Error(data.error || 'Failed to create sheet');
      const linkUrl = `${window.location.origin}/?sheet=${data.sheet.id}`;
      setCreatedSheetInfo({
        id: data.sheet.id,
        title: data.sheet.title,
        url: linkUrl,
        password: newSheetPassword,
      });
      setNewSheetTitle('');
      setNewSheetPassword('');
      setNewSheetWorker('');
      await loadSnapshot();
      onNotify(
        lang === 'bn'
          ? `"${data.sheet.title}" শীট লিংক তৈরি হয়েছে।`
          : `Created sheet "${data.sheet.title}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Create sheet failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickPatchSheet(
    sheet: CustomSheetSummary,
    patch: { folderId?: string | null; enabled?: boolean; assignedWorker?: string | null },
    successMsg: string
  ) {
    setBusy(true);
    try {
      const res = await authFetch(`/api/sheets/${sheet.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed');
      await loadSnapshot();
      onNotify(successMsg);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenInspect(sheet: CustomSheetSummary) {
    setInspectLoading(true);
    try {
      const res = await authFetch(`/api/sheets/${sheet.id}`);
      const data = await res.json();
      if (!res.ok || !data.sheet) throw new Error(data.error || 'Failed to inspect sheet');
      const detail = data.sheet as AdminCustomSheetDetail;
      setInspectDetail(detail);
      setEditTitle(detail.title);
      setEditFolderId(detail.folderId || '');
      setEditWorker(detail.assignedWorker || '');
      setEditNotes(detail.notes || '');
      setEditNewPassword('');
      setEditAllowEdit(detail.allowEdit);
      setEditAllowCheck(detail.allowCheck);
      setEditEnabled(detail.enabled !== false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load sheet details', 'error');
    } finally {
      setInspectLoading(false);
    }
  }

  async function handleSaveInspectSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!inspectDetail) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/sheets/${inspectDetail.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle.trim(),
          folderId: editFolderId || null,
          assignedWorker: editWorker.trim() || null,
          notes: editNotes.trim() || null,
          allowEdit: editAllowEdit,
          allowCheck: editAllowCheck,
          enabled: editEnabled,
          ...(editNewPassword ? { password: editNewPassword } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');
      if (data.detail) {
        setInspectDetail(data.detail as AdminCustomSheetDetail);
      }
      setEditNewPassword('');
      await loadSnapshot();
      onNotify(
        lang === 'bn'
          ? `"${editTitle.trim()}" শীটের সেটিংস সংরক্ষণ হয়েছে।`
          : `Saved settings for "${editTitle.trim()}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSheet(id: string) {
    setBusy(true);
    try {
      const res = await authFetch(`/api/sheets/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      setConfirmDeleteSheetId(null);
      if (inspectDetail?.id === id) setInspectDetail(null);
      await loadSnapshot();
      onNotify(lang === 'bn' ? 'শেয়ার শীট ডিলিট হয়েছে।' : 'Shared sheet deleted.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  function handleToggleEmbeddedDark() {
    setEmbeddedDark((prev) => {
      const next = !prev;
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('dark', next);
      }
      return next;
    });
  }

  async function handleOpenSheetInside(sheetId: string) {
    setOpeningEmbeddedId(sheetId);
    try {
      const res = await authFetch(`/api/sheets/${encodeURIComponent(sheetId)}/admin-session`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || !data.sheetToken || !data.sheet) {
        throw new Error(data.error || 'Failed to open workspace inside manager');
      }
      setInspectDetail(null);
      setShowCreateSheetModal(false);
      try {
        window.sessionStorage.setItem(
          'elis_share_embedded_workspace',
          JSON.stringify({
            sheetId: (data.sheet as UnlockedCustomSheet).id,
            sheetToken: data.sheetToken as string,
          })
        );
      } catch {
        // ignore storage error
      }
      setActiveEmbeddedWorkspace({
        sheetToken: data.sheetToken as string,
        sheet: data.sheet as UnlockedCustomSheet,
      });
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to open worksheet inside manager',
        'error'
      );
    } finally {
      setOpeningEmbeddedId(null);
    }
  }

  async function handleDownloadWorkspaceCode() {
    setDownloadingCode(true);
    try {
      await downloadProtectedFile(
        '/api/sheets/export-workspace-code',
        'MH_it_Sheet_Workspace_Code.zip'
      );
      onNotify(
        lang === 'bn'
          ? 'ফুল ওয়ার্কশিট + MH.it Tools কোড (.zip) ডাউনলোড শুরু হয়েছে!'
          : 'Downloaded MH_it_Sheet_Workspace_Code.zip!'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Code download failed', 'error');
    } finally {
      setDownloadingCode(false);
    }
  }

  async function handleOpenCodeViewer() {
    setShowCodeModal(true);
    if (codeFiles.length > 0) return;
    setLoadingCodeFiles(true);
    try {
      const res = await authFetch('/api/sheets/workspace-source');
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.files)) {
        throw new Error(data.error || 'Failed to load source code');
      }
      setCodeFiles(data.files);
      if (data.files.length > 0) {
        setSelectedCodePath(data.files[0].path);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load source code', 'error');
    } finally {
      setLoadingCodeFiles(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse"
            />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {activeEmbeddedWorkspace ? (
        <SharedExcelSheetPage
          sheetId={activeEmbeddedWorkspace.sheet.id}
          lang={embeddedLang}
          onToggleLang={setEmbeddedLang}
          dark={embeddedDark}
          onToggleDark={handleToggleEmbeddedDark}
          embedded
          initialToken={activeEmbeddedWorkspace.sheetToken}
          initialSheet={activeEmbeddedWorkspace.sheet}
          onCloseEmbedded={() => {
            try {
              window.sessionStorage.removeItem('elis_share_embedded_workspace');
            } catch {
              // ignore
            }
            setActiveEmbeddedWorkspace(null);
          }}
          onRowsSaved={() => void loadSnapshot()}
          onDownloadCode={() => void handleDownloadWorkspaceCode()}
          onViewCode={() => void handleOpenCodeViewer()}
        />
      ) : (
        <>
          {/* Header Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {lang === 'bn'
                  ? 'Admin শেয়ার ট্র্যাক ও ফোল্ডার ম্যানেজার'
                  : 'Admin Share Track & Folder Manager'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {lang === 'bn'
                  ? 'শুধু Master Admin-এর জন্য: ওয়ার্কার লিংক ফোল্ডারে সাজান, এই প্যানেলের ভেতরেই শীট খুলুন এবং ফুল কোড দেখুন বা ডাউনলোড করুন।'
                  : 'Master Admin only: organize shared worker links, open any Excel Worksheet + MH.it Tools directly inside this panel, or view & download the full source code.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleOpenCodeViewer()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <Code2 className="w-3.5 h-3.5 text-sky-500" />
                <span>{lang === 'bn' ? 'ফুল কোড দেখুন' : 'Full Code'}</span>
              </button>
              <button
                type="button"
                disabled={downloadingCode}
                onClick={() => void handleDownloadWorkspaceCode()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
              >
                <Download className={`w-3.5 h-3.5 ${downloadingCode ? 'animate-bounce' : ''}`} />
                <span>
                  {downloadingCode
                    ? lang === 'bn'
                      ? 'ডাউনলোড হচ্ছে...'
                      : 'Downloading...'
                    : lang === 'bn'
                    ? 'কোড ডাউনলোড (.zip)'
                    : 'Download Code (.zip)'}
                </span>
              </button>
              <button
                type="button"
                onClick={openNewFolderModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
                <span>{lang === 'bn' ? 'নতুন ফোল্ডার' : 'New Folder'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatedSheetInfo(null);
                  setNewSheetFolderId(
                    selectedFolderFilter !== 'all' && selectedFolderFilter !== 'uncategorized'
                      ? selectedFolderFilter
                      : ''
                  );
                  setShowCreateSheetModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'নতুন শেয়ার শীট' : 'Create Worker Sheet'}</span>
              </button>
              <button
                type="button"
                onClick={() => void loadSnapshot()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>{lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
              </button>
            </div>
          </div>

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn' ? 'মোট শেয়ার লিংক ও ফোল্ডার' : 'Total Shared Links & Folders'}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.totalSheets}
            <span className="text-sm font-normal text-slate-500 ml-2">
              / {snapshot.folders.length} {lang === 'bn' ? 'ফোল্ডার' : 'folders'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn' ? 'সচল বনাম পজ করা লিংক' : 'Active vs Paused Links'}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-400">{metrics.activeCount}</span>
            <span className="text-sm font-normal text-slate-400 mx-1.5">/</span>
            <span className="text-amber-600 dark:text-amber-400">{metrics.pausedCount}</span>
            <span className="text-xs font-sans font-normal text-slate-500 ml-2">
              {lang === 'bn' ? 'পজ করা' : 'paused'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn' ? 'লিংক আনলক ও ভুল চেষ্টা' : 'Link Unlocks & Failed Attempts'}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums">
            <span className="text-sky-600 dark:text-sky-400">{metrics.totalUnlocks}</span>
            <span className="text-sm font-normal text-slate-400 mx-1.5">/</span>
            <span className="text-red-600 dark:text-red-400">{metrics.totalFailed}</span>
            <span className="text-xs font-sans font-normal text-slate-500 ml-2">
              {lang === 'bn' ? 'ভুল পাসওয়ার্ড' : 'wrong pw'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn' ? 'রিয়েল চেক হেলথ (সব শীট)' : 'Real Gmail Check Health'}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-400">{metrics.totalGood}</span>
            <span className="text-sm font-normal text-slate-400 mx-1.5">/</span>
            <span className="text-amber-600 dark:text-amber-400">{metrics.totalIssues}</span>
            <span className="text-xs font-sans font-normal text-slate-500 ml-2">
              {lang === 'bn' ? 'সমস্যা' : 'issues'}
            </span>
          </div>
        </div>
      </section>

      {/* Main Split Workspace: Folders (Left) + Shared Links (Right) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Folder Sidebar */}
        <aside className="lg:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <FolderOpen className="w-4 h-4 text-amber-500" />
              <span>{lang === 'bn' ? 'Admin ফোল্ডার' : 'Admin Folders'}</span>
            </div>
            <button
              type="button"
              onClick={openNewFolderModal}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-500"
              title={lang === 'bn' ? 'নতুন ফোল্ডার' : 'New Folder'}
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <div className="p-2 space-y-1 text-xs">
            <button
              type="button"
              onClick={() => setSelectedFolderFilter('all')}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg transition-colors ${
                selectedFolderFilter === 'all'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Link2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{lang === 'bn' ? 'সব শেয়ার শীট' : 'All Shared Sheets'}</span>
              </span>
              <span className="font-mono tabular-nums text-[11px]">{snapshot.sheets.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedFolderFilter('uncategorized')}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg transition-colors ${
                selectedFolderFilter === 'uncategorized'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">
                  {lang === 'bn' ? 'ফোল্ডারবিহীন (Uncategorized)' : 'Uncategorized'}
                </span>
              </span>
              <span className="font-mono tabular-nums text-[11px]">
                {folderCounts.uncategorized}
              </span>
            </button>

            {snapshot.folders.length > 0 && (
              <div className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                {snapshot.folders.map((folder) => {
                  const active = selectedFolderFilter === folder.id;
                  const count = folderCounts.counts.get(folder.id) || 0;
                  const dotClass = FOLDER_COLOR_DOT[folder.color || 'amber'] || 'bg-amber-500';
                  return (
                    <div
                      key={folder.id}
                      className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg transition-colors ${
                        active
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedFolderFilter(folder.id)}
                        className="flex-1 min-w-0 flex items-center gap-2 text-left py-0.5"
                      >
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                        <span className="truncate">{folder.name}</span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="font-mono tabular-nums text-[11px] opacity-80 pr-1">
                          {count}
                        </span>
                        <button
                          type="button"
                          onClick={() => openEditFolderModal(folder)}
                          title={lang === 'bn' ? 'রিনেম/এডিট' : 'Edit folder'}
                          className="p-1 rounded opacity-70 hover:opacity-100 hover:bg-slate-200 dark:hover:bg-slate-700"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        {confirmDeleteFolderId === folder.id ? (
                          <button
                            type="button"
                            onClick={() => void handleDeleteFolder(folder.id)}
                            className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-semibold"
                          >
                            {lang === 'bn' ? 'নিশ্চিত' : 'Yes'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFolderId(folder.id)}
                            title={lang === 'bn' ? 'ডিলিট' : 'Delete folder'}
                            className="p-1 rounded opacity-70 hover:opacity-100 hover:text-red-500"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Tracked Share Links List */}
        <div className="lg:col-span-9 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  lang === 'bn'
                    ? 'শীট, ওয়ার্কার বা নোট খুঁজুন...'
                    : 'Search sheet title, worker, or ID...'
                }
                className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
              {(['all', 'active', 'paused'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                    statusFilter === st
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {st === 'all'
                    ? lang === 'bn'
                      ? 'সব'
                      : 'All'
                    : st === 'active'
                    ? lang === 'bn'
                      ? 'সচল'
                      : 'Active'
                    : lang === 'bn'
                    ? 'পজ করা'
                    : 'Paused'}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredSheets.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
                <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto" />
                <p>
                  {lang === 'bn'
                    ? 'এই ফোল্ডারে বা ফিল্টারে কোনো শেয়ার শীট নেই।'
                    : 'No shared sheets match this folder or filter.'}
                </p>
              </div>
            ) : (
              filteredSheets.map((sheet) => {
                const shareUrl = `${window.location.origin}/?sheet=${sheet.id}`;
                const folder = sheet.folderId ? folderMap.get(sheet.folderId) : undefined;
                const isActive = sheet.enabled !== false;

                return (
                  <div
                    key={sheet.id}
                    className={`p-4 space-y-3 transition-colors ${
                      !isActive ? 'bg-slate-50/70 dark:bg-slate-950/50 opacity-85' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isActive ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {sheet.title}
                          </h3>
                          <span
                            className={`text-[11px] font-semibold ${
                              isActive
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {isActive
                              ? lang === 'bn'
                                ? 'সচল'
                                : 'Active'
                              : lang === 'bn'
                              ? 'পজ করা'
                              : 'Paused'}
                          </span>
                          {sheet.assignedWorker && (
                            <span className="text-[11px] text-sky-600 dark:text-sky-400 font-medium">
                              · {lang === 'bn' ? 'ওয়ার্কার:' : 'Worker:'} {sheet.assignedWorker}
                            </span>
                          )}
                          {folder && (
                            <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                              · {folder.name}
                            </span>
                          )}
                        </div>

                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2 gap-y-0.5">
                          <span>{sheet.rowCount} rows</span>
                          <span>·</span>
                          <span className="text-emerald-600 dark:text-emerald-400">
                            Good: {sheet.goodCount}
                          </span>
                          <span>·</span>
                          <span className="text-amber-600 dark:text-amber-400">
                            Issues: {sheet.issueCount}
                          </span>
                          <span>·</span>
                          <span>Opens: {sheet.unlockCount}</span>
                          {sheet.failedUnlockCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-red-500">
                                Wrong PW: {sheet.failedUnlockCount}
                              </span>
                            </>
                          )}
                          <span>·</span>
                          <span>Last Open: {formatShortTime(sheet.lastAccessedAt)}</span>
                          <span>·</span>
                          <span>Last Check: {formatShortTime(sheet.lastCheckAt)}</span>
                        </div>
                      </div>

                      {/* Quick Folder Switcher & Controls */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <select
                          aria-label={`Move ${sheet.title} to folder`}
                          value={sheet.folderId || ''}
                          disabled={busy}
                          onChange={(e) =>
                            void handleQuickPatchSheet(
                              sheet,
                              { folderId: e.target.value || null },
                              lang === 'bn' ? 'ফোল্ডার পরিবর্তন হয়েছে।' : 'Updated sheet folder.'
                            )
                          }
                          className="px-2 py-1.5 rounded-lg text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
                        >
                          <option value="">
                            {lang === 'bn' ? 'ফোল্ডার: Uncategorized' : 'Folder: None'}
                          </option>
                          {snapshot.folders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleQuickPatchSheet(
                              sheet,
                              { enabled: !isActive },
                              !isActive
                                ? lang === 'bn'
                                  ? `"${sheet.title}" লিংক পুনরায় চালু হয়েছে।`
                                  : `Resumed "${sheet.title}".`
                                : lang === 'bn'
                                ? `"${sheet.title}" লিংক পজ করা হয়েছে (ওয়ার্কার খুলতে পারবে না)।`
                                : `Paused "${sheet.title}".`
                            )
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap ${
                            isActive
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                          }`}
                        >
                          {isActive ? (
                            <>
                              <PauseCircle className="w-3.5 h-3.5" />
                              <span>{lang === 'bn' ? 'পজ করুন' : 'Pause'}</span>
                            </>
                          ) : (
                            <>
                              <PlayCircle className="w-3.5 h-3.5" />
                              <span>{lang === 'bn' ? 'চালু করুন' : 'Resume'}</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={openingEmbeddedId === sheet.id}
                          onClick={() => void handleOpenSheetInside(sheet.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
                        >
                          <LayoutGrid className="w-3.5 h-3.5" />
                          <span>
                            {openingEmbeddedId === sheet.id
                              ? lang === 'bn'
                                ? 'খুলছে...'
                                : 'Opening...'
                              : lang === 'bn'
                              ? 'ভেতরে খুলুন'
                              : 'Open Inside'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={inspectLoading}
                          onClick={() => void handleOpenInspect(sheet)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                        >
                          <Settings2 className="w-3.5 h-3.5" />
                          <span>{lang === 'bn' ? 'বিস্তারিত ও সেটিংস' : 'Manage & Rows'}</span>
                        </button>

                        {confirmDeleteSheetId === sheet.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeleteSheet(sheet.id)}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-red-600 text-white whitespace-nowrap"
                            >
                              {lang === 'bn' ? 'ডিলিট নিশ্চিত?' : 'Confirm?'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSheetId(null)}
                              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSheetId(sheet.id)}
                            title={lang === 'bn' ? 'শীট ডিলিট' : 'Delete sheet'}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Share Link Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate flex-1 min-w-[200px]">
                        {shareUrl}
                      </span>
                      <div className="flex items-center gap-2 shrink-0 text-[11px]">
                        <span className="text-slate-500">
                          {sheet.allowEdit ? 'Edit OK' : 'Read-Only'} ·{' '}
                          {sheet.allowCheck ? 'Real Auto-Check OK' : 'No Check'}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(shareUrl, 'Sheet Link')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 whitespace-nowrap"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{lang === 'bn' ? 'কপি' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={openingEmbeddedId === sheet.id}
                          onClick={() => void handleOpenSheetInside(sheet.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 whitespace-nowrap"
                        >
                          <LayoutGrid className="w-3 h-3" />
                          <span>{lang === 'bn' ? 'এই প্যানেলে খুলুন' : 'Open Workspace'}</span>
                        </button>
                        <a
                          href={shareUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 whitespace-nowrap"
                        >
                          <span>{lang === 'bn' ? 'নতুন ট্যাবে' : 'Open Link'}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Live Share Access & Real Check Audit Log */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-amber-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {lang === 'bn'
                ? 'লাইভ শেয়ার ট্র্যাক ও রিয়েল অটো-চেক লগ'
                : 'Live Share Access & Real Auto-Check Log'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={logSheetFilter}
              onChange={(e) => setLogSheetFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="all">{lang === 'bn' ? 'সব শীট' : 'All Sheets'}</option>
              {snapshot.sheets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>

            <select
              value={logEventFilter}
              onChange={(e) => setLogEventFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="all">{lang === 'bn' ? 'সব ইভেন্ট' : 'All Events'}</option>
              <option value="unlocked">{lang === 'bn' ? 'আনলক সফল' : 'Unlocked'}</option>
              <option value="unlock_failed">{lang === 'bn' ? 'ভুল পাসওয়ার্ড' : 'Wrong Password'}</option>
              <option value="auto_check">{lang === 'bn' ? 'অটো-চেক রান' : 'Auto-Check'}</option>
              <option value="rows_saved">{lang === 'bn' ? 'ডাটা সেভ' : 'Rows Saved'}</option>
              <option value="csv_exported">{lang === 'bn' ? 'CSV এক্সপোর্ট' : 'CSV Export'}</option>
              <option value="link_opened">{lang === 'bn' ? 'লিংক ভিজিট' : 'Link Visit'}</option>
              <option value="admin_updated">{lang === 'bn' ? 'Admin পরিবর্তন' : 'Admin Updated'}</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          {filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn'
                ? 'এখনো কোনো শেয়ার লগ রেকর্ড হয়নি। ওয়ার্কার লিংক খুললে বা অটো-চেক চালালে এখানে লাইভ দেখা যাবে।'
                : 'No share activity logged yet. Activity appears automatically when links are opened, unlocked, edited, or checked.'}
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 text-[11px] uppercase text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4">{lang === 'bn' ? 'সময়' : 'Time'}</th>
                  <th className="py-2.5 px-4">{lang === 'bn' ? 'ইভেন্ট' : 'Event'}</th>
                  <th className="py-2.5 px-4">{lang === 'bn' ? 'শীট' : 'Sheet'}</th>
                  <th className="py-2.5 px-4">{lang === 'bn' ? 'বিবরণ' : 'Detail'}</th>
                  <th className="py-2.5 px-4">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-2 px-4 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                      {formatShortTime(log.timestamp)}
                    </td>
                    <td
                      className={`py-2 px-4 font-semibold whitespace-nowrap ${getEventTone(
                        log.eventType
                      )}`}
                    >
                      {getEventLabel(log.eventType, lang)}
                    </td>
                    <td className="py-2 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {log.sheetTitle}
                    </td>
                    <td className="py-2 px-4 text-slate-600 dark:text-slate-300">
                      {log.detail}
                    </td>
                    <td className="py-2 px-4 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                      {log.clientIp || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
        </>
      )}

      {/* Folder Create/Edit Modal */}
      {showFolderModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {editingFolder
                  ? lang === 'bn'
                    ? 'ফোল্ডার এডিট করুন'
                    : 'Edit Folder'
                  : lang === 'bn'
                  ? 'নতুন Admin ফোল্ডার'
                  : 'Create Admin Folder'}
              </h3>
              <button
                type="button"
                onClick={() => setShowFolderModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveFolder} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'bn' ? 'ফোল্ডারের নাম' : 'Folder Name'}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={folderNameInput}
                  onChange={(e) => setFolderNameInput(e.target.value)}
                  placeholder="e.g. Rahim Gmail Team"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {lang === 'bn' ? 'ফোল্ডার কালার মার্কার' : 'Color Marker'}
                </label>
                <div className="flex flex-wrap gap-2">
                  {FOLDER_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setFolderColorInput(c.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium ${
                        folderColorInput === c.id
                          ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span className={`w-2.5 h-2.5 rounded-full ${FOLDER_COLOR_DOT[c.id]}`} />
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'bn' ? 'সংক্ষিপ্ত নোট (ঐচ্ছিক)' : 'Description (Optional)'}
                </label>
                <input
                  type="text"
                  value={folderDescInput}
                  onChange={(e) => setFolderDescInput(e.target.value)}
                  placeholder="Optional note for this folder..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowFolderModal(false)}
                  className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400 disabled:opacity-50"
                >
                  {lang === 'bn' ? 'সেভ করুন' : 'Save Folder'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Create Worker Sheet Modal */}
      {showCreateSheetModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'নতুন শেয়ার শীট লিংক তৈরি' : 'Create Shared Worker Sheet'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateSheetModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdSheetInfo ? (
              <div className="space-y-4 text-xs">
                <div className="p-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 space-y-2">
                  <div className="font-bold text-emerald-700 dark:text-emerald-300">
                    {lang === 'bn'
                      ? `"${createdSheetInfo.title}" তৈরি হয়েছে!`
                      : `"${createdSheetInfo.title}" is ready!`}
                  </div>
                  <div className="p-2.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] break-all">
                    {createdSheetInfo.url}
                  </div>
                  <div className="font-mono">
                    Password:{' '}
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      {createdSheetInfo.password}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={openingEmbeddedId === createdSheetInfo.id}
                    onClick={() => void handleOpenSheetInside(createdSheetInfo.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold bg-sky-600 text-white hover:bg-sky-500"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'ভেতরেই খুলুন' : 'Open Inside'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        `Sheet: ${createdSheetInfo.title}\nLink: ${createdSheetInfo.url}\nPassword: ${createdSheetInfo.password}`,
                        'Link + Password'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold bg-amber-500 text-slate-950"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'লিংক + পাসওয়ার্ড কপি' : 'Copy Link + Password'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCreateSheetModal(false)}
                    className="px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-medium"
                  >
                    {lang === 'bn' ? 'বন্ধ করুন' : 'Done'}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateQuickSheet} className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium mb-1">
                    {lang === 'bn' ? 'শীটের নাম' : 'Sheet Title'}
                  </label>
                  <input
                    type="text"
                    required
                    value={newSheetTitle}
                    onChange={(e) => setNewSheetTitle(e.target.value)}
                    placeholder="e.g. Rahim Batch 04"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">
                    {lang === 'bn' ? 'শীট পাসওয়ার্ড (৩+ অক্ষর)' : 'Sheet Password (3+ chars)'}
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={newSheetPassword}
                    onChange={(e) => setNewSheetPassword(e.target.value)}
                    placeholder="Password to unlock link..."
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">
                      {lang === 'bn' ? 'ফোল্ডার' : 'Folder'}
                    </label>
                    <select
                      value={newSheetFolderId}
                      onChange={(e) => setNewSheetFolderId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      <option value="">Uncategorized</option>
                      {snapshot.folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">
                      {lang === 'bn' ? 'ওয়ার্কারের নাম (ঐচ্ছিক)' : 'Assigned Worker'}
                    </label>
                    <input
                      type="text"
                      list="tracker-workers-list"
                      value={newSheetWorker}
                      onChange={(e) => setNewSheetWorker(e.target.value)}
                      placeholder="Worker name..."
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                    <datalist id="tracker-workers-list">
                      {snapshot.workers.map((w) => (
                        <option key={w.id} value={w.name} />
                      ))}
                    </datalist>
                  </div>
                </div>
                <div className="space-y-1.5 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newSheetAllowEdit}
                      onChange={(e) => setNewSheetAllowEdit(e.target.checked)}
                    />
                    <span>
                      {lang === 'bn'
                        ? 'ওয়ার্কার সেল এডিট ও সারি যোগ করতে পারবে'
                        : 'Allow editing cells & adding rows'}
                    </span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newSheetAllowCheck}
                      onChange={(e) => setNewSheetAllowCheck(e.target.checked)}
                    />
                    <span>
                      {lang === 'bn'
                        ? 'ওয়ার্কার রিয়েল পাসওয়ার্ড ও 2FA অটো-চেক চালাতে পারবে'
                        : 'Allow running 100% real Password & 2FA Auto-Check'}
                    </span>
                  </label>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateSheetModal(false)}
                    className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-medium"
                  >
                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 font-semibold"
                  >
                    {lang === 'bn' ? 'তৈরি করুন' : 'Create Sheet'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Sheet Inspector & Admin Settings Modal */}
      {inspectDetail && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                  {inspectDetail.title}
                </h3>
                <p className="text-[11px] font-mono text-slate-500">
                  ID: {inspectDetail.id} · {inspectDetail.rows.length} rows · Opens:{' '}
                  {inspectDetail.unlockCount} · Wrong PW: {inspectDetail.failedUnlockCount}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={openingEmbeddedId === inspectDetail.id}
                  onClick={() => void handleOpenSheetInside(inspectDetail.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-500"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'ভেতরেই খুলুন' : 'Open Workspace Inside'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectDetail(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <form
                onSubmit={handleSaveInspectSettings}
                className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800"
              >
                <div>
                  <label className="block font-medium mb-1">
                    {lang === 'bn' ? 'শীটের নাম' : 'Sheet Title'}
                  </label>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">
                    {lang === 'bn' ? 'ফোল্ডার' : 'Folder'}
                  </label>
                  <select
                    value={editFolderId}
                    onChange={(e) => setEditFolderId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="">Uncategorized</option>
                    {snapshot.folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">
                    {lang === 'bn' ? 'ওয়ার্কার' : 'Assigned Worker'}
                  </label>
                  <input
                    type="text"
                    list="inspect-workers-list"
                    value={editWorker}
                    onChange={(e) => setEditWorker(e.target.value)}
                    placeholder="Worker name..."
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                  <datalist id="inspect-workers-list">
                    {snapshot.workers.map((w) => (
                      <option key={w.id} value={w.name} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block font-medium mb-1">
                    <span className="inline-flex items-center gap-1">
                      <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                      {lang === 'bn'
                        ? 'নতুন পাসওয়ার্ড দিন (ফাঁকা রাখলে বদলাবে না)'
                        : 'Reset Link Password (leave blank to keep)'}
                    </span>
                  </label>
                  <input
                    type="text"
                    minLength={3}
                    value={editNewPassword}
                    onChange={(e) => setEditNewPassword(e.target.value)}
                    placeholder="Optional new password..."
                    className="w-full px-3 py-2 rounded-lg font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block font-medium mb-1">
                    {lang === 'bn' ? 'Admin নোট' : 'Admin Notes'}
                  </label>
                  <input
                    type="text"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Internal admin note for this share link..."
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>

                <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-4 pt-1">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editEnabled}
                        onChange={(e) => setEditEnabled(e.target.checked)}
                      />
                      <span className="font-medium">
                        {lang === 'bn' ? 'লিংক সচল (Active)' : 'Link Active'}
                      </span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editAllowEdit}
                        onChange={(e) => setEditAllowEdit(e.target.checked)}
                      />
                      <span>{lang === 'bn' ? 'এডিট অনুমতি' : 'Allow Edit'}</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editAllowCheck}
                        onChange={(e) => setEditAllowCheck(e.target.checked)}
                      />
                      <span>{lang === 'bn' ? 'অটো-চেক অনুমতি' : 'Allow Auto-Check'}</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400 disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'সেটিংস সেভ করুন' : 'Save Settings'}</span>
                  </button>
                </div>
              </form>

              {/* Sheet Rows Preview (Real Status + Notes) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                    <Eye className="w-4 h-4 text-amber-500" />
                    <span>
                      {lang === 'bn'
                        ? `শীটের সারি ও রিয়েল চেক রিপোর্ট (${inspectDetail.rows.length})`
                        : `Sheet Rows & Real Check Evidence (${inspectDetail.rows.length})`}
                    </span>
                  </div>
                  {!inspectDetail.enabled && (
                    <span className="inline-flex items-center gap-1 text-red-500 font-medium">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      {lang === 'bn' ? 'এই লিংকটি বর্তমানে পজ করা' : 'Link currently paused'}
                    </span>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto max-h-72 overflow-y-auto">
                  {inspectDetail.rows.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      {lang === 'bn' ? 'এই শীটে এখনো কোনো সারি নেই।' : 'No rows in this sheet yet.'}
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 text-[11px] uppercase text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2 px-3">#</th>
                          <th className="py-2 px-3">Email</th>
                          <th className="py-2 px-3">Recovery</th>
                          <th className="py-2 px-3">2FA</th>
                          <th className="py-2 px-3">Real Status</th>
                          <th className="py-2 px-3">Browser Check Evidence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {inspectDetail.rows.map((r, idx) => (
                          <tr key={r.id}>
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {r.email || '—'}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-500 whitespace-nowrap">
                              {r.recoveryEmail || '—'}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-500 whitespace-nowrap">
                              {r.totpSecret ? 'Set' : 'None'}
                            </td>
                            <td className="py-2 px-3 font-semibold whitespace-nowrap">
                              {r.status || 'UNTESTED'}
                            </td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                              {r.notes || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full Source Code Viewer & Download Modal */}
      {showCodeModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-6xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Code2 className="w-4 h-4 text-sky-500 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    {lang === 'bn'
                      ? 'Excel Worksheet + MH.it Tools — সম্পূর্ণ সোর্স কোড'
                      : 'Excel Worksheet + MH.it Tools — Full Source Code'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'যেকোনো ফাইল কপি করুন অথবা সব ফাইলের .zip ডাউনলোড করুন।'
                      : 'Select any source file to copy, download individually, or export the entire bundle as a .zip.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={downloadingCode}
                  onClick={() => void handleDownloadWorkspaceCode()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'সব কোড (.zip) ডাউনলোড' : 'Download All (.zip)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCodeModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {loadingCodeFiles ? (
              <div className="p-12 text-center text-xs text-slate-500">
                {lang === 'bn' ? 'সোর্স কোড লোড হচ্ছে...' : 'Loading workspace source files...'}
              </div>
            ) : (
              <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
                <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-3 space-y-1 overflow-y-auto max-h-56 lg:max-h-none bg-slate-50 dark:bg-slate-950/60">
                  {codeFiles.map((file) => {
                    const active = file.path === selectedCodePath;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => setSelectedCodePath(file.path)}
                        className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors ${
                          active
                            ? 'bg-sky-600 text-white font-semibold'
                            : 'hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="font-mono text-[11px] truncate">{file.path}</div>
                        <div
                          className={`text-[10px] truncate mt-0.5 ${
                            active ? 'text-sky-100' : 'text-slate-500'
                          }`}
                        >
                          {file.content.split('\n').length} lines
                        </div>
                      </button>
                    );
                  })}
                </aside>

                <div className="lg:col-span-8 flex flex-col min-h-0">
                  {(() => {
                    const activeFile =
                      codeFiles.find((f) => f.path === selectedCodePath) || codeFiles[0];
                    if (!activeFile) {
                      return (
                        <div className="p-8 text-center text-xs text-slate-500">
                          No source files available.
                        </div>
                      );
                    }
                    const shortName = activeFile.path.split('/').pop() || 'code.tsx';
                    return (
                      <>
                        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900">
                          <div className="min-w-0">
                            <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {activeFile.path}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {activeFile.label}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => copyToClipboard(activeFile.content, shortName)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>{lang === 'bn' ? 'কোড কপি' : 'Copy Code'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                triggerBrowserTextDownload(shortName, activeFile.content)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{shortName}</span>
                            </button>
                          </div>
                        </div>
                        <div className="flex-1 overflow-auto bg-slate-950 text-slate-100 p-4">
                          <pre className="font-mono text-[11px] leading-relaxed whitespace-pre">
                            {activeFile.content}
                          </pre>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
