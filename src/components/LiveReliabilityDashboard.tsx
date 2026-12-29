import {
  Cpu,
  Database,
  HardDrive,
  RotateCcw,
  Settings,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { Lang, LiveDashboardMetrics, ReliabilityConfig, ResilienceDiagnosticsResponse } from '../types';
import { authFetch } from '../utils/authFetch';

interface Props {
  lang: Lang;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

function formatDuration(sec: number): string {
  if (!sec || sec < 0) return '00:00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const LiveReliabilityDashboard: React.FC<Props> = ({ lang, onNotify }) => {
  const [metrics, setMetrics] = useState<LiveDashboardMetrics | null>(null);
  const [config, setConfig] = useState<ReliabilityConfig | null>(null);
  const [showConfig, setShowConfig] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [diagnosticsResult, setDiagnosticsResult] = useState<ResilienceDiagnosticsResponse | null>(null);
  const [showDiagnosticsModal, setShowDiagnosticsModal] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const fetchMetrics = useCallback(async () => {
    try {
      const res = await authFetch('/api/reliability/dashboard');
      if (res.ok) {
        const data = (await res.json()) as LiveDashboardMetrics;
        setMetrics(data);
      }
    } catch {
      // ignore transient poll error
    }
  }, []);

  const fetchConfig = useCallback(async () => {
    try {
      const res = await authFetch('/api/reliability/config');
      if (res.ok) {
        const data = (await res.json()) as ReliabilityConfig;
        setConfig(data);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetchMetrics();
    void fetchConfig();
    const interval = setInterval(fetchMetrics, 3000);
    return () => clearInterval(interval);
  }, [fetchMetrics, fetchConfig]);

  const handleSaveConfig = async () => {
    if (!config) return;
    setSavingConfig(true);
    try {
      const res = await authFetch('/api/reliability/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save policy');
      if (data.config) setConfig(data.config);
      onNotify(
        lang === 'bn'
          ? 'CPU/RAM লিমিট ও Retry পলিসি সেভ করা হয়েছে।'
          : 'Resource limits & retry policy saved.'
      );
      setShowConfig(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Master login required to update policy', 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRunDiagnostics = async () => {
    setDiagnosticsLoading(true);
    try {
      const res = await authFetch('/api/reliability/run-diagnostics', { method: 'POST' });
      if (!res.ok) throw new Error('Failed to run diagnostics');
      const data = (await res.json()) as ResilienceDiagnosticsResponse;
      setDiagnosticsResult(data);
      setShowDiagnosticsModal(true);
      onNotify(
        lang === 'bn'
          ? `১০-দফা রেজিলিয়েন্স টেস্ট সম্পন্ন: ${data.passedCount}/${data.tests.length} উত্তীর্ণ (গ্রেড ${data.overallGrade})`
          : `10-Point Resilience Test completed: ${data.passedCount}/${data.tests.length} Passed (Grade ${data.overallGrade})`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Diagnostics execution failed', 'error');
    } finally {
      setDiagnosticsLoading(false);
    }
  };

  const handleAutoResume = async () => {
    setActionBusy(true);
    try {
      const res = await authFetch('/api/reliability/auto-resume', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Auto-resume failed');
      await fetchMetrics();
      onNotify(
        lang === 'bn'
          ? `অটো-রিজিউম সম্পন্ন (SMTP: ${data.resumedSmtp ? 'চালু' : 'প্রয়োজন নেই'}, IMAP: ${data.resumedImap ? 'চালু' : 'প্রয়োজন নেই'})`
          : `Auto-resume executed (SMTP: ${data.resumedSmtp ? 'Resumed' : 'None'}, IMAP: ${data.resumedImap ? 'Resumed' : 'None'})`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Auto-resume failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCleanTemp = async () => {
    setActionBusy(true);
    try {
      const res = await authFetch('/api/reliability/clean-temp', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Clean failed');
      await fetchMetrics();
      onNotify(
        lang === 'bn'
          ? `${data.purgedTmpFiles}টি অপ্রয়োজনীয় টেম্প ফাইল ও ${data.purgedBackups}টি পুরাতন স্ন্যাপশট পরিষ্কার করা হয়েছে।`
          : `Cleaned ${data.purgedTmpFiles} temporary files & pruned ${data.purgedBackups} old snapshots.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Clean failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  if (!metrics) {
    return (
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 animate-pulse text-xs text-slate-500">
        {lang === 'bn' ? 'অটোনোমাস রেজিলিয়েন্স ইঞ্জিন লোড হচ্ছে...' : 'Loading Autonomous Reliability Engine...'}
      </div>
    );
  }

  const workerHealthColor =
    metrics.workerHealth === 'HEALTHY'
      ? 'text-emerald-500 bg-emerald-500/10 border-emerald-500/30'
      : metrics.workerHealth === 'THROTTLED'
      ? 'text-amber-500 bg-amber-500/10 border-amber-500/30'
      : metrics.workerHealth === 'PAUSED_OFFLINE'
      ? 'text-sky-500 bg-sky-500/10 border-sky-500/30'
      : 'text-red-500 bg-red-500/10 border-red-500/30';

  return (
    <div className="space-y-4">
      {/* Recovery & Health Status Banner */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-amber-500" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {lang === 'bn'
                  ? 'অটোনোমাস ক্র্যাশ রিকভারি ও রেজিলিয়েন্স ইঞ্জিন'
                  : 'Autonomous Crash Recovery & Reliability Engine'}
              </span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${workerHealthColor}`}>
                {metrics.workerHealth}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
              {metrics.recoveryStatus}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRunDiagnostics}
            disabled={diagnosticsLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors"
          >
            <Zap className={`w-3.5 h-3.5 ${diagnosticsLoading ? 'animate-spin' : ''}`} />
            <span>
              {diagnosticsLoading
                ? lang === 'bn'
                  ? 'টেস্ট চলছে...'
                  : 'Testing...'
                : lang === 'bn'
                ? '১০-দফা রেজিলিয়েন্স টেস্ট'
                : 'Run 10-Point Test'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleAutoResume}
            disabled={actionBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            title="Auto-resume previous session from last checkpoint"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-500" />
            <span>{lang === 'bn' ? 'অটো-রিজিউম' : 'Auto Resume'}</span>
          </button>

          <button
            type="button"
            onClick={handleCleanTemp}
            disabled={actionBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            title="Prune temp files & maintain rolling backups"
          >
            <Trash2 className="w-3.5 h-3.5 text-slate-400 hover:text-red-500" />
            <span>{lang === 'bn' ? 'টেম্প ক্লিন' : 'Clean Temp'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            title="Configure CPU/RAM thresholds & retry policy"
          >
            <Settings className="w-3.5 h-3.5 text-amber-500" />
            <span>{lang === 'bn' ? 'লিমিট সেটিংস' : 'Limits'}</span>
          </button>
        </div>
      </div>

      {showConfig && config && (
        <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 dark:bg-slate-900 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'রিসোর্স লিমিট ও রিট্রাই পলিসি' : 'Configurable Resource Limits & Retry Policy'}
            </span>
            <button
              type="button"
              onClick={handleSaveConfig}
              disabled={savingConfig}
              className="px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400 disabled:opacity-60"
            >
              {savingConfig ? 'Saving...' : lang === 'bn' ? 'সেভ করুন' : 'Save Policy'}
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500">Max RAM %</span>
              <input
                type="number"
                min={40}
                max={95}
                value={config.maxRamPercent}
                onChange={(e) => setConfig({ ...config, maxRamPercent: Number(e.target.value) || 82 })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500">Max CPU %</span>
              <input
                type="number"
                min={40}
                max={95}
                value={config.maxCpuPercent}
                onChange={(e) => setConfig({ ...config, maxCpuPercent: Number(e.target.value) || 85 })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500">Max Workers</span>
              <input
                type="number"
                min={1}
                max={20}
                value={config.maxWorkerConcurrency}
                onChange={(e) => setConfig({ ...config, maxWorkerConcurrency: Number(e.target.value) || 8 })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500">Max Retries</span>
              <input
                type="number"
                min={1}
                max={10}
                value={config.maxRetryAttempts}
                onChange={(e) => setConfig({ ...config, maxRetryAttempts: Number(e.target.value) || 4 })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </label>
            <label className="flex items-center gap-2 pt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoResumeOnCrash}
                onChange={(e) => setConfig({ ...config, autoResumeOnCrash: e.target.checked })}
                className="rounded accent-amber-500"
              />
              <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">Auto-Resume</span>
            </label>
          </div>
        </div>
      )}

      {/* Progress & Live Task Metric Card */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Total Tasks</div>
          <div className="text-xl font-bold font-mono text-slate-900 dark:text-slate-100 mt-1">
            {metrics.totalTasks.toLocaleString()}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">Completed</div>
          <div className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
            {metrics.completedTasks.toLocaleString()}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] font-medium text-amber-600 dark:text-amber-400 uppercase tracking-wider">Pending</div>
          <div className="text-xl font-bold font-mono text-amber-600 dark:text-amber-400 mt-1">
            {metrics.pendingTasks.toLocaleString()}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] font-medium text-red-500 uppercase tracking-wider">Failed / Dead-Letter</div>
          <div className="text-xl font-bold font-mono text-red-500 mt-1">
            {metrics.failedTasks.toLocaleString()}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Session Duration</div>
          <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-1">
            {formatDuration(metrics.currentSessionDurationSec)}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Total 7-8h Runtime</div>
          <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-1">
            {formatDuration(metrics.totalRuntimeSec)}
          </div>
        </div>
      </div>

      {/* Live Processing Percentage Bar & Current Task */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'চলমান প্রসেসিং টাস্ক:' : 'Current Task:'}
            </span>
            <span className="font-mono text-slate-600 dark:text-slate-300 truncate max-w-md">
              {metrics.currentProcessingTask}
            </span>
          </div>
          <div className="font-mono font-bold text-amber-500 text-sm">
            {metrics.processingPercentage}%
          </div>
        </div>

        <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-300"
            style={{ width: `${metrics.processingPercentage}%` }}
          />
        </div>
      </div>

      {/* System Hardware & Anti-Lag Protection Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        {/* CPU Usage */}
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400 font-medium">
              <Cpu className="w-4 h-4 text-amber-500" />
              <span>CPU Usage</span>
            </div>
            <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
              {metrics.cpuUsagePercent}%
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full ${
                metrics.cpuUsagePercent > 85 ? 'bg-red-500' : metrics.cpuUsagePercent > 70 ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.min(100, metrics.cpuUsagePercent)}%` }}
            />
          </div>
          <div className="text-[10px] text-slate-500">
            {metrics.cpuUsagePercent > 80 ? 'Adaptive anti-lag throttle active' : 'Normal smooth execution'}
          </div>
        </div>

        {/* RAM Usage */}
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400 font-medium">
              <HardDrive className="w-4 h-4 text-sky-500" />
              <span>RAM Usage</span>
            </div>
            <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
              {metrics.ramUsagePercent}% ({metrics.ramUsageMb} MB)
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full ${
                metrics.ramUsagePercent > 85 ? 'bg-red-500' : metrics.ramUsagePercent > 70 ? 'bg-amber-500' : 'bg-sky-500'
              }`}
              style={{ width: `${Math.min(100, metrics.ramUsagePercent)}%` }}
            />
          </div>
          <div className="text-[10px] text-slate-500">
            System Total: {metrics.systemTotalRamMb} MB · Zero Memory Leak Guard
          </div>
        </div>

        {/* Checkpoint & Backup Stats */}
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1.5">
          <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 font-medium">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-500" />
              <span>Checkpoint & Snapshots</span>
            </div>
            <span className="font-mono text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
              {metrics.backupCount} Backups
            </span>
          </div>
          <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
            Last Checkpoint: {metrics.lastSuccessfulCheckpoint.slice(11, 19) || 'Active'}
          </div>
          <div className="text-[11px] font-mono text-slate-500 truncate">
            Last Backup: {metrics.lastBackupTime.slice(11, 19) || 'Saved on interval'}
          </div>
        </div>
      </div>

      {/* 10-Point Resilience Test Results Modal */}
      {showDiagnosticsModal && diagnosticsResult && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-3xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5 text-emerald-500" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {lang === 'bn'
                      ? '১০-দফা রেজিলিয়েন্স ও স্ট্যাবিলিটি টেস্ট রিপোর্ট'
                      : '10-Point Resilience & Stability Diagnostic Report'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Grade: <strong className="text-emerald-500">{diagnosticsResult.overallGrade}</strong> · {diagnosticsResult.passedCount} Passed · {diagnosticsResult.notTestedCount ?? 0} Not Tested · {diagnosticsResult.failedCount} Failed
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDiagnosticsModal(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 text-xs">
              {diagnosticsResult.tests.map((t) => (
                <div
                  key={t.testNumber}
                  className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {t.testNumber}. {t.name}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        t.status === 'PASSED'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : t.status === 'NOT_TESTED'
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                          : 'bg-red-500/15 text-red-500'
                      }`}
                    >
                      {t.status === 'NOT_TESTED' ? 'NOT TESTED' : t.status}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px]">{t.detail}</p>
                  {t.metric && (
                    <div className="text-[10px] font-mono text-slate-500">
                      Metric: {t.metric} ({t.durationMs}ms)
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
