import {
  Check,
  Download,
  FileText,
  History,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import React, { useState } from 'react';
import { COPY, formatBytes } from '../i18n';
import { GeneratedReport, Lang, OverviewResponse } from '../types';
import { authFetch } from '../utils/authFetch';

interface Props {
  lang: Lang;
  overview: OverviewResponse;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export const ReportSecurityPanel: React.FC<Props> = ({
  lang,
  overview,
  onRefresh,
  onNotify,
}) => {
  const t = COPY[lang];
  const { approvals, backups, reports, history } = overview.state;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<GeneratedReport | null>(
    reports[0] || null
  );
  const [historyFilter, setHistoryFilter] = useState<string>('all');

  async function resolveApproval(id: string, decision: 'approve' | 'reject') {
    setBusyId(id);
    try {
      const res = await authFetch(`/api/approvals/${id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Decision failed');
      await onRefresh();
      onNotify(
        decision === 'approve'
          ? lang === 'bn'
            ? 'অনুমোদন সম্পন্ন ও কার্যকর করা হয়েছে।'
            : 'Approved and executed safely.'
          : lang === 'bn'
            ? 'কাজটি বাতিল করা হয়েছে।'
            : 'Action rejected.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action error', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function restoreBackup(backupId: string) {
    setBusyId(backupId);
    try {
      const res = await authFetch('/api/backups/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Restore failed');
      await onRefresh();
      onNotify(
        lang === 'bn'
          ? `${data.restored}টি ফাইল ব্যাকআপ থেকে পুনরুদ্ধার হয়েছে।`
          : `Restored ${data.restored} file(s) from snapshot.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Restore error', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function generateReport(type: 'system_health' | 'file_optimization') {
    setBusyId(type);
    try {
      const res = await authFetch('/api/reports/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Report error');
      await onRefresh();
      setActiveReport(data.report);
      onNotify(lang === 'bn' ? 'নতুন রিপোর্ট তৈরি হয়েছে।' : 'Report generated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Report generation error', 'error');
    } finally {
      setBusyId(null);
    }
  }

  function downloadMarkdown(report: GeneratedReport) {
    const blob = new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.type}_${report.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const filteredHistory =
    historyFilter === 'all'
      ? history
      : history.filter((h) => h.category === historyFilter);

  return (
    <div className="space-y-6">
      {/* Pending Approval Queue */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-500" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'অপেক্ষমাণ অনুমোদন (Pending Approvals)' : 'Pending Approvals'}
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {pendingApprovals.length} pending
          </span>
        </div>

        {pendingApprovals.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'এই মুহূর্তে কোনো কাজ অনুমোদনের অপেক্ষায় নেই।'
              : 'No actions waiting for approval.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {pendingApprovals.map((item) => (
              <div
                key={item.id}
                className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                    <span>{lang === 'bn' ? item.titleBn : item.title}</span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span
                      className={`text-xs font-mono uppercase ${
                        item.risk === 'high'
                          ? 'text-red-600 dark:text-red-400'
                          : item.risk === 'medium'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {item.risk} risk
                    </span>
                    {item.backupRequired && (
                      <>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {lang === 'bn' ? 'স্বয়ংক্রিয় ব্যাকআপ যুক্ত' : 'Auto-backup enabled'}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {lang === 'bn' ? item.descriptionBn : item.description}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => resolveApproval(item.id, 'approve')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{t.approve}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => resolveApproval(item.id, 'reject')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{t.reject}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Reports & Backups Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Generated Reports */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'রিপোর্ট সেন্টার' : 'Reports Library'}
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busyId === 'system_health'}
                onClick={() => generateReport('system_health')}
                className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                {t.generateSystemReport}
              </button>
              <button
                type="button"
                disabled={busyId === 'file_optimization'}
                onClick={() => generateReport('file_optimization')}
                className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
              >
                {t.generateFileReport}
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {reports.length === 0 ? (
              <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'উপরের বাটনে ক্লিক করে নতুন সিস্টেম বা ফাইল রিপোর্ট তৈরি করুন।'
                  : 'Generate a System, File Optimization, or SMTP Audit report to view it here.'}
              </div>
            ) : (
              reports.map((rep) => (
                <div
                  key={rep.id}
                  onClick={() => setActiveReport(rep)}
                  className={`px-6 py-3.5 cursor-pointer flex items-center justify-between gap-3 transition-colors ${
                    activeReport?.id === rep.id
                      ? 'bg-amber-500/10'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                      <span className="truncate">{rep.title}</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 pl-6">
                      {rep.summary}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      downloadMarkdown(rep);
                    }}
                    className="p-2 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 shrink-0"
                    title={t.downloadReport}
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          {activeReport && (
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              <pre className="text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-48 overflow-y-auto">
                {activeReport.markdown}
              </pre>
            </div>
          )}
        </div>

        {/* Backup History */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'ব্যাকআপ হিস্ট্রি (Backup History)' : 'Backup History'}
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {backups.length} snapshots
            </span>
          </div>

          {backups.length === 0 ? (
            <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn'
                ? 'ফাইল পরিবর্তন, Rename বা ক্লিনআপ হলে এখানে স্বয়ংক্রিয় ব্যাকআপ জমা হবে।'
                : 'Automatic pre-change snapshots appear here whenever files are modified or cleaned.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-96 overflow-y-auto">
              {backups.map((bak) => (
                <div
                  key={bak.id}
                  className="px-6 py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {bak.reason}
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                      {bak.fileCount} files · {formatBytes(bak.totalBytes)} ·{' '}
                      {new Date(bak.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === bak.id}
                    onClick={() => restoreBackup(bak.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t.restore}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Action History Log */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'অ্যাকশন হিস্ট্রি (Action History)' : 'Action History'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {['all', 'ai', 'file', 'smtp', 'system', 'backup', 'security'].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setHistoryFilter(cat)}
                className={`px-2.5 py-1 rounded text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                  historyFilter === cat
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
          {filteredHistory.length === 0 ? (
            <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'কোনো অ্যাকশন রেকর্ড নেই।' : 'No action history entries yet.'}
            </div>
          ) : (
            filteredHistory.map((item) => (
              <div
                key={item.id}
                className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono uppercase text-slate-400 mr-2">
                    [{item.category}]
                  </span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {item.action}
                  </span>
                  <span className="text-slate-400 mx-2" aria-hidden="true">·</span>
                  <span className="text-slate-500 dark:text-slate-400">{item.detail}</span>
                </div>
                <span className="font-mono tabular-nums text-slate-400 shrink-0">
                  {new Date(item.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
