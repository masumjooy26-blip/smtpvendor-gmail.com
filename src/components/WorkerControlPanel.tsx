import {
  Activity,
  Ban,
  BookOpen,
  CheckCircle2,
  Copy,
  Edit3,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Lang,
  PublicWorkerProfile,
  WorkerActivityEntry,
  WorkerAssignableTab,
  WorkerPermissions,
} from '../types';
import { authFetch } from '../utils/authFetch';
import { compressImageFileToDataUrl, isSafeDisplayImageSrc } from '../utils/branding';

interface WorkerControlPanelProps {
  lang: Lang;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

const ALL_WORKER_TABS: Array<{ id: WorkerAssignableTab; bn: string; en: string }> = [
  { id: 'accounts', bn: 'লগইন, 2FA ও পাসওয়ার্ড', en: 'Gmail Accounts Control' },
  { id: 'sender', bn: 'SMTP ডাটা সেন্ডার', en: 'SMTP Data Sender' },
  { id: 'smtp', bn: 'Gmail SMTP টেস্টার', en: 'Gmail SMTP Diagnostics' },
  { id: 'business', bn: 'বিজনেস হিসাব', en: 'Business Hisab' },
  { id: 'files', bn: 'ফাইল অপটিমাইজার', en: 'File Optimizer' },
  { id: 'desktop', bn: 'ডেস্কটপ ও PC', en: 'Desktop & PC' },
  { id: 'mesh', bn: 'মোবাইল ও LAN শেয়ার', en: 'LAN Mesh Share' },
  { id: 'reports', bn: 'রিপোর্ট ও সিকিউরিটি', en: 'Reports & Security' },
  { id: 'overview', bn: 'AI কমান্ড সেন্টার', en: 'AI Command Center' },
];

const DEFAULT_PERMISSIONS: WorkerPermissions = {
  allowedTabs: ['accounts', 'sender'],
  canExportData: false,
  canDeleteRecords: false,
  canSendBulkMail: true,
  dailySendLimit: 250,
};

export function WorkerControlPanel({ lang, onNotify }: WorkerControlPanelProps) {
  const [workers, setWorkers] = useState<PublicWorkerProfile[]>([]);
  const [activity, setActivity] = useState<WorkerActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Create Worker form
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [notes, setNotes] = useState('');
  const [avatarImage, setAvatarImage] = useState('');
  const [permissions, setPermissions] = useState<WorkerPermissions>(DEFAULT_PERMISSIONS);
  const [createdWorkerCard, setCreatedWorkerCard] = useState<{
    name: string;
    username: string;
    password: string;
    allowedTabs: WorkerAssignableTab[];
  } | null>(null);

  // Edit Worker modal
  const [editingWorker, setEditingWorker] = useState<PublicWorkerProfile | null>(null);
  const [editPerms, setEditPerms] = useState<WorkerPermissions>(DEFAULT_PERMISSIONS);
  const [editPassword, setEditPassword] = useState('');
  const [editExpiresAt, setEditExpiresAt] = useState('');
  const [editAvatarImage, setEditAvatarImage] = useState<string>('');

  const copyWorkerText = (text: string, label: string) => {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(text).catch(() => {});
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
    onNotify(lang === 'bn' ? `${label} কপি হয়েছে!` : `${label} copied!`);
  };

  const loadWorkers = useCallback(async () => {
    try {
      const res = await authFetch('/api/workers');
      const data = (await res.json()) as {
        workers?: PublicWorkerProfile[];
        activity?: WorkerActivityEntry[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to load workers');
      if (data.workers) setWorkers(data.workers);
      if (data.activity) setActivity(data.activity);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Worker Control', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadWorkers();
  }, [loadWorkers]);

  const toggleTabInPerms = (
    setter: React.Dispatch<React.SetStateAction<WorkerPermissions>>,
    tab: WorkerAssignableTab
  ) => {
    setter((prev) => {
      const has = prev.allowedTabs.includes(tab);
      const next = has
        ? prev.allowedTabs.filter((t) => t !== tab)
        : [...prev.allowedTabs, tab];
      return { ...prev, allowedTabs: next.length > 0 ? next : [tab] };
    });
  };

  const handleCreateWorker = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !username.trim() || password.length < 4) {
      onNotify(
        lang === 'bn'
          ? 'নাম, ইউজারনেম ও কমপক্ষে ৪ অক্ষরের পাসকোড দিন।'
          : 'Name, username, and min 4-char passcode are required.',
        'error'
      );
      return;
    }
    const createdName = name.trim();
    const createdUsername = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    const createdPass = password;
    const createdTabs = [...permissions.allowedTabs];

    setBusy(true);
    try {
      const res = await authFetch('/api/workers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: createdName,
          username: createdUsername,
          password: createdPass,
          expiresAt: expiresAt || undefined,
          notes: notes.trim() || undefined,
          avatarImage: avatarImage || undefined,
          permissions,
        }),
      });
      const data = (await res.json()) as {
        workers?: PublicWorkerProfile[];
        activity?: WorkerActivityEntry[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to create worker');
      if (data.workers) setWorkers(data.workers);
      if (data.activity) setActivity(data.activity);
      setCreatedWorkerCard({
        name: createdName,
        username: createdUsername,
        password: createdPass,
        allowedTabs: createdTabs,
      });
      setName('');
      setUsername('');
      setPassword('');
      setExpiresAt('');
      setNotes('');
      setAvatarImage('');
      setPermissions(DEFAULT_PERMISSIONS);
      onNotify(
        lang === 'bn'
          ? 'নতুন ওয়ার্কার প্রোফাইল তৈরি হয়েছে! নিচে লগইন ডিটেইলস কপি করুন।'
          : 'Worker profile created! Copy the login credentials below.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Worker creation failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEnabled = async (w: PublicWorkerProfile) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/workers/${encodeURIComponent(w.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !w.enabled }),
      });
      const data = (await res.json()) as {
        workers?: PublicWorkerProfile[];
        activity?: WorkerActivityEntry[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Update failed');
      if (data.workers) setWorkers(data.workers);
      if (data.activity) setActivity(data.activity);
      onNotify(
        !w.enabled
          ? lang === 'bn'
            ? `${w.name}-কে অ্যাক্টিভ করা হয়েছে।`
            : `${w.name} activated.`
          : lang === 'bn'
          ? `${w.name}-কে সাথে সাথে সাসপেন্ড ও লগআউট করা হয়েছে।`
          : `${w.name} suspended and active sessions terminated.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle worker', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleKickWorker = async (w: PublicWorkerProfile) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/workers/${encodeURIComponent(w.id)}/kick`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        kickedCount?: number;
        workers?: PublicWorkerProfile[];
        activity?: WorkerActivityEntry[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Kick failed');
      if (data.workers) setWorkers(data.workers);
      if (data.activity) setActivity(data.activity);
      onNotify(
        lang === 'bn'
          ? `${w.name}-এর ${data.kickedCount || 0}টি সেশন সাথে সাথে বন্ধ করা হয়েছে।`
          : `Terminated ${data.kickedCount || 0} active session(s) for ${w.name}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to kick worker', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWorker = async (w: PublicWorkerProfile) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/workers/${encodeURIComponent(w.id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as {
        workers?: PublicWorkerProfile[];
        activity?: WorkerActivityEntry[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      if (data.workers) setWorkers(data.workers);
      if (data.activity) setActivity(data.activity);
      onNotify(
        lang === 'bn'
          ? `ওয়ার্কার ${w.name} মুছে ফেলা হয়েছে।`
          : `Worker ${w.name} removed.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingWorker) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/workers/${encodeURIComponent(editingWorker.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          permissions: editPerms,
          password: editPassword.length >= 4 ? editPassword : undefined,
          expiresAt: editExpiresAt || null,
          avatarImage: editAvatarImage.trim() || null,
        }),
      });
      const data = (await res.json()) as {
        workers?: PublicWorkerProfile[];
        activity?: WorkerActivityEntry[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Update failed');
      if (data.workers) setWorkers(data.workers);
      if (data.activity) setActivity(data.activity);
      setEditingWorker(null);
      setEditPassword('');
      onNotify(
        lang === 'bn'
          ? 'ওয়ার্কারের পারমিশন ও পাসওয়ার্ড আপডেট হয়েছে।'
          : 'Worker permissions updated.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const activeWorkersCount = workers.filter((w) => w.enabled).length;
  const onlineSessionsCount = workers.reduce((s, w) => s + (w.activeSessionCount || 0), 0);

  return (
    <div className="space-y-6">
      {/* Master Header */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5 text-amber-500" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {lang === 'bn'
                ? 'Master কন্ট্রোল — ওয়ার্কার ম্যানেজমেন্ট ও অ্যাক্সেস'
                : 'Master Control — Worker Access & Permissions'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {lang === 'bn'
                ? 'আপনার মাদার সফটওয়্যার থেকে ওয়ার্কারদের ইউজারনেম-পাসকোড দিন, নির্দিষ্ট ট্যাব অনুমতি সেট করুন এবং ১-ক্লিকে সাসপেন্ড বা কিক করুন।'
                : 'Grant scoped access to workers, set daily mail quotas, monitor live sessions, and revoke any worker immediately.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
          <div className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            {lang === 'bn' ? 'মোট ওয়ার্কার:' : 'Workers:'} <strong>{workers.length}</strong> (
            <span className="text-emerald-600 dark:text-emerald-400">{activeWorkersCount} active</span>)
          </div>
          <div className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            {lang === 'bn' ? 'অনলাইন সেশন:' : 'Online:'} <strong>{onlineSessionsCount}</strong>
          </div>
          <button
            type="button"
            onClick={() => void loadWorkers()}
            className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
            title={lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* Worker Profile Setup Guide (3 Easy Steps) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-amber-600 dark:text-amber-400">
          <BookOpen className="w-4 h-4" />
          <span>
            {lang === 'bn'
              ? 'ওয়ার্কার লগইন প্রোফাইল সেটআপ গাইড (৩ ধাপে)'
              : 'How to Set Up a Worker Login Profile (3 Simple Steps)'}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? '১. ওয়ার্কার প্রোফাইল তৈরি করুন' : '1. Create Worker Profile'}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {lang === 'bn'
                ? 'নিচের ফর্মে ওয়ার্কারের নাম, ইউজারনেম (যেমন: rahim1), পাসকোড, প্রোফাইল ছবি ও অনুমোদিত ট্যাব সিলেক্ট করে Create চাপুন।'
                : 'Fill name, username (e.g. rahim1), passcode, optional photo, and select allowed tabs below.'}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? '২. লগইন তথ্য ওয়ার্কারকে দিন' : '2. Share Login Details'}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {lang === 'bn'
                ? 'অ্যাকাউন্ট তৈরি হলেই "লগইন ডিটেইলস কপি করুন" বাটনে ক্লিক করে পোর্টাল লিংক, ইউজারনেম ও পাসকোড ওয়ার্কারকে পাঠান।'
                : 'Use "Copy Login Details" to send the portal link, username, and passcode to your worker.'}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? '৩. Worker Login ট্যাবে প্রবেশ' : '3. Worker Selects Worker Tab'}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {lang === 'bn'
                ? 'ওয়ার্কার লিংক খুলে লগইন স্ক্রিনে "Worker Login (কর্মী)" অপশন বেছে ইউজারনেম ও পাসকোড দিলে তার প্রোফাইল খুলবে।'
                : 'Worker opens the link, chooses "Worker Login", and enters their username + passcode.'}
            </p>
          </div>
        </div>
      </section>

      {createdWorkerCard && (
        <section className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="space-y-1 min-w-0">
            <div className="font-bold text-emerald-700 dark:text-emerald-300">
              {lang === 'bn'
                ? `ওয়ার্কার "${createdWorkerCard.name}" তৈরি হয়েছে! নিচের তথ্য ওয়ার্কারকে দিন:`
                : `Worker "${createdWorkerCard.name}" is ready! Share these credentials:`}
            </div>
            <div className="font-mono text-[11px] text-slate-700 dark:text-slate-200 break-all">
              Link: {window.location.origin} · Mode: Worker Login · Username: {createdWorkerCard.username} · Passcode: {createdWorkerCard.password}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                copyWorkerText(
                  `MHITSOLUTION Worker Login\nLink: ${window.location.origin}\nTab: Worker Login (কর্মী)\nUsername: ${createdWorkerCard.username}\nPasscode: ${createdWorkerCard.password}\nAllowed: ${createdWorkerCard.allowedTabs.join(', ')}`,
                  'Worker Login Card'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold bg-emerald-600 text-white hover:bg-emerald-500"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'লগইন ডিটেইলস কপি' : 'Copy Login Details'}</span>
            </button>
            <button
              type="button"
              onClick={() => setCreatedWorkerCard(null)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </section>
      )}

      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Create Worker Form */}
        <form
          onSubmit={(e) => void handleCreateWorker(e)}
          className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <UserPlus className="w-4 h-4 text-amber-500" />
            <span>{lang === 'bn' ? 'নতুন ওয়ার্কার তৈরি করুন' : 'Add New Worker Account'}</span>
          </div>

          <div className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <div className="w-11 h-11 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-900 flex items-center justify-center shrink-0">
              {isSafeDisplayImageSrc(avatarImage) ? (
                <img
                  src={avatarImage}
                  alt="Worker Avatar Preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <ImageIcon className="w-4 h-4 text-slate-400" />
              )}
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                {lang === 'bn' ? 'ওয়ার্কারের প্রোফাইল ছবি (ঐচ্ছিক)' : 'Worker Profile Photo (Optional)'}
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 cursor-pointer hover:opacity-90">
                  <Upload className="w-3 h-3" />
                  <span>{lang === 'bn' ? 'ছবি দিন' : 'Upload Photo'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      void compressImageFileToDataUrl(f, {
                        maxWidth: 320,
                        maxHeight: 320,
                        quality: 0.85,
                      })
                        .then((url) => setAvatarImage(url))
                        .catch((err) =>
                          onNotify(err instanceof Error ? err.message : 'Image error', 'error')
                        );
                    }}
                  />
                </label>
                {avatarImage && (
                  <button
                    type="button"
                    onClick={() => setAvatarImage('')}
                    className="text-[11px] text-red-500 hover:underline"
                  >
                    {lang === 'bn' ? 'মুছুন' : 'Remove'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'ওয়ার্কারের নাম *' : 'Worker Name *'}
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={lang === 'bn' ? 'যেমন: সোহেল / Staff 1' : 'e.g. Sohel / Staff 1'}
                className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'ইউজারনেম (লগইন আইডি) *' : 'Username *'}
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="worker1"
                className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'লগইন পাসকোড *' : 'Worker Passcode *'}
              </label>
              <input
                type="text"
                required
                minLength={4}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={lang === 'bn' ? 'কমপক্ষে ৪ অক্ষর' : 'Min 4 chars'}
                className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'দৈনিক মেইল সেন্ড লিমিট' : 'Daily Send Limit'}
              </label>
              <input
                type="number"
                min={0}
                max={50000}
                value={permissions.dailySendLimit}
                onChange={(e) =>
                  setPermissions((p) => ({
                    ...p,
                    dailySendLimit: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-3 py-2 rounded-lg text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              {lang === 'bn' ? 'কোন কোন ট্যাব ব্যবহার করতে পারবে:' : 'Allowed Modules / Tabs:'}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {ALL_WORKER_TABS.map((tab) => {
                const checked = permissions.allowedTabs.includes(tab.id);
                return (
                  <label
                    key={tab.id}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'border-amber-500/40 bg-amber-500/10 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleTabInPerms(setPermissions, tab.id)}
                      className="rounded border-slate-400"
                    />
                    <span className="truncate">{lang === 'bn' ? tab.bn : tab.en}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={permissions.canSendBulkMail}
                onChange={(e) =>
                  setPermissions((p) => ({ ...p, canSendBulkMail: e.target.checked }))
                }
              />
              <span>
                {lang === 'bn' ? 'SMTP ডাটা সেন্ডার দিয়ে মেইল পাঠাতে পারবে' : 'Allow SMTP Bulk Mail Sending'}
              </span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={permissions.canExportData}
                onChange={(e) =>
                  setPermissions((p) => ({ ...p, canExportData: e.target.checked }))
                }
              />
              <span>
                {lang === 'bn' ? 'CSV/JSON ডাটা এক্সপোর্ট করতে পারবে' : 'Allow CSV/JSON Data Export'}
              </span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={permissions.canDeleteRecords}
                onChange={(e) =>
                  setPermissions((p) => ({ ...p, canDeleteRecords: e.target.checked }))
                }
              />
              <span>
                {lang === 'bn' ? 'অ্যাকাউন্ট বা হিসাব ডিলিট করতে পারবে' : 'Allow Deleting Records'}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'মেয়াদ শেষ তারিখ (ঐচ্ছিক)' : 'Access Expiry (Optional)'}
              </label>
              <input
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'নোট' : 'Note'}
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={lang === 'bn' ? 'যেমন: রাতের শিফট' : 'e.g. Night shift'}
                className="w-full px-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'bn' ? 'ওয়ার্কার অ্যাকাউন্ট তৈরি করুন' : 'Create Worker'}</span>
          </button>
        </form>

        {/* Right: Workers List + Activity Monitor */}
        <div className="xl:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'সকল ওয়ার্কার তালিকা ও রিমোট কন্ট্রোল' : 'Active Workers & Remote Control'}
              </h2>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <div className="p-6 text-center text-xs text-slate-500">Loading workers...</div>
              ) : workers.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'bn'
                    ? 'এখনো কোনো ওয়ার্কার যোগ করা হয়নি। বাম পাশের ফর্ম দিয়ে ওয়ার্কার তৈরি করুন।'
                    : 'No workers created yet. Use the form on the left to add your first worker.'}
                </div>
              ) : (
                workers.map((w) => (
                  <div key={w.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                        {isSafeDisplayImageSrc(w.avatarImage) ? (
                          <img
                            src={w.avatarImage}
                            alt={w.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
                            {w.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {w.name}
                          </span>
                          <span className="text-xs font-mono text-amber-600 dark:text-amber-400">
                            @{w.username}
                          </span>
                          {w.enabled ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{lang === 'bn' ? 'Active' : 'Active'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-500">
                              <ShieldAlert className="w-3 h-3" />
                              <span>{lang === 'bn' ? 'Suspended' : 'Suspended'}</span>
                            </span>
                          )}
                          {w.activeSessionCount > 0 && (
                            <span className="text-[11px] font-mono text-sky-600 dark:text-sky-400">
                              · {w.activeSessionCount} online
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {lang === 'bn' ? 'অনুমোদিত ট্যাব:' : 'Tabs:'}{' '}
                          <span className="font-mono text-slate-700 dark:text-slate-300">
                            {w.permissions.allowedTabs.join(', ')}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Sent: {w.emailsSentToday}/{w.permissions.dailySendLimit} today ({w.emailsSentTotal} total)
                          {' · '}Export: {w.permissions.canExportData ? 'Yes' : 'No'}
                          {' · '}Delete: {w.permissions.canDeleteRecords ? 'Yes' : 'No'}
                          {w.expiresAt ? ` · Exp: ${w.expiresAt}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          copyWorkerText(
                            `MHITSOLUTION Worker Login\nLink: ${window.location.origin}\nTab: Worker Login (কর্মী)\nUsername: ${w.username}\n(Use passcode set by Master Admin)`,
                            `@${w.username} Login Info`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-amber-500"
                        title={lang === 'bn' ? 'লগইন লিংক ও ইউজারনেম কপি' : 'Copy Login Info'}
                      >
                        <Copy className="w-3 h-3" />
                        <span>{lang === 'bn' ? 'কপি' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleEnabled(w)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap ${
                          w.enabled
                            ? 'bg-red-500/15 text-red-600 dark:text-red-300 hover:bg-red-500/25'
                            : 'bg-emerald-600 text-white hover:bg-emerald-500'
                        }`}
                      >
                        {w.enabled ? <Ban className="w-3 h-3" /> : <UserCheck className="w-3 h-3" />}
                        <span>
                          {w.enabled
                            ? lang === 'bn'
                              ? 'সাসপেন্ড'
                              : 'Suspend'
                            : lang === 'bn'
                            ? 'চালু করুন'
                            : 'Activate'}
                        </span>
                      </button>
                      {w.activeSessionCount > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleKickWorker(w)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 whitespace-nowrap"
                          title={lang === 'bn' ? 'লগইন সেশন বন্ধ করুন' : 'Force Logout'}
                        >
                          <LogOut className="w-3 h-3" />
                          <span>{lang === 'bn' ? 'কিক' : 'Kick'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWorker(w);
                          setEditPerms(w.permissions);
                          setEditExpiresAt(w.expiresAt || '');
                          setEditPassword('');
                          setEditAvatarImage(w.avatarImage || '');
                        }}
                        className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-amber-500"
                        title={lang === 'bn' ? 'পারমিশন এডিট' : 'Edit Permissions'}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteWorker(w)}
                        className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-500"
                        title={lang === 'bn' ? 'ডিলিট' : 'Delete Worker'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Worker Audit Log */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <Activity className="w-4 h-4 text-amber-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'ওয়ার্কার কাজের লাইভ লগ (Audit Feed)' : 'Worker Activity Audit Feed'}
              </h2>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {activity.length === 0 ? (
                <div className="p-6 text-center text-slate-500">
                  {lang === 'bn'
                    ? 'কোনো ওয়ার্কার এখনো লগইন বা কাজ করেনি।'
                    : 'No worker activity recorded yet.'}
                </div>
              ) : (
                activity.map((item) => (
                  <div key={item.id} className="px-4 py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.workerName}
                      </span>{' '}
                      <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400">
                        (@{item.username})
                      </span>{' '}
                      <span className="text-slate-700 dark:text-slate-300">— {item.action}</span>
                      <div className="text-[11px] text-slate-500">{item.detail}</div>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {new Date(item.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Edit Worker Permissions Modal */}
      {editingWorker && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'bn'
                    ? `এডিট: ${editingWorker.name} (@${editingWorker.username})`
                    : `Edit Worker: ${editingWorker.name}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingWorker(null)}
                className="p-1 text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveEditModal(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {lang === 'bn' ? 'নতুন পাসকোড (না চাইলে ফাঁকা রাখুন)' : 'New Passcode (optional)'}
                  </label>
                  <input
                    type="text"
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    placeholder="Min 4 chars..."
                    className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {lang === 'bn' ? 'দৈনিক মেইল লিমিট' : 'Daily Send Limit'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50000}
                    value={editPerms.dailySendLimit}
                    onChange={(e) =>
                      setEditPerms((p) => ({
                        ...p,
                        dailySendLimit: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {lang === 'bn' ? 'মেয়াদ শেষ তারিখ' : 'Expiry Date'}
                </label>
                <input
                  type="date"
                  value={editExpiresAt}
                  onChange={(e) => setEditExpiresAt(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center gap-3 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <div className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-900 flex items-center justify-center shrink-0">
                  {isSafeDisplayImageSrc(editAvatarImage) ? (
                    <img
                      src={editAvatarImage}
                      alt="Worker Avatar"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-4 h-4 text-slate-400" />
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>{lang === 'bn' ? 'ছবি আপডেট' : 'Change Photo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        void compressImageFileToDataUrl(f, {
                          maxWidth: 320,
                          maxHeight: 320,
                          quality: 0.85,
                        })
                          .then((url) => setEditAvatarImage(url))
                          .catch((err) =>
                            onNotify(err instanceof Error ? err.message : 'Image error', 'error')
                          );
                      }}
                    />
                  </label>
                  {editAvatarImage && (
                    <button
                      type="button"
                      onClick={() => setEditAvatarImage('')}
                      className="text-[11px] text-red-500 hover:underline"
                    >
                      {lang === 'bn' ? 'ছবি মুছুন' : 'Remove'}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {ALL_WORKER_TABS.map((tab) => {
                  const checked = editPerms.allowedTabs.includes(tab.id);
                  return (
                    <label
                      key={tab.id}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                        checked
                          ? 'border-amber-500/40 bg-amber-500/10 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-800 text-slate-500'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTabInPerms(setEditPerms, tab.id)}
                      />
                      <span className="truncate">{lang === 'bn' ? tab.bn : tab.en}</span>
                    </label>
                  );
                })}
              </div>

              <div className="space-y-1.5 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editPerms.canSendBulkMail}
                    onChange={(e) =>
                      setEditPerms((p) => ({ ...p, canSendBulkMail: e.target.checked }))
                    }
                  />
                  <span>{lang === 'bn' ? 'SMTP ডাটা সেন্ডার ব্যবহার' : 'Allow Bulk Mail Sending'}</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editPerms.canExportData}
                    onChange={(e) =>
                      setEditPerms((p) => ({ ...p, canExportData: e.target.checked }))
                    }
                  />
                  <span>{lang === 'bn' ? 'CSV/JSON এক্সপোর্ট' : 'Allow Data Export'}</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editPerms.canDeleteRecords}
                    onChange={(e) =>
                      setEditPerms((p) => ({ ...p, canDeleteRecords: e.target.checked }))
                    }
                  />
                  <span>{lang === 'bn' ? 'ডাটা ডিলিট করার অনুমতি' : 'Allow Deleting Records'}</span>
                </label>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingWorker(null)}
                  className="px-3 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {lang === 'bn' ? 'আপডেট সেভ' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
