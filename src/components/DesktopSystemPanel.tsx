import {
  Activity,
  AppWindow,
  Download,
  FileSearch,
  FolderOpen,
  MonitorDown,
  Moon,
  Play,
  Power,
  RotateCcw,
  Save,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { formatBytes } from '../i18n';
import { Lang, OverviewResponse } from '../types';
import { authFetch, downloadProtectedFile } from '../utils/authFetch';
import { LiveReliabilityDashboard } from './LiveReliabilityDashboard';

interface Props {
  lang: Lang;
  overview: OverviewResponse;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

const DESKTOP_APPS = [
  { key: 'explorer', label: 'File Explorer' },
  { key: 'notepad', label: 'Notepad' },
  { key: 'calculator', label: 'Calculator' },
  { key: 'chrome', label: 'Google Chrome' },
  { key: 'vscode', label: 'VS Code' },
  { key: 'terminal', label: 'Windows Terminal' },
];

export const DesktopSystemPanel: React.FC<Props> = ({
  lang,
  overview,
  onRefresh,
  onNotify,
}) => {
  const { system, state } = overview;
  const [targetPath, setTargetPath] = useState(state.desktopTargetPath);
  const [busy, setBusy] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [bridgeHealth, setBridgeHealth] = useState<{
    connected: boolean;
    url: string;
    detail: string;
  } | null>(null);
  const [checkingBridge, setCheckingBridge] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchingFiles, setSearchingFiles] = useState(false);
  const [searchResult, setSearchResult] = useState<{
    workspaceMatches: Array<{ relPath: string; size: number; isDir: boolean }>;
    laptopMatches: Array<{ name: string; path: string; size: number }>;
    bridgeConnected: boolean;
    bridgeNote: string;
  } | null>(null);
  const [cmdInput, setCmdInput] = useState('dir');
  const [botPathInput, setBotPathInput] = useState('');
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const checkBridge = useCallback(async () => {
    setCheckingBridge(true);
    try {
      const res = await authFetch('/api/system/bridge-status');
      const data = await res.json();
      setBridgeHealth(data);
    } catch {
      setBridgeHealth({
        connected: false,
        url: 'http://127.0.0.1:8765',
        detail: 'Unable to reach bridge status endpoint',
      });
    } finally {
      setCheckingBridge(false);
    }
  }, []);

  useEffect(() => {
    setTargetPath(state.desktopTargetPath);
  }, [state.desktopTargetPath]);

  useEffect(() => {
    void checkBridge();
  }, [checkBridge]);

  async function handleDownloadProjectZip() {
    setDownloadingZip(true);
    try {
      const res = await authFetch('/api/system/export-project-zip');
      if (!res.ok) throw new Error('ZIP download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mIT_Assistant_Project.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(
        lang === 'bn'
          ? 'START_ELIS.bat ও BUILD_ANDROID_APK.bat সহ পূর্ণ mIT প্রজেক্ট ZIP ডাউনলোড হয়েছে।'
          : 'Full mIT project ZIP downloaded.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ZIP download failed', 'error');
    } finally {
      setDownloadingZip(false);
    }
  }

  async function saveTargetPath() {
    setBusy(true);
    try {
      const res = await authFetch('/api/system/target-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save path');
      await onRefresh();
      onNotify(lang === 'bn' ? 'Windows এজেন্ট পাথ সংরক্ষণ হয়েছে।' : 'Windows agent path updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function searchLaptopAndWorkspace() {
    setSearchingFiles(true);
    try {
      const res = await authFetch('/api/files/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: searchQuery.trim(), includeLaptop: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Search failed');
      setSearchResult(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Search failed', 'error');
    } finally {
      setSearchingFiles(false);
    }
  }

  async function queueDesktopAction(params: {
    actionType: 'pc_power' | 'app_control' | 'open_laptop_file' | 'python_bot' | 'pc_command';
    title: string;
    titleBn: string;
    description: string;
    descriptionBn: string;
    risk: 'low' | 'medium' | 'high';
    payload: Record<string, unknown>;
  }) {
    setBusy(true);
    try {
      const res = await authFetch('/api/system/request-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to queue');
      await onRefresh();
      onNotify(
        lang === 'bn'
          ? `কাজটি অনুমোদনের অপেক্ষায় যুক্ত হয়েছে: ${params.titleBn}`
          : `Queued for approval: ${params.title}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to queue', 'error');
    } finally {
      setBusy(false);
    }
  }

  const uptimeMins = Math.floor(system.uptimeSeconds / 60);

  return (
    <div className="space-y-6">
      {/* Live System Metrics */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn' ? 'CPU প্রসেসর' : 'CPU Load'}
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {system.cpuUsageEstimatePercent}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
            {system.cpuModel}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn' ? 'RAM মেমোরি' : 'Memory Utilization'}
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {system.memory.usedPercent}%
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatBytes(system.memory.usedBytes)} / {formatBytes(system.memory.totalBytes)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn' ? 'Disk স্টোরেজ' : 'Disk Utilization'}
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {system.disk.usedPercent}%
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatBytes(system.disk.freeBytes)} {lang === 'bn' ? 'ফাঁকা' : 'free'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn' ? 'হোস্ট ও আপটাইম' : 'Host & Uptime'}
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {uptimeMins}m
          </div>
          <div className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
            {system.hostname} · {system.arch}
          </div>
        </div>
      </section>

      {/* Autonomous Processing, Crash Recovery & Live Progress Dashboard */}
      <LiveReliabilityDashboard lang={lang} onNotify={onNotify} />

      {/* Native Windows .exe Bot & Desktop App Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Terminal className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              {lang === 'bn'
                ? 'Windows .exe Bot ও Desktop App হিসেবে চালান'
                : 'Run mIT as a Native Windows .exe Bot & Desktop App'}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {lang === 'bn'
              ? 'ZIP Extract করার পর ফোল্ডারের ভেতরের ELIS_1CLICK_RUN.bat (অথবা BUILD_ELIS_EXE.bat) ডাবল-ক্লিক করলেই এক ক্লিকে সব প্যাকেজ ইনস্টল হয়ে আসল mIT Desktop App ও শর্টকাট তৈরি হয়ে অ্যাপ চালু হবে।'
              : 'Double-click ELIS_1CLICK_RUN.bat (or BUILD_ELIS_EXE.bat) inside your extracted folder for 1-click setup, Windows executable creation, Desktop shortcut, and instant mIT launch.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={() => void install()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 hover:bg-sky-500/25 transition-colors whitespace-nowrap shrink-0"
            >
              <MonitorDown className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'PC অ্যাপ ইনস্টল' : 'Install PC App'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadProjectZip}
            disabled={downloadingZip}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {downloadingZip
                ? lang === 'bn'
                  ? 'তৈরি হচ্ছে...'
                  : 'Building...'
                : lang === 'bn'
                ? '.exe বিল্ডার সহ ZIP ডাউনলোড'
                : 'Download ZIP with .exe Builder'}
            </span>
          </button>
        </div>
      </section>

      {/* Power Control & App Control (Approval Gated) */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* PC Power Control */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'PC পাওয়ার কন্ট্রোল (অনুমতি সাপেক্ষ)' : 'PC Power Control (Approval Gated)'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {lang === 'bn'
                  ? 'Shutdown, Restart বা Sleep সরাসরি কার্যকর হবে না — আগে অনুমোদন কেন্দ্রে নিশ্চিত করতে হবে।'
                  : 'Power commands are always queued in Pending Approvals before dispatching to your Windows Bridge.'}
              </p>
            </div>
            <ShieldCheck className="w-5 h-5 text-amber-500 shrink-0" />
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                queueDesktopAction({
                  actionType: 'pc_power',
                  title: 'Sleep PC',
                  titleBn: 'PC Sleep করা',
                  description: 'Suspend current Windows desktop session after approval.',
                  descriptionBn: 'অনুমোদনের পর Windows ডেস্কটপ Sleep মোডে যাবে।',
                  risk: 'medium',
                  payload: { mode: 'sleep' },
                })
              }
              className="flex flex-col items-center justify-center gap-2 py-4 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-amber-500/50 transition-colors text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              <Moon className="w-4 h-4" />
              <span>Sleep</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                queueDesktopAction({
                  actionType: 'pc_power',
                  title: 'Restart PC',
                  titleBn: 'PC Restart করা',
                  description: 'Graceful Windows restart scheduled via local bridge after approval.',
                  descriptionBn: 'অনুমোদনের পর লোকাল ব্রিজের মাধ্যমে PC Restart হবে।',
                  risk: 'high',
                  payload: { mode: 'restart' },
                })
              }
              className="flex flex-col items-center justify-center gap-2 py-4 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-amber-500/50 transition-colors text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Restart</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                queueDesktopAction({
                  actionType: 'pc_power',
                  title: 'Shutdown PC',
                  titleBn: 'PC Shutdown করা',
                  description: 'Power off Windows PC cleanly after explicit operator confirmation.',
                  descriptionBn: 'অপারেটরের চূড়ান্ত অনুমোদনের পর PC বন্ধ করা হবে।',
                  risk: 'high',
                  payload: { mode: 'shutdown' },
                })
              }
              className="flex flex-col items-center justify-center gap-2 py-4 px-3 rounded-lg border border-red-500/30 bg-red-500/5 hover:bg-red-500/10 transition-colors text-xs font-medium text-red-700 dark:text-red-300"
            >
              <Power className="w-4 h-4" />
              <span>Shutdown</span>
            </button>
          </div>
        </div>

        {/* App Management & Windows Bridge */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'অ্যাপ ম্যানেজমেন্ট ও Windows ব্রিজ' : 'App Management & Windows Bridge'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {lang === 'bn'
                  ? `আপনার ${state.desktopTargetPath} ফোল্ডারের জন্য লোকাল পাইথন ব্রিজ ও প্রজেক্ট ডাউনলোড করুন।`
                  : `Connect ${state.desktopTargetPath} and local Windows 11 apps to mIT.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDownloadProjectZip}
                disabled={downloadingZip}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {downloadingZip
                    ? lang === 'bn'
                      ? 'তৈরি হচ্ছে...'
                      : 'Building...'
                    : lang === 'bn'
                    ? 'পূর্ণ প্রজেক্ট (.zip)'
                    : 'Full Project (.zip)'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadProtectedFile('/api/system/windows-bridge', 'elis_windows_bridge.py').catch(
                    (err) => onNotify(err instanceof Error ? err.message : 'Download failed', 'error')
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>elis_windows_bridge.py</span>
              </button>
            </div>
          </div>

          {/* Live Windows Bridge Health Status */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Activity
                  className={`w-3.5 h-3.5 shrink-0 ${
                    bridgeHealth?.connected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <span
                  className={
                    bridgeHealth?.connected
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-amber-700 dark:text-amber-300'
                  }
                >
                  {bridgeHealth?.connected
                    ? lang === 'bn'
                      ? 'Windows Bridge সক্রিয় (Live PC Control Ready)'
                      : 'Windows Bridge Online (Live PC Control Ready)'
                    : lang === 'bn'
                    ? 'Windows Bridge অফলাইন — ক্লাউড প্রিভিউ অথবা ব্রিজ বন্ধ'
                    : 'Windows Bridge Offline (Cloud Preview or Bridge Not Started)'}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {bridgeHealth?.url || 'http://127.0.0.1:8765'} ·{' '}
                {bridgeHealth?.detail || (lang === 'bn' ? 'পরীক্ষা করা হচ্ছে...' : 'Checking...')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void checkBridge()}
              disabled={checkingBridge}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-500/50 transition-colors whitespace-nowrap shrink-0"
            >
              <span>{checkingBridge ? '...' : lang === 'bn' ? 'ব্রিজ পরীক্ষা' : 'Ping Bridge'}</span>
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={targetPath}
              onChange={(e) => setTargetPath(e.target.value)}
              className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={saveTargetPath}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'সংরক্ষণ' : 'Save'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
            {DESKTOP_APPS.map((app) => (
              <div
                key={app.key}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
              >
                <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                  {app.label}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      queueDesktopAction({
                        actionType: 'app_control',
                        title: `Open ${app.label}`,
                        titleBn: `${app.label} ওপেন করা`,
                        description: `Launch ${app.label} via local Windows Bridge`,
                        descriptionBn: `লোকাল Windows ব্রিজ দিয়ে ${app.label} চালু করা`,
                        risk: 'medium',
                        payload: { action: 'open_app', app: app.key },
                      })
                    }
                    className="px-1.5 py-0.5 rounded text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      queueDesktopAction({
                        actionType: 'app_control',
                        title: `Close ${app.label}`,
                        titleBn: `${app.label} বন্ধ করা`,
                        description: `Terminate ${app.label} process via local Windows Bridge`,
                        descriptionBn: `${app.label} প্রসেস বন্ধ করা`,
                        risk: 'medium',
                        payload: { action: 'close_app', app: app.key },
                      })
                    }
                    className="px-1.5 py-0.5 rounded text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10"
                  >
                    Close
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Laptop File Finder, Opener, Python Bot & Safe Command Runner */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn'
                ? 'ল্যাপটপ ফাইল খোঁজা, ওপেন করা, Python বট ও কমান্ড'
                : 'Laptop File Finder, Opener, Python Bot & Safe Commands'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {lang === 'bn'
                ? 'আপনার PC-তে ELIS_1CLICK_RUN.bat বা python elis_windows_bridge.py চালু থাকলে সরাসরি ল্যাপটপের ফাইল খুঁজে ওপেন ও Python বট রান করা যাবে।'
                : 'When ELIS_1CLICK_RUN.bat or python elis_windows_bridge.py is running on your PC, search & open local files or run Python bots.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* File Finder */}
          <div className="space-y-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {lang === 'bn' ? '১. ল্যাপটপ ও ওয়ার্কস্পেস ফাইল খুঁজুন' : '1. Search Laptop & Workspace Files'}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void searchLaptopAndWorkspace();
                }}
                placeholder={lang === 'bn' ? 'ফাইলের নাম লিখুন (যেমন .py, gmail, report)...' : 'Filename or ext (.py, .csv, report)...'}
                className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={searchingFiles}
                onClick={() => void searchLaptopAndWorkspace()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FileSearch className="w-3.5 h-3.5" />
                <span>{searchingFiles ? '...' : lang === 'bn' ? 'খুঁজুন' : 'Search'}</span>
              </button>
            </div>

            {searchResult && (
              <div className="space-y-2 max-h-52 overflow-y-auto text-xs">
                {searchResult.laptopMatches.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      Laptop Files ({searchResult.laptopMatches.length}):
                    </div>
                    {searchResult.laptopMatches.map((m) => (
                      <div
                        key={m.path}
                        className="flex items-center justify-between gap-2 p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      >
                        <span className="font-mono text-[11px] truncate text-slate-800 dark:text-slate-200" title={m.path}>
                          {m.path}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void queueDesktopAction({
                                actionType: 'open_laptop_file',
                                title: `Open ${m.name}`,
                                titleBn: `ফাইল ওপেন: ${m.name}`,
                                description: m.path,
                                descriptionBn: m.path,
                                risk: 'low',
                                payload: { path: m.path },
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-medium"
                          >
                            <FolderOpen className="w-3 h-3" />
                            <span>Open</span>
                          </button>
                          {m.name.toLowerCase().endsWith('.py') && (
                            <button
                              type="button"
                              onClick={() =>
                                void queueDesktopAction({
                                  actionType: 'python_bot',
                                  title: `Run Python Bot: ${m.name}`,
                                  titleBn: `Python বট রান: ${m.name}`,
                                  description: m.path,
                                  descriptionBn: m.path,
                                  risk: 'medium',
                                  payload: { path: m.path, location: 'laptop', args: [] },
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-medium"
                            >
                              <Play className="w-3 h-3" />
                              <span>Run</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {searchResult.workspaceMatches.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      mIT Workspace ({searchResult.workspaceMatches.length}):
                    </div>
                    {searchResult.workspaceMatches.slice(0, 12).map((w) => (
                      <div
                        key={w.relPath}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px]"
                      >
                        <span className="truncate">{w.relPath}</span>
                        <span className="text-slate-400 shrink-0">{w.isDir ? 'Folder' : formatBytes(w.size)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {!searchResult.bridgeConnected && searchResult.bridgeNote && (
                  <div className="text-[11px] text-amber-600 dark:text-amber-400">
                    {searchResult.bridgeNote}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Python Bot & Safe Command Queue */}
          <div className="space-y-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {lang === 'bn' ? '২. Python বট রান ও উইন্ডোজ কমান্ড' : '2. Run Python Bot & Allowlisted Commands'}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={botPathInput}
                onChange={(e) => setBotPathInput(e.target.value)}
                placeholder={lang === 'bn' ? 'Python বট পাথ (যেমন C:\\bot\\run.py বা bot.py)' : 'Python bot path (e.g. C:\\bot\\run.py)'}
                className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={busy || !botPathInput.trim()}
                onClick={() => {
                  const raw = botPathInput.trim();
                  const isWinAbs = /^[a-z]:[\\/]|^\\\\/i.test(raw);
                  void queueDesktopAction({
                    actionType: 'python_bot',
                    title: `Run Python Bot: ${raw}`,
                    titleBn: `Python বট রান: ${raw}`,
                    description: `Execute ${raw} safely`,
                    descriptionBn: `${raw} বট চালু করা`,
                    risk: 'medium',
                    payload: {
                      path: raw,
                      location: isWinAbs ? 'laptop' : 'workspace',
                      args: [],
                    },
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'বট রান' : 'Run Bot'}</span>
              </button>
            </div>

            <div className="flex gap-2">
              <select
                value={cmdInput}
                onChange={(e) => setCmdInput(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="dir">dir (List Folder)</option>
                <option value="ipconfig">ipconfig (Network Info)</option>
                <option value="systeminfo">systeminfo (Laptop Info)</option>
                <option value="tasklist">tasklist (Running Processes)</option>
                <option value="python">python --version</option>
                <option value="pip">pip list (Installed Packages)</option>
                <option value="whoami">whoami</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void queueDesktopAction({
                    actionType: 'pc_command',
                    title: `Run Command: ${cmdInput}`,
                    titleBn: `উইন্ডোজ কমান্ড: ${cmdInput}`,
                    description: `Execute allowlisted "${cmdInput}" on local Windows Bridge`,
                    descriptionBn: `ল্যাপটপে "${cmdInput}" কমান্ড চালানো`,
                    risk: 'medium',
                    payload: {
                      command: cmdInput,
                      args:
                        cmdInput === 'python'
                          ? ['--version']
                          : cmdInput === 'pip'
                          ? ['list']
                          : [],
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'কমান্ড দিন' : 'Queue CMD'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Running Processes & Startup Items */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'চলমান প্রসেস (Task Manager)' : 'Running Processes (Task Manager)'}
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {system.processes.length} active
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/50">
                <tr>
                  <th className="px-6 py-2.5 font-medium">PID</th>
                  <th className="px-6 py-2.5 font-medium">Process</th>
                  <th className="px-6 py-2.5 font-medium text-right">CPU %</th>
                  <th className="px-6 py-2.5 font-medium text-right">MEM %</th>
                  <th className="px-6 py-2.5 font-medium text-right">Elapsed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                {system.processes.map((proc) => (
                  <tr key={proc.pid} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-6 py-2.5 text-slate-500 dark:text-slate-400">{proc.pid}</td>
                    <td className="px-6 py-2.5 font-sans font-medium text-slate-900 dark:text-slate-100">
                      {proc.name}
                    </td>
                    <td className="px-6 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      {proc.cpuPercent.toFixed(1)}%
                    </td>
                    <td className="px-6 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      {proc.memPercent.toFixed(1)}%
                    </td>
                    <td className="px-6 py-2.5 text-right text-slate-500 dark:text-slate-400">
                      {proc.elapsed}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'স্টার্টআপ ম্যানেজার' : 'Startup Manager'}
            </h2>
            <AppWindow className="w-4 h-4 text-slate-400" />
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {system.startupItems.map((item) => (
              <div key={item.name} className="px-6 py-4 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {item.name}
                  </span>
                  <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                    {item.enabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400 break-all">
                  {item.target}
                </div>
                <div className="text-xs text-slate-400">{item.scope}</div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
