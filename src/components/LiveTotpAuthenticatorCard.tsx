import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FolderPlus,
  KeyRound,
  Lock,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Shuffle,
  Trash2,
  Upload,
} from 'lucide-react';
import QRCode from 'qrcode';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lang, TotpAlgorithm, TotpProject } from '../types';
import { authFetch, downloadProtectedFile } from '../utils/authFetch';
import {
  buildOtpAuthUri,
  computeBrowserTotp,
  generateRandomBase32Secret,
  parseOtpAuthUri,
} from '../utils/totp';

interface Props {
  lang: Lang;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
  copyToClipboard: (value: string, label: string) => void;
}

type WorkbenchTab = 'authenticator' | 'projects' | 'auto_api';

const SAMPLE_JSON_PROJECT = JSON.stringify(
  {
    projectName: 'MH.it Gmail 2FA Vault',
    description: 'Sample RFC 6238 JSON 2FA Project for Auto API & Live Authenticator',
    entries: [
      {
        label: 'demo1@gmail.com',
        issuer: 'Google',
        secret: 'JBSWY3DPEHPK3PXP',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
      },
      {
        label: 'admin-ops@company.com',
        issuer: 'Workspace',
        secret: 'GEZDGNBVGY3TQOJQ',
        algorithm: 'SHA256',
        digits: 6,
        period: 30,
      },
    ],
  },
  null,
  2
);

export const LiveTotpAuthenticatorCard: React.FC<Props> = ({
  lang,
  onNotify,
  copyToClipboard,
}) => {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('authenticator');
  const [tickSec, setTickSec] = useState(() => Math.floor(Date.now() / 1000));

  // Single RFC 6238 Live Authenticator state
  const [secretInput, setSecretInput] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [labelInput, setLabelInput] = useState('Account');
  const [issuerInput, setIssuerInput] = useState('MHITSOLUTION');
  const [algorithm, setAlgorithm] = useState<TotpAlgorithm>('SHA1');
  const [digits, setDigits] = useState<6 | 7 | 8>(6);
  const [period, setPeriod] = useState<number>(30);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [serverSyncCode, setServerSyncCode] = useState<string | null>(null);

  // JSON Projects & Auto API state
  const [projects, setProjects] = useState<TotpProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [showImportJson, setShowImportJson] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [importProjectName, setImportProjectName] = useState('');
  const [newEntryLabel, setNewEntryLabel] = useState('');
  const [newEntryIssuer, setNewEntryIssuer] = useState('Google');
  const [newEntrySecret, setNewEntrySecret] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiTestResult, setApiTestResult] = useState<string | null>(null);
  const [apiTesting, setApiTesting] = useState(false);
  const [snippetLang, setSnippetLang] = useState<'curl' | 'python' | 'js'>('curl');
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  // Real-time 1-second RFC 6238 clock tick
  useEffect(() => {
    const timer = setInterval(() => {
      setTickSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const loadProjects = useCallback(async () => {
    setProjectsLoading(true);
    try {
      const res = await authFetch('/api/totp/projects');
      if (res.ok) {
        const data = (await res.json()) as { projects: TotpProject[] };
        const list = data.projects || [];
        setProjects(list);
        setSelectedProjectId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : list[0]?.id || ''
        );
      }
    } catch {
      // non-fatal
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  // Auto-parse otpauth:// URI when pasted into secret box
  const handleSecretChange = (val: string) => {
    setSecretInput(val);
    const parsed = parseOtpAuthUri(val);
    if (parsed) {
      setLabelInput(parsed.label);
      setIssuerInput(parsed.issuer);
      setAlgorithm(parsed.algorithm);
      setDigits(parsed.digits);
      setPeriod(parsed.period);
    }
  };

  // Live local RFC 6238 computation on every tick
  const liveComputed = useMemo(() => {
    void tickSec;
    if (!secretInput.trim()) return null;
    return computeBrowserTotp(secretInput, period, digits, algorithm);
  }, [secretInput, period, digits, algorithm, tickSec]);

  const effectiveOtpAuthUri = useMemo(() => {
    if (!secretInput.trim()) return '';
    const parsed = parseOtpAuthUri(secretInput);
    return buildOtpAuthUri({
      secret: parsed ? parsed.secret : secretInput,
      label: labelInput,
      issuer: issuerInput,
      algorithm,
      digits,
      period,
    });
  }, [secretInput, labelInput, issuerInput, algorithm, digits, period]);

  useEffect(() => {
    if (!showQr || !effectiveOtpAuthUri || !liveComputed) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(effectiveOtpAuthUri, { width: 180, margin: 1 })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));
  }, [showQr, effectiveOtpAuthUri, liveComputed]);

  const handleServerVerifyTotp = async () => {
    if (!secretInput.trim()) return;
    try {
      const res = await authFetch('/api/accounts/totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: secretInput,
          periodSeconds: period,
          digits,
          algorithm,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid Base32 / otpauth secret');
      setServerSyncCode(data.code);
      onNotify(
        lang === 'bn'
          ? `সার্ভার RFC 6238 ভেরিফাইড: ${data.code}`
          : `Server RFC 6238 verified: ${data.code} (${data.algorithm}, ${data.digits}d/${data.periodSeconds}s)`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'TOTP verification failed', 'error');
    }
  };

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  );

  // Live computed codes for every entry in selected JSON project
  const projectLiveEntries = useMemo(() => {
    void tickSec;
    if (!selectedProject) return [];
    return selectedProject.entries.map((entry) => {
      const totp = computeBrowserTotp(entry.secret, entry.period, entry.digits, entry.algorithm);
      return {
        entry,
        totp,
      };
    });
  }, [selectedProject, tickSec]);

  const handleAutoCreateApiProject = async (seedCurrentSecret = false) => {
    try {
      const seedEntries =
        seedCurrentSecret && secretInput.trim() && liveComputed
          ? [
              {
                label: labelInput || 'Account',
                issuer: issuerInput || 'MHITSOLUTION',
                secret: parseOtpAuthUri(secretInput)?.secret || secretInput.trim(),
                algorithm,
                digits,
                period,
              },
            ]
          : [
              {
                label: 'demo-account@gmail.com',
                issuer: 'MH.it Auto API',
                secret: generateRandomBase32Secret(20),
                algorithm: 'SHA1',
                digits: 6,
                period: 30,
              },
            ];

      const res = await authFetch('/api/totp/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `Auto API 2FA (${projects.length + 1})`,
          description: 'Auto-created RFC 6238 JSON Project + Live REST API Key',
          entries: seedEntries,
          apiEnabled: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create project');
      await loadProjects();
      if (data.project?.id) setSelectedProjectId(data.project.id);
      setActiveTab('auto_api');
      onNotify(
        lang === 'bn'
          ? `অটো API + JSON প্রজেক্ট "${data.project?.name}" তৈরি হয়েছে।`
          : `Auto API & JSON Project "${data.project?.name}" created!`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Auto API creation failed', 'error');
    }
  };

  const handleAddCurrentToProject = async () => {
    if (!liveComputed || !secretInput.trim()) {
      onNotify('Enter a valid Base32 secret or otpauth:// URI first.', 'error');
      return;
    }
    if (!selectedProject) {
      await handleAutoCreateApiProject(true);
      return;
    }
    try {
      const parsed = parseOtpAuthUri(secretInput);
      const res = await authFetch(`/api/totp/projects/${selectedProject.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          addEntry: {
            label: labelInput || 'Account',
            issuer: issuerInput || 'MHITSOLUTION',
            secret: parsed ? parsed.secret : secretInput.trim(),
            algorithm,
            digits,
            period,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add entry');
      await loadProjects();
      setActiveTab('projects');
      onNotify(`Saved "${labelInput}" to ${selectedProject.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
    }
  };

  const handleImportJsonProject = async (mergeIntoCurrent = false) => {
    if (!jsonText.trim()) {
      onNotify('Paste JSON content or load a .json file first.', 'error');
      return;
    }
    try {
      const res = await authFetch('/api/totp/projects/import-json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonText,
          projectName: importProjectName.trim() || undefined,
          targetProjectId: mergeIntoCurrent && selectedProject ? selectedProject.id : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      await loadProjects();
      if (data.project?.id) setSelectedProjectId(data.project.id);
      setShowImportJson(false);
      setJsonText('');
      setImportProjectName('');
      onNotify(
        `Imported ${data.addedCount} RFC 6238 entry(ies) into "${data.project?.name}"${
          data.skippedErrors?.length ? ` (${data.skippedErrors.length} skipped)` : ''
        }.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'JSON import failed', 'error');
    }
  };

  const handleUploadJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setJsonText(text);
      if (!importProjectName.trim()) {
        setImportProjectName(file.name.replace(/\.json$/i, ''));
      }
      setShowImportJson(true);
    } catch {
      onNotify('Could not read JSON file', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleAddInlineEntry = async () => {
    if (!selectedProject || !newEntrySecret.trim()) {
      onNotify('Select a project and enter a Base32 secret.', 'error');
      return;
    }
    try {
      const res = await authFetch(`/api/totp/projects/${selectedProject.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          addEntry: {
            label: newEntryLabel.trim() || 'Account',
            issuer: newEntryIssuer.trim() || 'MH.it 2FA',
            secret: newEntrySecret.trim(),
            algorithm: 'SHA1',
            digits: 6,
            period: 30,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add entry');
      setNewEntryLabel('');
      setNewEntrySecret('');
      await loadProjects();
      onNotify('Added 2FA entry to JSON project.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Add failed', 'error');
    }
  };

  const handleUpdateProject = async (patch: Record<string, unknown>, toast?: string) => {
    if (!selectedProject) return;
    try {
      const res = await authFetch(`/api/totp/projects/${selectedProject.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed');
      await loadProjects();
      if (toast) onNotify(toast);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleDeleteProject = async () => {
    if (!selectedProject) return;
    try {
      const res = await authFetch(`/api/totp/projects/${selectedProject.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Delete failed');
      await loadProjects();
      onNotify(`Deleted JSON project "${selectedProject.name}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleTestAutoApi = async () => {
    if (!selectedProject) return;
    setApiTesting(true);
    setApiTestResult(null);
    try {
      const res = await fetch(
        `/api/totp/auto/${encodeURIComponent(selectedProject.id)}?api_key=${encodeURIComponent(
          selectedProject.apiKey
        )}`
      );
      const data = await res.json();
      setApiTestResult(JSON.stringify(data, null, 2));
      await loadProjects();
    } catch (err) {
      setApiTestResult(
        JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Request failed' }, null, 2)
      );
    } finally {
      setApiTesting(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const autoGetUrl = selectedProject
    ? `${origin}/api/totp/auto/${selectedProject.id}?api_key=${selectedProject.apiKey}`
    : `${origin}/api/totp/auto/<PROJECT_ID>?api_key=<YOUR_API_KEY>`;

  const apiSnippet = useMemo(() => {
    const key = selectedProject?.apiKey || 'mh_2fa_your_key';
    const pid = selectedProject?.id || 'proj_id';
    if (snippetLang === 'python') {
      return `import requests\nr = requests.get("${origin}/api/totp/auto/${pid}", headers={"X-API-Key": "${key}"})\nprint(r.json()["code"])  # Live RFC 6238 OTP`;
    }
    if (snippetLang === 'js') {
      return `const res = await fetch("${origin}/api/totp/auto/${pid}", {\n  headers: { "X-API-Key": "${key}" }\n});\nconst data = await res.json();\nconsole.log(data.code, data.codes);`;
    }
    return `curl -s "${origin}/api/totp/auto/${pid}" -H "X-API-Key: ${key}"`;
  }, [origin, selectedProject, snippetLang]);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-500 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn'
                ? 'আপগ্রেড লাইভ 2FA Authenticator (RFC 6238 + JSON প্রজেক্ট + Auto API)'
                : 'Live 2FA Authenticator (RFC 6238 TOTP · JSON Project · Auto API)'}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {lang === 'bn'
              ? 'SHA-1/256/512, ৬-৮ ডিজিট, otpauth:// QR, JSON প্রজেক্ট ভল্ট ও এক্সটার্নাল বটের জন্য Auto API।'
              : 'SHA-1/256/512, 6–8 digits, otpauth:// URIs & QR, JSON project vault & live Auto API.'}
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('authenticator')}
            className={`px-2.5 py-1 rounded-md transition-colors ${
              activeTab === 'authenticator'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            RFC 6238
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('projects')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
              activeTab === 'projects'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileJson className="w-3 h-3" />
            <span>JSON Project ({projects.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('auto_api')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
              activeTab === 'auto_api'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Code2 className="w-3 h-3" />
            <span>Auto API</span>
          </button>
        </div>
      </div>

      {/* TAB 1: RFC 6238 LIVE AUTHENTICATOR */}
      {activeTab === 'authenticator' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[210px]">
              <input
                type={showSecret ? 'text' : 'password'}
                value={secretInput}
                onChange={(e) => handleSecretChange(e.target.value)}
                placeholder="Base32 Key (JBSW...) or otpauth://totp/..."
                className="w-full pr-9 pl-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowSecret((v) => !v)}
                aria-label="Toggle 2FA secret visibility"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setSecretInput(generateRandomBase32Secret(20));
                setShowSecret(true);
              }}
              title="Generate random cryptographic Base32 key"
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              <Shuffle className="w-3.5 h-3.5 text-amber-500" />
              <span>Random Key</span>
            </button>
            <button
              type="button"
              onClick={() => void handleServerVerifyTotp()}
              disabled={!liveComputed}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Verify</span>
            </button>
          </div>

          {/* RFC 6238 Parameter Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
            <input
              type="text"
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              placeholder="Account / Label"
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
            />
            <input
              type="text"
              value={issuerInput}
              onChange={(e) => setIssuerInput(e.target.value)}
              placeholder="Issuer"
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
            />
            <select
              value={algorithm}
              onChange={(e) => setAlgorithm(e.target.value as TotpAlgorithm)}
              className="px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200"
            >
              <option value="SHA1">HMAC-SHA1</option>
              <option value="SHA256">HMAC-SHA256</option>
              <option value="SHA512">HMAC-SHA512</option>
            </select>
            <select
              value={digits}
              onChange={(e) => setDigits(Number(e.target.value) as 6 | 7 | 8)}
              className="px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200"
            >
              <option value={6}>6 Digits</option>
              <option value={7}>7 Digits</option>
              <option value={8}>8 Digits</option>
            </select>
            <select
              value={period}
              onChange={(e) => setPeriod(Number(e.target.value))}
              className="px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200"
            >
              <option value={15}>15s Step</option>
              <option value={30}>30s Step</option>
              <option value={60}>60s Step</option>
            </select>
          </div>

          {secretInput.trim() && !liveComputed && (
            <div className="text-xs text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
              Invalid Base32 key or otpauth:// URI (use Base32 characters A–Z and 2–7).
            </div>
          )}

          {liveComputed && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <span>{liveComputed.algorithm}</span>
                    <span>·</span>
                    <span>{liveComputed.digits} DIGITS</span>
                    <span>·</span>
                    <span>{liveComputed.periodSeconds}s</span>
                    {serverSyncCode === liveComputed.code && (
                      <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                        <Check className="w-3 h-3" /> Server Synced
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-3xl font-bold font-mono tabular-nums tracking-[0.18em] text-slate-900 dark:text-slate-100">
                    {liveComputed.digits === 6
                      ? `${liveComputed.code.slice(0, 3)} ${liveComputed.code.slice(3)}`
                      : `${liveComputed.code.slice(0, 4)} ${liveComputed.code.slice(4)}`}
                  </div>
                  <div className="mt-1 flex items-center gap-3 text-[11px] font-mono text-slate-500">
                    <span>Prev: {liveComputed.previousCode}</span>
                    <span>Next: {liveComputed.nextCode}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                    {liveComputed.secondsRemaining}s
                  </span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(liveComputed.code, '2FA Code')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-500/50"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'কপি' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowQr((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-500/50"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>QR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAddCurrentToProject()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add to JSON</span>
                  </button>
                </div>
              </div>

              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-1000 ${
                    liveComputed.secondsRemaining <= 5 ? 'bg-red-500' : 'bg-amber-500'
                  }`}
                  style={{
                    width: `${Math.max(
                      0,
                      Math.min(100, (liveComputed.secondsRemaining / liveComputed.periodSeconds) * 100)
                    )}%`,
                  }}
                />
              </div>

              {showQr && qrDataUrl && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-4">
                  <img
                    src={qrDataUrl}
                    alt="2FA QR Code"
                    className="w-28 h-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1"
                  />
                  <div className="flex-1 min-w-[180px] space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      otpauth:// URI (Scan with Authenticator App)
                    </div>
                    <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[10px] break-all text-slate-600 dark:text-slate-400">
                      {effectiveOtpAuthUri}
                    </div>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(effectiveOtpAuthUri, 'otpauth URI')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <Copy className="w-3 h-3" /> Copy URI
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: JSON PROJECTS VAULT */}
      {activeTab === 'projects' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            >
              {projects.length === 0 ? (
                <option value="">No JSON Projects yet — click Add JSON</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.entries.length} keys)
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              onClick={() => setShowImportJson((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Add JSON Project</span>
            </button>

            <input
              ref={jsonFileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleUploadJsonFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => jsonFileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
              title="Upload .json file"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>.json</span>
            </button>

            {selectedProject && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void downloadProtectedFile(
                      `/api/totp/projects/${selectedProject.id}/export`,
                      `${selectedProject.name.replace(/\s+/g, '_')}_2fa_project.json`
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  title="Export JSON project"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteProject()}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20"
                  title="Delete project"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          {showImportJson && (
            <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  value={importProjectName}
                  onChange={(e) => setImportProjectName(e.target.value)}
                  placeholder="Project Name (optional, auto-read from JSON)"
                  className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setJsonText(SAMPLE_JSON_PROJECT)}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                >
                  Load Sample JSON
                </button>
              </div>
              <textarea
                rows={5}
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                placeholder={`Paste JSON project ({ "projectName": "...", "entries": [{"label":"...","secret":"JBSW..."}] } or [{"email":"...","secret":"..."}] or {"email":"SECRET"})`}
                className="w-full p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px]"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleImportJsonProject(false)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400"
                >
                  Save as New JSON Project
                </button>
                {selectedProject && (
                  <button
                    type="button"
                    onClick={() => void handleImportJsonProject(true)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 font-semibold"
                  >
                    Merge into "{selectedProject.name}"
                  </button>
                )}
              </div>
            </div>
          )}

          {selectedProject && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
              <input
                type="text"
                value={newEntryLabel}
                onChange={(e) => setNewEntryLabel(e.target.value)}
                placeholder="Label / Email"
                className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <input
                type="text"
                value={newEntryIssuer}
                onChange={(e) => setNewEntryIssuer(e.target.value)}
                placeholder="Issuer"
                className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <input
                type="text"
                value={newEntrySecret}
                onChange={(e) => setNewEntrySecret(e.target.value)}
                placeholder="Base32 Secret / otpauth://"
                className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
              />
              <button
                type="button"
                onClick={() => void handleAddInlineEntry()}
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Entry</span>
              </button>
            </div>
          )}

          {/* Live Ticking Codes List for JSON Project */}
          {projectsLoading && projects.length === 0 ? (
            <div className="text-xs text-slate-500 py-4 text-center">Loading JSON projects...</div>
          ) : selectedProject && projectLiveEntries.length > 0 ? (
            <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
              {projectLiveEntries.map(({ entry, totp }) => (
                <div
                  key={entry.id}
                  className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {entry.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {entry.issuer}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {entry.algorithm}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {totp ? `Remaining: ${totp.secondsRemaining}s · Next: ${totp.nextCode}` : 'Invalid Secret'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {totp && (
                      <button
                        type="button"
                        onClick={() => copyToClipboard(totp.code, entry.label)}
                        className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-sm font-bold text-amber-600 dark:text-amber-400 hover:border-amber-500"
                        title="Click to copy live code"
                      >
                        {totp.code}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void handleUpdateProject({ removeEntryId: entry.id }, 'Entry removed')
                      }
                      className="text-slate-400 hover:text-red-500 p-1"
                      title="Remove entry"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 space-y-2">
              <p>No JSON 2FA entries in view yet.</p>
              <button
                type="button"
                onClick={() => {
                  setJsonText(SAMPLE_JSON_PROJECT);
                  setShowImportJson(true);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold"
              >
                <FileJson className="w-3.5 h-3.5" />
                <span>Create Sample JSON Project</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: AUTO API CREATOR */}
      {activeTab === 'auto_api' && (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-medium"
            >
              {projects.length === 0 ? (
                <option value="">No API Project yet</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.apiEnabled ? 'LIVE' : 'PAUSED'} ({p.requestCount} calls)
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              onClick={() => void handleAutoCreateApiProject(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Auto Create API</span>
            </button>
          </div>

          {selectedProject ? (
            <div className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5">
              {/* API Key & Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">API Key:</span>
                  <code className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                    {showApiKey ? selectedProject.apiKey : `${selectedProject.apiKey.slice(0, 10)}••••••••`}
                  </code>
                  <button
                    type="button"
                    onClick={() => setShowApiKey((v) => !v)}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(selectedProject.apiKey, 'Auto API Key')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleUpdateProject(
                        { apiEnabled: !selectedProject.apiEnabled },
                        selectedProject.apiEnabled ? 'API Paused' : 'API Activated'
                      )
                    }
                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                      selectedProject.apiEnabled
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    {selectedProject.apiEnabled ? 'LIVE' : 'PAUSED'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleUpdateProject({ rotateApiKey: true }, 'Rotated Auto API Key')
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
                  >
                    <RefreshCw className="w-3 h-3" /> Rotate
                  </button>
                </div>
              </div>

              {/* Endpoint URL */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Auto Endpoint (GET / POST JSON)</span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(autoGetUrl, 'Auto API URL')}
                    className="text-amber-600 dark:text-amber-400 hover:underline font-medium"
                  >
                    Copy Full URL
                  </button>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] break-all text-slate-700 dark:text-slate-300">
                  {`/api/totp/auto/${selectedProject.id}?api_key=${
                    showApiKey ? selectedProject.apiKey : 'mh_2fa_***'
                  }`}
                </div>
              </div>

              {/* Code Snippets + Live Test */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="inline-flex gap-1">
                    {(['curl', 'python', 'js'] as const).map((langOpt) => (
                      <button
                        key={langOpt}
                        type="button"
                        onClick={() => setSnippetLang(langOpt)}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                          snippetLang === langOpt
                            ? 'bg-amber-500 text-slate-950 font-bold'
                            : 'bg-white dark:bg-slate-900 text-slate-500'
                        }`}
                      >
                        {langOpt}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyToClipboard(apiSnippet, `${snippetLang.toUpperCase()} Snippet`)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTestAutoApi()}
                      disabled={apiTesting}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-500 disabled:opacity-50 text-[11px]"
                    >
                      <Play className="w-3 h-3" />
                      <span>{apiTesting ? 'Calling...' : 'Test API'}</span>
                    </button>
                  </div>
                </div>
                <pre className="p-2.5 rounded bg-slate-900 text-emerald-300 font-mono text-[10px] overflow-x-auto">
                  {apiSnippet}
                </pre>
              </div>

              {apiTestResult && (
                <pre className="p-2.5 rounded bg-white dark:bg-slate-900 border border-emerald-500/30 font-mono text-[10px] text-slate-800 dark:text-emerald-300 max-h-40 overflow-auto">
                  {apiTestResult}
                </pre>
              )}
            </div>
          ) : (
            <div className="p-4 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-center text-slate-500">
              Click <strong>Auto Create API</strong> above to automatically generate a JSON 2FA Project, API Key, and live REST endpoint.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
