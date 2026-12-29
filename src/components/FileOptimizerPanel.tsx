import {
  Archive,
  Copy,
  Download,
  FileSearch,
  FileSpreadsheet,
  FolderPlus,
  Layers,
  Pencil,
  Play,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../i18n';
import { Lang, OptimizationScanResult, WorkspaceEntry } from '../types';
import { authFetch, downloadProtectedFile } from '../utils/authFetch';

interface Props {
  lang: Lang;
  onRefreshOverview: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

interface AnalysisOutput {
  parsed: {
    relPath: string;
    type: string;
    size: number;
    rowCount?: number;
    headers?: string[];
    emptyCells?: number;
    lineCount?: number;
    wordCount?: number;
    rawPreview?: string;
    entries?: Array<{ entryName: string; size: number; isDirectory: boolean }>;
    note?: string;
  };
  aiSummary?: string;
}

export const FileOptimizerPanel: React.FC<Props> = ({
  lang,
  onRefreshOverview,
  onNotify,
}) => {
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [scan, setScan] = useState<OptimizationScanResult | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [analysis, setAnalysis] = useState<AnalysisOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function loadFiles() {
    const res = await authFetch('/api/files/list');
    const data = await res.json();
    if (res.ok) {
      setEntries(data.entries || []);
      setScan(data.scan || null);
    }
  }

  useEffect(() => {
    loadFiles();
  }, []);

  function toggleSelect(relPath: string) {
    setSelected((prev) =>
      prev.includes(relPath) ? prev.filter((p) => p !== relPath) : [...prev, relPath]
    );
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const base64: string = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const out = String(reader.result || '');
            resolve(out.split(',')[1] || '');
          };
          reader.onerror = () => reject(new Error('File read failed'));
          reader.readAsDataURL(file);
        });
        const res = await authFetch('/api/files/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: file.name, contentBase64: base64 }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload error');
      }
      await loadFiles();
      await onRefreshOverview();
      onNotify(lang === 'bn' ? 'ফাইল সফলভাবে আপলোড হয়েছে।' : 'File(s) uploaded to mIT Workspace.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleCreateFolder() {
    if (!newFolderName.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch('/api/files/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath: newFolderName.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Folder error');
      setNewFolderName('');
      await loadFiles();
      onNotify(lang === 'bn' ? `ফোল্ডার তৈরি হয়েছে: ${data.created}` : `Folder created: ${data.created}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create folder', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalyze(relPath: string, includeAi: boolean) {
    setBusy(true);
    try {
      const res = await authFetch('/api/files/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relPath, includeAi, lang }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Analysis failed');
      setAnalysis(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Analysis failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompressSelected() {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      const res = await authFetch('/api/files/zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paths: selected,
          zipName: `elis_archive_${Date.now()}.zip`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ZIP error');
      setSelected([]);
      await loadFiles();
      await onRefreshOverview();
      onNotify(lang === 'bn' ? `ZIP তৈরি হয়েছে: ${data.zipPath}` : `Created archive: ${data.zipPath}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ZIP failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleExtractZip(zipPath: string) {
    setBusy(true);
    try {
      const res = await authFetch('/api/files/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zipPath }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Extract error');
      await loadFiles();
      onNotify(lang === 'bn' ? `Extract সম্পন্ন: ${data.extractedTo}` : `Extracted to ${data.extractedTo}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Extract failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameInline(relPath: string) {
    const nextName = window.prompt(
      lang === 'bn' ? 'নতুন ফাইলের নাম লিখুন:' : 'Enter new filename:',
      relPath.split('/').pop() || ''
    );
    if (!nextName || !nextName.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch('/api/files/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relPath, newName: nextName.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Rename error');
      await loadFiles();
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `নাম পরিবর্তন হয়েছে (ব্যাকআপ: ${data.backupId})`
          : `Renamed to ${data.newPath} (Backup: ${data.backupId})`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rename failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyOrMove(relPath: string, mode: 'copy' | 'move') {
    const dest = window.prompt(
      lang === 'bn'
        ? `কোন ফোল্ডারে ${mode === 'copy' ? 'কপি' : 'Move'} করবেন? (রুট ফোল্ডারের জন্য ফাঁকা রাখুন)`
        : `Target folder for ${mode} (leave empty for root):`,
      'Reports'
    );
    if (dest === null) return;
    setBusy(true);
    try {
      const res = await authFetch('/api/files/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ srcRel: relPath, destFolderRel: dest, mode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transfer error');
      await loadFiles();
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `${mode === 'move' ? 'Move' : 'Copy'} সম্পন্ন: ${data.destRel}`
          : `${mode === 'move' ? 'Moved' : 'Copied'} to ${data.destRel}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Transfer failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function queueCleanup(mode: 'duplicates' | 'delete' | 'organize', paths: string[] = []) {
    setBusy(true);
    try {
      const res = await authFetch('/api/files/request-cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, paths }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Cleanup request failed');
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `ব্যাকআপ গ্যারান্টিসহ অনুমোদন তালিকায় যোগ হয়েছে: ${data.approval.titleBn}`
          : `Queued for approval (with auto-backup): ${data.approval.title}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to queue cleanup', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertFile(relPath: string, targetFormat: 'xlsx' | 'csv' | 'txt') {
    setBusy(true);
    try {
      const res = await authFetch('/api/files/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relPath, targetFormat }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Convert failed');
      await loadFiles();
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `রূপান্তর সম্পন্ন: ${data.outputRelPath} (${data.rowCount} সারি)`
          : `Converted to ${data.outputRelPath} (${data.rowCount} rows)`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Conversion failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunPythonBot(relPath: string) {
    setBusy(true);
    try {
      const res = await authFetch('/api/files/run-python', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relPath, args: [] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Python run failed');
      await onRefreshOverview();
      setAnalysis({
        parsed: {
          relPath,
          type: `python (exit ${data.exitCode})`,
          size: 0,
          rawPreview: [
            data.stdout ? `STDOUT:\n${data.stdout}` : '',
            data.stderr ? `STDERR:\n${data.stderr}` : '',
          ]
            .filter(Boolean)
            .join('\n\n') || 'Completed with no output.',
        },
      });
      onNotify(
        lang === 'bn'
          ? `Python বট সম্পন্ন (exit ${data.exitCode})`
          : `Python bot finished (exit ${data.exitCode})`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Python run failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  const filteredEntries = entries.filter((e) =>
    e.relPath.toLowerCase().includes(search.toLowerCase())
  );

  const duplicateTargets = scan ? scan.duplicateGroups.flatMap((g) => g.files.slice(1)) : [];

  return (
    <div className="space-y-6">
      {/* Toolbar & Optimization Summary */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'ফাইল অপটিমাইজেশন ও ওয়ার্কস্পেস' : 'File Optimization & Workspace Sandbox'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {lang === 'bn'
                ? 'প্রতিটি পরিবর্তন, Rename, Move বা Delete-এর আগে স্বয়ংক্রিয় ব্যাকআপ নেওয়া হয়।'
                : 'Every destructive edit, rename, move, or duplicate cleanup automatically takes a snapshot backup first.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'ফাইল আপলোড' : 'Upload Files'}</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => queueCleanup('organize')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'ধরন অনুযায়ী সাজান' : 'Organize by Type'}</span>
            </button>

            {selected.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCompressSelected}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>ZIP ({selected.length})</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => queueCleanup('delete', selected)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/30 hover:bg-red-500/20 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? `মুছুন (${selected.length})` : `Queue Delete (${selected.length})`}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Optimization Cards Row */}
        {scan && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {lang === 'bn' ? 'ডুপ্লিকেট ফাইল (SHA-256)' : 'Exact Duplicates (SHA-256)'}
                </span>
                <span className="text-xs font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {formatBytes(scan.potentialDuplicateSavingsBytes)}
                </span>
              </div>
              <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {scan.duplicateGroups.length} {lang === 'bn' ? 'গ্রুপ' : 'groups'}
              </div>
              {duplicateTargets.length > 0 && (
                <button
                  type="button"
                  onClick={() => queueCleanup('duplicates', duplicateTargets)}
                  className="mt-2.5 text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline"
                >
                  {lang === 'bn'
                    ? `${duplicateTargets.length}টি ডুপ্লিকেট কপি অপসারণ (Backup সহ)`
                    : `Queue cleanup of ${duplicateTargets.length} duplicate copy(s)`}
                </button>
              )}
            </div>

            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {lang === 'bn' ? 'অপ্রয়োজনীয় / Temp ও Log ফাইল' : 'Temp & Log Clutter'}
              </div>
              <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {scan.unnecessaryFiles.length} {lang === 'bn' ? 'ফাইল' : 'files'}
              </div>
              {scan.unnecessaryFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    queueCleanup(
                      'delete',
                      scan.unnecessaryFiles.map((f) => f.relPath)
                    )
                  }
                  className="mt-2.5 text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline"
                >
                  {lang === 'bn' ? 'অপ্রয়োজনীয় ফাইল ক্লিনআপ কিউ করুন' : 'Queue clutter cleanup'}
                </button>
              )}
            </div>

            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {lang === 'bn' ? 'ডিস্ক স্পেস বিশ্লেষণ' : 'Category Breakdown'}
              </div>
              <div className="mt-2 space-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {scan.categoryBreakdown.slice(0, 3).map((cat) => (
                  <div key={cat.category} className="flex justify-between">
                    <span className="font-sans truncate pr-2">{cat.category}</span>
                    <span>
                      {cat.count} · {formatBytes(cat.bytes)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Search + Folder Creator + File Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3 justify-between">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={lang === 'bn' ? 'ফাইল খুঁজুন...' : 'Filter files by path...'}
            className="sm:w-72 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
          />

          <div className="flex gap-2">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder={lang === 'bn' ? 'নতুন ফোল্ডারের নাম...' : 'New folder name...'}
              className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={handleCreateFolder}
              disabled={busy || !newFolderName.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'ফোল্ডার' : 'Create Folder'}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/50">
              <tr>
                <th className="px-4 py-2.5 w-8"></th>
                <th className="px-4 py-2.5 font-medium">Path</th>
                <th className="px-4 py-2.5 font-medium text-right">Size</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredEntries.map((entry) => (
                <tr key={entry.relPath} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5">
                    {!entry.isDir && (
                      <input
                        type="checkbox"
                        checked={selected.includes(entry.relPath)}
                        onChange={() => toggleSelect(entry.relPath)}
                        className="rounded border-slate-300 dark:border-slate-700"
                      />
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-900 dark:text-slate-100">
                    {entry.isDir ? `${entry.relPath}/` : entry.relPath}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {entry.isDir ? 'Folder' : formatBytes(entry.size)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {!entry.isDir && (
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
                        {['.csv', '.tsv', '.txt', '.xlsx', '.json', '.log'].includes(entry.ext) && (
                          <>
                            {entry.ext !== '.xlsx' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleConvertFile(entry.relPath, 'xlsx')}
                                title="Convert to Excel (.xlsx)"
                                className="inline-flex items-center gap-1 px-1.5 py-1 rounded text-[11px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap shrink-0"
                              >
                                <FileSpreadsheet className="w-3 h-3" />
                                <span>→XLSX</span>
                              </button>
                            )}
                            {entry.ext !== '.csv' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleConvertFile(entry.relPath, 'csv')}
                                title="Convert to CSV"
                                className="px-1.5 py-1 rounded text-[11px] font-medium bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 whitespace-nowrap shrink-0"
                              >
                                →CSV
                              </button>
                            )}
                            {entry.ext !== '.txt' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleConvertFile(entry.relPath, 'txt')}
                                title="Convert to TXT"
                                className="px-1.5 py-1 rounded text-[11px] font-medium bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                              >
                                →TXT
                              </button>
                            )}
                          </>
                        )}
                        {entry.ext === '.py' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRunPythonBot(entry.relPath)}
                            title="Run Python Bot"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 whitespace-nowrap shrink-0"
                          >
                            <Play className="w-3 h-3" />
                            <span>Run</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleAnalyze(entry.relPath, true)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 whitespace-nowrap shrink-0"
                        >
                          <FileSearch className="w-3 h-3" />
                          <span>{lang === 'bn' ? 'বিশ্লেষণ' : 'Analyze'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void downloadProtectedFile(
                              `/api/files/download?relPath=${encodeURIComponent(entry.relPath)}`,
                              entry.name
                            ).catch((err) =>
                              onNotify(err instanceof Error ? err.message : 'Download failed', 'error')
                            );
                          }}
                          title="Download File"
                          className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {entry.ext === '.zip' && (
                          <button
                            type="button"
                            onClick={() => handleExtractZip(entry.relPath)}
                            className="px-2 py-1 rounded text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800"
                          >
                            Extract
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRenameInline(entry.relPath)}
                          title="Rename"
                          className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyOrMove(entry.relPath, 'copy')}
                          title="Copy"
                          className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* File Analysis Drawer / Output */}
      {analysis && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-mono">
                {analysis.parsed.relPath}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                {analysis.parsed.type.toUpperCase()} · {formatBytes(analysis.parsed.size)}
                {analysis.parsed.rowCount !== undefined ? ` · ${analysis.parsed.rowCount} rows` : ''}
                {analysis.parsed.emptyCells !== undefined ? ` · ${analysis.parsed.emptyCells} empty cells` : ''}
                {analysis.parsed.lineCount !== undefined ? ` · ${analysis.parsed.lineCount} lines` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAnalysis(null)}
              className="px-3 py-1 rounded text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
            </button>
          </div>

          {analysis.aiSummary && (
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
              {analysis.aiSummary}
            </div>
          )}

          {analysis.parsed.rawPreview && (
            <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-64">
              {analysis.parsed.rawPreview}
            </pre>
          )}
        </section>
      )}
    </div>
  );
};
