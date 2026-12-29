import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, Users, X } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { AuthRole, AuthStatusResponse, Lang, WorkerPermissions } from '../types';
import { authFetch } from '../utils/authFetch';
import { getBgOpacityClass, isSafeDisplayImageSrc } from '../utils/branding';

export interface AuthenticatedSessionData {
  token: string;
  role: AuthRole;
  displayName: string;
  username: string;
  avatarImage?: string;
  permissions?: WorkerPermissions;
}

interface AuthGateProps {
  lang: Lang;
  onToggleLang: (lang: Lang) => void;
  status: AuthStatusResponse;
  onAuthenticated: (session: AuthenticatedSessionData) => void;
}

export function AuthGate({ lang, onToggleLang, status, onAuthenticated }: AuthGateProps) {
  const isSetup = !status.configured;
  const [loginMode, setLoginMode] = useState<'master' | 'worker'>('master');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showResetHelp, setShowResetHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 4) {
      setError(
        lang === 'bn'
          ? 'পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের হতে হবে।'
          : 'Password must be at least 4 characters.'
      );
      return;
    }

    if (!isSetup && loginMode === 'worker' && !username.trim()) {
      setError(
        lang === 'bn'
          ? 'ওয়ার্কার ইউজারনেম লিখুন।'
          : 'Worker username is required.'
      );
      return;
    }

    if (isSetup && password !== confirmPassword) {
      setError(
        lang === 'bn'
          ? 'দুই বার দেওয়া পাসওয়ার্ড মিলছে না।'
          : 'Passwords do not match.'
      );
      return;
    }

    setBusy(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup' : '/api/auth/login';
      const payload = isSetup
        ? { password }
        : loginMode === 'worker'
        ? { mode: 'worker', username: username.trim().toLowerCase(), password }
        : { mode: 'master', password };

      const res = await authFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const raw = await res.text();
      let data: {
        token?: string;
        role?: AuthRole;
        displayName?: string;
        username?: string;
        avatarImage?: string;
        permissions?: WorkerPermissions;
        error?: string;
      } = {};
      if (raw) {
        try {
          data = JSON.parse(raw);
        } catch {
          data = {};
        }
      }
      if (!res.ok || !data.token) {
        throw new Error(data.error || `Authentication failed (HTTP ${res.status})`);
      }
      setPassword('');
      setConfirmPassword('');
      onAuthenticated({
        token: data.token,
        role: data.role === 'worker' ? 'worker' : 'master',
        displayName:
          data.displayName || (data.role === 'worker' ? username.trim() : 'Abdulla Al Noman (Master)'),
        username: data.username || (data.role === 'worker' ? username.trim() : 'master'),
        avatarImage: data.avatarImage,
        permissions: data.permissions,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const gateBgSrc = isSafeDisplayImageSrc(status.branding?.backgroundImage)
    ? status.branding?.backgroundImage
    : null;
  const gateAvatarSrc = isSafeDisplayImageSrc(status.branding?.avatarImage)
    ? status.branding?.avatarImage
    : null;

  return (
    <div className="relative min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 overflow-hidden">
      {gateBgSrc && (
        <img
          src={gateBgSrc}
          alt="Portal Wallpaper"
          referrerPolicy="no-referrer"
          className={`fixed inset-0 w-full h-full object-cover pointer-events-none select-none z-0 ${getBgOpacityClass(
            status.branding?.bgOpacity
          )}`}
        />
      )}
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/95 backdrop-blur-sm p-7 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            {gateAvatarSrc ? (
              <img
                src={gateAvatarSrc}
                alt="Brand Logo"
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-xl object-cover border border-amber-500/30 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                {isSetup ? (
                  <ShieldCheck className="w-5 h-5 text-amber-400" />
                ) : loginMode === 'worker' ? (
                  <Users className="w-5 h-5 text-amber-400" />
                ) : (
                  <Lock className="w-5 h-5 text-amber-400" />
                )}
              </div>
            )}
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-100">
                MHITSOLUTION
              </h1>
              <p className="text-xs font-medium text-amber-400">
                {status.branding?.brandTitle || 'abdulla al noman'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-800">
            <button
              type="button"
              onClick={() => onToggleLang('bn')}
              className={`px-2 py-1 rounded text-[11px] font-medium ${
                lang === 'bn' ? 'bg-slate-950 text-slate-100' : 'text-slate-400'
              }`}
            >
              বাংলা
            </button>
            <button
              type="button"
              onClick={() => onToggleLang('en')}
              className={`px-2 py-1 rounded text-[11px] font-medium ${
                lang === 'en' ? 'bg-slate-950 text-slate-100' : 'text-slate-400'
              }`}
            >
              EN
            </button>
          </div>
        </div>

        {/* Master vs Worker Mode Switcher */}
        {!isSetup && (
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => {
                setLoginMode('master');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                loginMode === 'master'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'bn' ? 'Developer (ডেভেলপার)' : 'Developer'}
            </button>
            <button
              type="button"
              onClick={() => {
                setLoginMode('worker');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                loginMode === 'worker'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'bn' ? 'User Login (ইউজার)' : 'User Login'}
            </button>
          </div>
        )}

        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-100">
            {isSetup
              ? lang === 'bn'
                ? 'মাস্টার সফটওয়্যার পাসওয়ার্ড সেট করুন'
                : 'Set Master Software Password'
              : loginMode === 'worker'
              ? lang === 'bn'
                ? 'ওয়ার্কার অ্যাকাউন্ট দিয়ে লগইন করুন'
                : 'Worker Scoped Login'
              : lang === 'bn'
              ? 'Master Admin পাসওয়ার্ড দিয়ে লগইন করুন'
              : 'Enter Master Login Password'}
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            {isSetup
              ? lang === 'bn'
                ? 'এটি আপনার মাদার সফটওয়্যার। প্রথমবার Master পাসওয়ার্ড সেট করলে ভেতর থেকে ওয়ার্কারদের আলাদা আইডি ও সীমিত অনুমতি তৈরি করতে পারবেন।'
                : 'First-run Master setup: set your Master Admin password. Inside, you can create and control Worker accounts.'
              : loginMode === 'worker'
              ? lang === 'bn'
                ? 'Master Admin-এর দেওয়া ইউজারনেম ও পাসকোড দিন—শুধুমাত্র অনুমোদিত অংশ ব্যবহার করতে পারবেন।'
                : 'Enter the Worker username and passcode assigned by Master Admin.'
              : lang === 'bn'
              ? 'পূর্ণ কন্ট্রোল (ওয়ার্কার ম্যানেজমেন্ট, বিজনেস হিসাব, SMTP ডাটা সেন্ডার ও অ্যাকাউন্ট হাব) খুলতে Master পাসওয়ার্ড দিন।'
              : 'Unlock full Master Control, Worker Management, Business Hisab, and SMTP Data Sender.'}
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {!isSetup && loginMode === 'worker' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">
                {lang === 'bn' ? 'ওয়ার্কার ইউজারনেম' : 'Worker Username'}
              </label>
              <input
                type="text"
                autoFocus
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="worker1"
                className="w-full px-3.5 py-2.5 rounded-lg text-sm font-mono bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">
              {isSetup
                ? lang === 'bn'
                  ? 'নতুন Master পাসওয়ার্ড'
                  : 'New Master Password'
                : loginMode === 'worker'
                ? lang === 'bn'
                  ? 'ওয়ার্কার পাসকোড'
                  : 'Worker Passcode'
                : lang === 'bn'
                ? 'Master পাসওয়ার্ড'
                : 'Master Password'}
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                autoFocus={isSetup || loginMode === 'master'}
                required
                minLength={4}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={lang === 'bn' ? 'কমপক্ষে ৪ অক্ষর লিখুন...' : 'Enter password (min 4 chars)...'}
                className="w-full pl-3.5 pr-10 py-2.5 rounded-lg text-sm bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label="Toggle password visibility"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {isSetup && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">
                {lang === 'bn' ? 'পাসওয়ার্ড আবার লিখুন' : 'Confirm Password'}
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={4}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={lang === 'bn' ? 'পুনরায় পাসওয়ার্ড দিন...' : 'Re-enter password...'}
                className="w-full px-3.5 py-2.5 rounded-lg text-sm bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
          >
            <KeyRound className="w-4 h-4" />
            <span>
              {busy
                ? lang === 'bn'
                  ? 'যাচাই হচ্ছে...'
                  : 'Verifying...'
                : isSetup
                ? lang === 'bn'
                  ? 'Master পাসওয়ার্ড সেভ করে খুলুন'
                  : 'Save Master Password & Unlock'
                : loginMode === 'worker'
                ? lang === 'bn'
                  ? 'ওয়ার্কার হিসেবে লগইন করুন'
                  : 'Unlock as Worker'
                : lang === 'bn'
                ? 'Master ড্যাশবোর্ড খুলুন'
                : 'Unlock Master Dashboard'}
            </span>
          </button>
        </form>

        {!isSetup && loginMode === 'master' && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setShowResetHelp((v) => !v)}
              className="w-full text-center text-xs font-medium text-amber-400 hover:text-amber-300 transition-colors"
            >
              {lang === 'bn'
                ? 'পাসওয়ার্ড ভুলে গেছেন / রিসেট করবেন কীভাবে?'
                : 'Forgot or need to reset Master password?'}
            </button>
            {showResetHelp && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 leading-relaxed space-y-1.5">
                {status.source === 'env' ? (
                  <>
                    <div className="font-semibold text-amber-300">
                      {lang === 'bn'
                        ? 'সার্ভারে APP_LOGIN_PASSWORD সেক্রেট চালু আছে'
                        : 'APP_LOGIN_PASSWORD environment secret is active'}
                    </div>
                    <p>
                      {lang === 'bn'
                        ? 'অ্যাপের ভেতরের সংরক্ষিত পাসওয়ার্ড রিসেট করা হয়েছে। এখন AI Studio-এর Settings → Secrets-এ গিয়ে APP_LOGIN_PASSWORD পরিবর্তন করে নতুন পাসওয়ার্ড দিন (অথবা মুছে দিলে এখানেই নতুন পাসওয়ার্ড সেট করার স্ক্রিন আসবে)।'
                        : 'The stored in-app password has been cleared. Open AI Studio Settings → Secrets, update APP_LOGIN_PASSWORD to your new password, or delete it to unlock the first-run setup screen.'}
                    </p>
                  </>
                ) : (
                  <p>
                    {lang === 'bn'
                      ? 'লগইন করার পর উপরের Password বাটন থেকে যেকোনো সময় Master Admin পাসওয়ার্ড পরিবর্তন করা যায়।'
                      : 'Once logged in, use the top Password button anytime to rotate the Master Admin password.'}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-500 text-center">
          {status.source === 'env'
            ? lang === 'bn'
              ? 'সার্ভার এনভায়রনমেন্ট পাসওয়ার্ড ও Master RBAC দ্বারা সুরক্ষিত'
              : 'Protected by server environment passcode & Master RBAC'
            : lang === 'bn'
            ? 'সার্ভার সাইড scrypt এনক্রিপশন ও Master-Worker RBAC সুরক্ষিত'
            : 'Protected with scrypt hashing & Master-Worker RBAC'}
        </div>
      </div>
    </div>
  );
}

interface ChangePasswordModalProps {
  lang: Lang;
  source: AuthStatusResponse['source'];
  onClose: () => void;
  onUpdated?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function ChangePasswordModal({
  lang,
  source,
  onClose,
  onUpdated,
  onNotify,
}: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 4) {
      setError(lang === 'bn' ? 'নতুন পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের হতে হবে।' : 'Minimum 4 characters required.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(lang === 'bn' ? 'নতুন পাসওয়ার্ড দুটি মিলছে না।' : 'New passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await authFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to update password');
      onNotify(
        lang === 'bn'
          ? 'Master পাসওয়ার্ড সফলভাবে আপডেট ও সেভ হয়েছে।'
          : 'Master login password updated & saved successfully.'
      );
      onUpdated?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password update failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'Master লগইন পাসওয়ার্ড আপডেট' : 'Update Master Login Password'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {source === 'env' && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
            {lang === 'bn'
              ? 'বর্তমানে APP_LOGIN_PASSWORD এনভায়রনমেন্ট সেক্রেট চালু আছে। নিচে বর্তমান পাসওয়ার্ড দিয়ে নতুন পাসওয়ার্ড সেভ করলে সেটি স্থায়ীভাবে আপডেট হবে।'
              : 'Currently using APP_LOGIN_PASSWORD env secret. Saving a new password below activates a persistent stored password override.'}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'bn' ? 'বর্তমান পাসওয়ার্ড (APP_LOGIN_PASSWORD)' : 'Current Password'}
            </label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'bn' ? 'নতুন পাসওয়ার্ড' : 'New Password'}
            </label>
            <input
              type="password"
              required
              minLength={4}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'bn' ? 'নতুন পাসওয়ার্ড আবার লিখুন' : 'Confirm New Password'}
            </label>
            <input
              type="password"
              required
              minLength={4}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
            >
              {lang === 'bn' ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {busy
                ? lang === 'bn'
                  ? 'সেভ হচ্ছে...'
                  : 'Saving...'
                : lang === 'bn'
                ? 'পাসওয়ার্ড আপডেট'
                : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
