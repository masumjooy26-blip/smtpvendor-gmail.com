import {
  ArchiveRestore,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  KeyRound,
  MailCheck,
  Server,
  Shield,
  Sparkles,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react';
import React, { useRef, useState } from 'react';
import { GeneratedReport, Lang } from '../types';
import { authFetch } from '../utils/authFetch';
import { writeReportsToLinkedDesktopFolder } from '../utils/desktopReportSave';
import { MhItSuitePanel } from './MhItSuitePanel';

interface Props {
  lang: Lang;
  onRefreshOverview: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

interface PortProbeResult {
  host: string;
  port: number;
  reachable: boolean;
  tlsVerified: boolean;
  latencyMs: number;
  banner?: string;
  error?: string;
}

interface CsvAuditRow {
  rowNumber: number;
  email: string;
  smtpHost: string;
  port: number;
  syntaxValid: boolean;
  mxValid: boolean;
  mxRecords: string[];
  appPasswordConfigured: boolean;
  duplicate: boolean;
  status: 'healthy' | 'warning' | 'error';
  issue?: string;
}

interface SecurityGuideItem {
  id: string;
  titleBn: string;
  titleEn: string;
  statusBn: string;
  statusEn: string;
  stepsBn: string;
  stepsEn: string;
  url: string;
}

const GOOGLE_SECURITY_ACTIONS: SecurityGuideItem[] = [
  {
    id: 'password_change',
    titleBn: 'Gmail Password পরিবর্তন',
    titleEn: 'Gmail Password Change',
    statusBn: 'Google-এর Security পেজে নিশ্চিতকরণ',
    statusEn: 'Confirm on Google Security Page',
    stepsBn:
      'নিরাপত্তার কারণে Google অ্যাকাউন্টের পাসওয়ার্ড কেবল Google-এর অফিশিয়াল Security পেজে আপনার সরাসরি লগইন ও নিশ্চিতকরণের মাধ্যমে পরিবর্তন করা যায়।',
    stepsEn:
      'For account safety, Gmail password updates must be confirmed directly on Google’s official Security page.',
    url: 'https://myaccount.google.com/security',
  },
  {
    id: 'two_factor',
    titleBn: '2FA / Authenticator Management',
    titleEn: '2FA / Authenticator Management',
    statusBn: 'Google-এর Security পেজে নিশ্চিতকরণ',
    statusEn: 'Confirm on Google Security Page',
    stepsBn:
      '2-Step Verification, Authenticator অ্যাপ বা Passkey যুক্ত ও পরিবর্তন করতে Google 2-Step Verification সেটিংসে আপনার সরাসরি অনুমোদন প্রয়োজন।',
    stepsEn:
      'Managing 2-Step Verification, Authenticator apps, or backup codes requires direct confirmation in Google Account Settings.',
    url: 'https://myaccount.google.com/signinoptions/two-step-verification',
  },
  {
    id: 'app_password',
    titleBn: 'App Password Revoke / Create',
    titleEn: 'App Password Revoke / Create',
    statusBn: 'Google Account Settings-এ নিশ্চিতকরণ',
    statusEn: 'Confirm in Google Account Settings',
    stepsBn:
      'নতুন 16-অক্ষরের SMTP App Password তৈরি বা পুরনো App Password Revoke করতে Google Account App Passwords পেজে গিয়ে নিশ্চিত করুন।',
    stepsEn:
      'Create a new 16-character SMTP App Password or revoke an old one directly inside Google Account App Passwords.',
    url: 'https://myaccount.google.com/apppasswords',
  },
];

export const SmtpManagerPanel: React.FC<Props> = ({
  lang,
  onRefreshOverview,
  onNotify,
}) => {
  const [host, setHost] = useState('smtp.gmail.com');
  const [customPort, setCustomPort] = useState('');
  const [probeResults, setProbeResults] = useState<PortProbeResult[]>([]);
  const [probing, setProbing] = useState(false);

  const [authPort, setAuthPort] = useState(587);
  const [email, setEmail] = useState('');
  const [appPassword, setAppPassword] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authResult, setAuthResult] = useState<{
    authenticated: boolean;
    message: string;
    latencyMs: number;
    email?: string;
  } | null>(null);

  const [csvText, setCsvText] = useState('');
  const [activeCsvPath, setActiveCsvPath] = useState('gmail_smtp_accounts.csv');
  const [csvLoading, setCsvLoading] = useState(false);
  const [csvAudit, setCsvAudit] = useState<{
    rows: CsvAuditRow[];
    summary: { total: number; healthyCount: number; warningCount: number; errorCount: number };
  } | null>(null);

  const [panelView, setPanelView] = useState<'mh_it' | 'diagnostics'>('mh_it');
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthReport, setHealthReport] = useState<GeneratedReport | null>(null);
  const [selectedSecurity, setSelectedSecurity] = useState<SecurityGuideItem | null>(null);

  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  async function runPortProbe() {
    setProbing(true);
    try {
      const parsedCustom = Number(customPort.trim());
      const ports =
        parsedCustom > 0 && parsedCustom < 65536
          ? Array.from(new Set([587, 465, 25, parsedCustom]))
          : [587, 465, 25];

      const res = await authFetch('/api/smtp/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, ports }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Probe failed');
      setProbeResults(data.results || []);
      await onRefreshOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'SMTP probe failed', 'error');
    } finally {
      setProbing(false);
    }
  }

  async function runAuthCheck(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !appPassword.trim()) return;
    setAuthLoading(true);
    setAuthResult(null);
    try {
      const res = await authFetch('/api/smtp/auth-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, port: authPort, email, appPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Auth check failed');
      setAuthResult({ ...data, email });
      await onRefreshOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'SMTP auth error', 'error');
    } finally {
      setAuthLoading(false);
    }
  }

  async function runCsvAudit(mode: 'workspace' | 'pasted') {
    setCsvLoading(true);
    try {
      const res = await authFetch('/api/smtp/audit-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'workspace' ? { workspaceRelPath: activeCsvPath } : { csvText }
        ),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'CSV audit failed');
      setCsvAudit({ rows: data.rows, summary: data.summary });
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? 'CSV অডিট সম্পন্ন ও রিপোর্ট সংরক্ষিত হয়েছে।'
          : 'CSV audit completed and saved to Reports.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV audit error', 'error');
    } finally {
      setCsvLoading(false);
    }
  }

  async function handleCsvFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCsvLoading(true);
    try {
      const [text, base64] = await Promise.all([
        file.text(),
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const raw = String(reader.result || '');
            resolve(raw.includes(',') ? raw.split(',')[1] : '');
          };
          reader.onerror = () => reject(new Error('Failed to read CSV file'));
          reader.readAsDataURL(file);
        }),
      ]);
      setCsvText(text);

      const upRes = await authFetch('/api/files/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name, contentBase64: base64 }),
      });
      const upRaw = await upRes.text();
      const upData = upRaw ? JSON.parse(upRaw) : {};
      if (!upRes.ok) throw new Error(upData.error || 'Upload failed');
      setActiveCsvPath(upData.relPath);

      const auditRes = await authFetch('/api/smtp/audit-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvText: text, workspaceRelPath: upData.relPath }),
      });
      const auditRaw = await auditRes.text();
      const auditData = auditRaw ? JSON.parse(auditRaw) : {};
      if (!auditRes.ok) throw new Error(auditData.error || 'Audit failed');
      setCsvAudit({ rows: auditData.rows, summary: auditData.summary });
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `${file.name} আপলোড ও অডিট সম্পন্ন হয়েছে।`
          : `Uploaded and audited ${file.name}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV upload failed', 'error');
    } finally {
      setCsvLoading(false);
    }
  }

  async function triggerCsvBackup() {
    setCsvLoading(true);
    try {
      const res = await authFetch('/api/smtp/backup-csvs', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backup failed');
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `স্বয়ংক্রিয় ব্যাকআপ সংরক্ষিত হয়েছে (${data.backup.fileCount}টি CSV ফাইল · ${data.backup.id})`
          : `Automatic backup saved (${data.backup.fileCount} CSV file(s) · ${data.backup.id})`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backup failed', 'error');
    } finally {
      setCsvLoading(false);
    }
  }

  async function cleanWorkspaceCsvWithBackup() {
    setCsvLoading(true);
    try {
      const res = await authFetch('/api/smtp/clean-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceRelPath: activeCsvPath }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Clean CSV failed');
      setCsvAudit({ rows: data.audit.rows, summary: data.audit.summary });
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? `ব্যাকআপ (${data.backup.id}) নিয়ে ${data.removedCount}টি ডুপ্লিকেট/ভুল সারি অপসারণ করা হয়েছে।`
          : `Saved backup ${data.backup.id} and removed ${data.removedCount} duplicate/invalid row(s).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Clean CSV failed', 'error');
    } finally {
      setCsvLoading(false);
    }
  }

  async function runFullHealthReport() {
    setHealthLoading(true);
    try {
      const res = await authFetch('/api/smtp/health-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host,
          authCheckedEmail: authResult?.email,
          authSuccess: authResult?.authenticated,
          csvSummary: csvAudit?.summary,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Health report failed');
      setProbeResults(data.ports || []);
      setHealthReport(data.report);
      await onRefreshOverview();
      onNotify(
        lang === 'bn'
          ? 'সম্পূর্ণ Gmail SMTP Health Report তৈরি হয়েছে।'
          : 'Full Gmail SMTP Health Report generated.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Health report error', 'error');
    } finally {
      setHealthLoading(false);
    }
  }

  async function openSecurityGuide(item: SecurityGuideItem) {
    setSelectedSecurity(item);
    try {
      await authFetch('/api/smtp/log-security-confirmation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionType: item.id,
          title: lang === 'bn' ? item.titleBn : item.titleEn,
          url: item.url,
        }),
      });
      await onRefreshOverview();
    } catch {
      // Non-blocking audit log
    }
  }

  async function downloadHealthMarkdown(rep: GeneratedReport) {
    const filename = `smtp_health_report_${rep.id}.md`;
    const blob = new Blob([rep.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);

    try {
      await writeReportsToLinkedDesktopFolder([{ filename, content: rep.markdown }], false);
    } catch {
      // Non-blocking Desktop mirror
    }
  }

  const capabilityMatrix = [
    {
      feature: 'SMTP Host / Port Check',
      statusBn: 'সম্ভব · সক্রিয়',
      statusEn: 'Available · Live Probe',
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      feature: 'SMTP Authentication',
      statusBn: 'সম্ভব · সক্রিয়',
      statusEn: 'Available · Nodemailer',
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      feature: 'App Password Connection',
      statusBn: 'সম্ভব · সক্রিয়',
      statusEn: 'Available · 16-char Auth',
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      feature: 'CSV Analysis',
      statusBn: 'সম্ভব · MX ও ডুপ্লিকেট চেক',
      statusEn: 'Available · MX & Syntax',
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      feature: 'Automatic Backup',
      statusBn: 'সম্ভব · পরিবর্তনের আগে স্ন্যাপশট',
      statusEn: 'Available · Pre-Edit Snapshot',
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      feature: 'Gmail Password Change',
      statusBn: 'Google-এর Security পেজে নিশ্চিতকরণ',
      statusEn: 'Confirm on Google Security Page',
      tone: 'text-amber-600 dark:text-amber-400',
    },
    {
      feature: '2FA / Authenticator Management',
      statusBn: 'Google-এর Security পেজে নিশ্চিতকরণ',
      statusEn: 'Confirm on Google Security Page',
      tone: 'text-amber-600 dark:text-amber-400',
    },
    {
      feature: 'App Password Revoke / Create',
      statusBn: 'Google Account Settings-এ নিশ্চিতকরণ',
      statusEn: 'Confirm in Google Account Settings',
      tone: 'text-amber-600 dark:text-amber-400',
    },
    {
      feature: 'SMTP Health Report',
      statusBn: 'সম্ভব · ডাউনলোডযোগ্য রিপোর্ট',
      statusEn: 'Available · Exportable Report',
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Mode Switcher: MH.it Bulk SMTP & IMAP Extractor vs Port Probe & CSV Audit */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPanelView('mh_it')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              panelView === 'mh_it'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>
              {lang === 'bn'
                ? 'MH.it Bulk SMTP · IMAP Extractor · Desktop রিপোর্ট'
                : 'MH.it Bulk SMTP · IMAP Extractor · Desktop Reports'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPanelView('diagnostics')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              panelView === 'diagnostics'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>
              {lang === 'bn'
                ? 'SMTP পোর্ট প্রোব, CSV অডিট ও সিকিউরিটি'
                : 'SMTP Port Probe, CSV Audit & Security'}
            </span>
          </button>
        </div>
      </div>

      {panelView === 'mh_it' ? (
        <MhItSuitePanel lang={lang} mode="dashboard" onNotify={onNotify} />
      ) : (
        <>
          {/* Header & 1-Click Full SMTP Health Report Action */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'Gmail SMTP ম্যানেজমেন্ট ও হেলথ সেন্টার' : 'Gmail SMTP Management & Diagnostics'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {lang === 'bn'
                  ? 'SMTP পোর্ট প্রোব, App Password লগইন যাচাই, CSV MX অডিট, স্বয়ংক্রিয় ব্যাকআপ এবং Google Security নিশ্চিতকরণ।'
                  : 'Live SMTP port probe, App Password verification, CSV MX audit, automatic backup, and Google Security confirmation.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={triggerCsvBackup}
                disabled={csvLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <ArchiveRestore className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'অটো ব্যাকআপ নিন' : 'Backup CSVs Now'}</span>
              </button>

              <button
                type="button"
                onClick={runFullHealthReport}
                disabled={healthLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>
                  {healthLoading
                    ? lang === 'bn'
                      ? 'রিপোর্ট তৈরি হচ্ছে...'
                      : 'Generating...'
                    : lang === 'bn'
                      ? 'SMTP Health Report তৈরি করুন'
                      : 'Generate SMTP Health Report'}
                </span>
              </button>
            </div>
          </section>

      {/* Capability Status Matrix */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {lang === 'bn' ? 'Gmail SMTP ফিচার ও অবস্থা ম্যাট্রিক্স' : 'Gmail SMTP Feature & Policy Matrix'}
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            9 / 9 modules
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
          {[0, 3, 6].map((startIdx) => (
            <div key={startIdx} className="divide-y divide-slate-200 dark:divide-slate-800">
              {capabilityMatrix.slice(startIdx, startIdx + 3).map((item) => (
                <div
                  key={item.feature}
                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {item.feature}
                  </span>
                  <span className={`text-right font-medium shrink-0 ${item.tone}`}>
                    {lang === 'bn' ? item.statusBn : item.statusEn}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>

      {/* Port Probe & App Password Auth */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Host / Port Probe */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'SMTP Host ও Port চেক' : 'SMTP Host & Port Check'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {lang === 'bn'
                  ? 'Port 587 (STARTTLS), 465 (SSL), 25 বা কাস্টম পোর্টে সরাসরি সংযোগ ও লেটেন্সি যাচাই।'
                  : 'Real TCP/TLS handshake test across Ports 587 (STARTTLS), 465 (SSL), 25, or a custom port.'}
              </p>
            </div>
            <Server className="w-5 h-5 text-slate-400 shrink-0" />
          </div>

          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <input
              type="text"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="smtp.gmail.com"
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            <input
              type="number"
              value={customPort}
              onChange={(e) => setCustomPort(e.target.value)}
              placeholder={lang === 'bn' ? 'কাস্টম Port' : 'Port'}
              className="w-24 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={runPortProbe}
              disabled={probing || !host.trim()}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {probing
                ? lang === 'bn'
                  ? 'পরীক্ষা চলছে...'
                  : 'Probing...'
                : lang === 'bn'
                  ? 'Port পরীক্ষা'
                  : 'Run Probe'}
            </button>
          </div>

          {probeResults.length > 0 && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {probeResults.map((r) => (
                <div
                  key={r.port}
                  className="px-4 py-3 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-mono">
                      {r.reachable ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                      )}
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Port {r.port}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span
                        className={
                          r.reachable
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {r.reachable ? 'REACHABLE' : 'BLOCKED'}
                      </span>
                      {r.tlsVerified && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-500 dark:text-slate-400">TLS OK</span>
                        </>
                      )}
                    </div>
                    {(r.banner || r.error) && (
                      <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate pl-6">
                        {r.banner || r.error}
                      </div>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {r.latencyMs} ms
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* App Password Authentication Check */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'SMTP Auth ও App Password সংযোগ' : 'SMTP Authentication & App Password'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {lang === 'bn'
                  ? 'আপনার Gmail ও 16-অক্ষরের App Password সরাসরি যাচাই করুন (পাসওয়ার্ড ডিস্কে সংরক্ষণ করা হয় না)।'
                  : 'Verify live Gmail SMTP login using a 16-character App Password (never persisted to disk).'}
              </p>
            </div>
            <KeyRound className="w-5 h-5 text-slate-400 shrink-0" />
          </div>

          <form onSubmit={runAuthCheck} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="sm:col-span-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
              />
              <select
                value={authPort}
                onChange={(e) => setAuthPort(Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                <option value={587}>Port 587 (TLS)</option>
                <option value={465}>Port 465 (SSL)</option>
              </select>
            </div>

            <div className="flex gap-2">
              <input
                type="password"
                required
                value={appPassword}
                onChange={(e) => setAppPassword(e.target.value)}
                placeholder={lang === 'bn' ? '16-অক্ষরের App Password' : '16-char Google App Password'}
                className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={authLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <MailCheck className="w-3.5 h-3.5" />
                <span>{authLoading ? 'Testing...' : lang === 'bn' ? 'Auth যাচাই' : 'Verify Login'}</span>
              </button>
            </div>
          </form>

          {authResult && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                authResult.authenticated
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-800 dark:text-red-300'
              }`}
            >
              {authResult.authenticated ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="font-medium">{authResult.message}</div>
                <div className="font-mono text-[11px] opacity-80 mt-0.5">
                  Latency: {authResult.latencyMs} ms
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* CSV SMTP Account Audit + Automatic Backup */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn'
                ? 'CSV অ্যাকাউন্ট বিশ্লেষণ ও স্বয়ংক্রিয় ব্যাকআপ'
                : 'CSV Account Analysis & Automatic Backup'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {lang === 'bn'
                ? 'CSV আপলোড বা অডিট করুন, ডোমেইন MX DNS যাচাই করুন এবং পরিবর্তনের আগে স্বয়ংক্রিয় ব্যাকআপসহ ডুপ্লিকেট পরিষ্কার করুন।'
                : 'Upload or audit CSV accounts, validate live MX DNS records, and clean duplicates with automatic pre-change backups.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={csvFileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={csvLoading}
              onClick={() => csvFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'CSV আপলোড' : 'Upload CSV'}</span>
            </button>
            <button
              type="button"
              disabled={csvLoading}
              onClick={() => runCsvAudit('workspace')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>
                {lang === 'bn' ? `ওয়ার্কস্পেস অডিট (${activeCsvPath})` : `Audit ${activeCsvPath}`}
              </span>
            </button>
            <button
              type="button"
              disabled={csvLoading || !csvText.trim()}
              onClick={() => runCsvAudit('pasted')}
              className="px-3.5 py-2 rounded-lg text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {lang === 'bn' ? 'পেস্ট করা CSV অডিট' : 'Audit Pasted CSV'}
            </button>
          </div>
        </div>

        <textarea
          rows={3}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          placeholder="email,smtp_host,port,app_password_set&#10;team@gmail.com,smtp.gmail.com,587,yes"
          className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
        />

        {csvAudit && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                <span>Total: {csvAudit.summary.total}</span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-600 dark:text-emerald-400">
                  Healthy: {csvAudit.summary.healthyCount}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-amber-600 dark:text-amber-400">
                  Warnings: {csvAudit.summary.warningCount}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-red-600 dark:text-red-400">
                  Errors: {csvAudit.summary.errorCount}
                </span>
              </div>

              {(csvAudit.summary.warningCount > 0 || csvAudit.summary.errorCount > 0) && (
                <button
                  type="button"
                  disabled={csvLoading}
                  onClick={cleanWorkspaceCsvWithBackup}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'bn'
                      ? 'ব্যাকআপসহ ডুপ্লিকেট/ভুল সারি পরিষ্কার করুন'
                      : 'Deduplicate & Clean CSV (Auto-Backup)'}
                  </span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2 font-medium">#</th>
                    <th className="px-4 py-2 font-medium">Email</th>
                    <th className="px-4 py-2 font-medium">Host:Port</th>
                    <th className="px-4 py-2 font-medium">MX DNS</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {csvAudit.rows.map((r) => (
                    <tr key={`${r.rowNumber}_${r.email}`}>
                      <td className="px-4 py-2 text-slate-400">{r.rowNumber}</td>
                      <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{r.email}</td>
                      <td className="px-4 py-2 text-slate-600 dark:text-slate-300">
                        {r.smtpHost}:{r.port}
                      </td>
                      <td className="px-4 py-2">
                        {r.mxValid ? (
                          <span className="text-emerald-600 dark:text-emerald-400">Valid</span>
                        ) : (
                          <span className="text-red-600 dark:text-red-400">None</span>
                        )}
                      </td>
                      <td className="px-4 py-2 uppercase font-semibold">
                        <span
                          className={
                            r.status === 'healthy'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : r.status === 'warning'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-4 py-2 font-sans text-slate-500 dark:text-slate-400">
                        {r.issue || 'OK'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Live SMTP Health Report Output */}
      {healthReport && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {healthReport.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {healthReport.summary}
              </p>
            </div>
            <button
              type="button"
              onClick={() => downloadHealthMarkdown(healthReport)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'Health Report ডাউনলোড' : 'Download Report (.md)'}</span>
            </button>
          </div>
          <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap overflow-x-auto">
            {healthReport.markdown}
          </pre>
        </section>
      )}

      {/* Google Security Confirmation Actions */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn'
                ? 'Google Account সিকিউরিটি ও নিশ্চিতকরণ পেজ'
                : 'Google Security Confirmation Actions'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {lang === 'bn'
                ? 'Gmail Password পরিবর্তন, 2FA / Authenticator এবং App Password Revoke বা Create করতে নিচের অপশন থেকে Google-এর অফিশিয়াল পেজে নিশ্চিত করুন।'
                : 'Select a security workflow below to verify steps and open Google’s official confirmation page.'}
            </p>
          </div>
          <Shield className="w-5 h-5 text-amber-500 shrink-0" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {GOOGLE_SECURITY_ACTIONS.map((item) => {
            const active = selectedSecurity?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openSecurityGuide(item)}
                className={`text-left p-4 rounded-lg border transition-colors ${
                  active
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-amber-500/50'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'bn' ? item.titleBn : item.titleEn}
                </div>
                <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                  {lang === 'bn' ? item.statusBn : item.statusEn}
                </div>
              </button>
            );
          })}
        </div>

        {selectedSecurity && (
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? selectedSecurity.titleBn : selectedSecurity.titleEn}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {lang === 'bn' ? selectedSecurity.stepsBn : selectedSecurity.stepsEn}
              </p>
            </div>
            <a
              href={selectedSecurity.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
            >
              <span>{lang === 'bn' ? 'Google Security পেজ খুলুন' : 'Open Google Security Page'}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}
      </section>
        </>
      )}
    </div>
  );
};
