import {
  Briefcase,
  Cpu,
  Download,
  FileText,
  FolderCog,
  FolderKanban,
  KeyRound,
  Lock,
  MailCheck,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccountSecurityPanel } from './components/AccountSecurityPanel';
import { AdminShareTrackerPanel } from './components/AdminShareTrackerPanel';
import { AdminThemeModal } from './components/AdminThemeModal';
import { AuthGate, AuthenticatedSessionData, ChangePasswordModal } from './components/AuthGate';
import { BusinessHisabPanel } from './components/BusinessHisabPanel';
import { DesktopSystemPanel } from './components/DesktopSystemPanel';
import { FileOptimizerPanel } from './components/FileOptimizerPanel';
import { InvoiceTemplateModal } from './components/InvoiceTemplateModal';
import { LanEncryptedMeshPanel } from './components/LanEncryptedMeshPanel';
import { OverviewCommandPanel } from './components/OverviewCommandPanel';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { ReportSecurityPanel } from './components/ReportSecurityPanel';
import { SharedExcelSheetPage } from './components/SharedExcelSheetPage';
import { SmtpManagerPanel } from './components/SmtpManagerPanel';
import { SmtpSenderPanel } from './components/SmtpSenderPanel';
import { WorkerControlPanel } from './components/WorkerControlPanel';
import { COPY } from './i18n';
import {
  AdminBrandingConfig,
  AuthRole,
  AuthStatusResponse,
  Lang,
  NavSection,
  OverviewResponse,
  SessionAccountSecrets,
  WorkerPermissions,
} from './types';
import {
  authFetch,
  getClientAuthToken,
  getRemoteServerBaseUrl,
  setClientAuthToken,
  setOnUnauthorized,
  setRemoteServerBaseUrl,
} from './utils/authFetch';
import {
  applyElisThemeAttribute,
  getBgOpacityClass,
  isSafeDisplayImageSrc,
} from './utils/branding';

function getInitialNavTab(): NavSection {
  if (typeof window === 'undefined') return 'overview';
  const valid: NavSection[] = [
    'overview',
    'desktop',
    'files',
    'smtp',
    'accounts',
    'shares',
    'sender',
    'business',
    'workers',
    'mesh',
    'reports',
  ];
  const t = new URLSearchParams(window.location.search).get('tab');
  if (valid.includes(t as NavSection)) return t as NavSection;
  try {
    const saved = window.sessionStorage.getItem('elis_active_tab');
    if (saved && valid.includes(saved as NavSection)) return saved as NavSection;
  } catch {
    // ignore
  }
  return 'overview';
}

function getSharedSheetId(): string | null {
  if (typeof window === 'undefined') return null;
  const s = new URLSearchParams(window.location.search).get('sheet')?.trim();
  return s || null;
}

export default function App() {
  const [sharedSheetId] = useState<string | null>(getSharedSheetId);
  const [lang, setLang] = useState<Lang>('en');
  const [dark, setDark] = useState(true);
  const [activeTab, setActiveTab] = useState<NavSection>(getInitialNavTab);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'error' } | null>(null);

  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [sessionRole, setSessionRole] = useState<AuthRole>('master');
  const [sessionDisplayName, setSessionDisplayName] = useState<string>('Abdulla Al Noman (Master)');
  const [sessionAvatarImage, setSessionAvatarImage] = useState<string | undefined>(undefined);
  const [sessionPermissions, setSessionPermissions] = useState<WorkerPermissions | undefined>(
    undefined
  );
  const [authChecking, setAuthChecking] = useState(true);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [branding, setBranding] = useState<AdminBrandingConfig>({
    themeId: 'amber',
    brandTitle: 'MHITSOLUTION · abdulla al noman',
    avatarImage: '/src/assets/images/regenerated_image_1797007513829.png',
    bgOpacity: 18,
    applyToSharedSheets: true,
    defaultDark: true,
    updatedAt: '',
  });
  const darkSyncedRef = useRef(false);

  // Kept strictly in React RAM (never persisted to localStorage or disk) across tab navigation
  const [sessionSecrets, setSessionSecrets] = useState<SessionAccountSecrets>({
    passwords: {},
    appPasswords: {},
    totpSecrets: {},
  });

  const t = COPY[lang];

  const notify = useCallback((msg: string, tone: 'info' | 'error' = 'info') => {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 5500);
  }, []);

  const [serverConnectUrl, setServerConnectUrl] = useState('');
  const [serverConnectError, setServerConnectError] = useState<string | null>(null);

  const checkAuthStatus = useCallback(async () => {
    setAuthChecking(true);
    setServerConnectError(null);
    try {
      const res = await authFetch('/api/auth/status');
      const data = (await res.json()) as AuthStatusResponse;
      if (res.ok) {
        setAuthStatus(data);
        const existingToken = getClientAuthToken();
        if (data.authenticated && existingToken) {
          const restoredRole: AuthRole = data.role === 'worker' ? 'worker' : 'master';
          setAuthToken(existingToken);
          setSessionRole(restoredRole);
          if (data.displayName) setSessionDisplayName(data.displayName);
          setSessionAvatarImage(data.avatarImage);
          setSessionPermissions(data.permissions);
          if (restoredRole === 'worker' && data.permissions?.allowedTabs?.length) {
            const allowed = data.permissions.allowedTabs;
            setActiveTab((cur) => (allowed.includes(cur as never) ? cur : allowed[0]));
          }
        } else if (!data.authenticated && existingToken) {
          setClientAuthToken(null);
          setAuthToken(null);
        }
        if (data.branding) {
          setBranding(data.branding);
          if (!darkSyncedRef.current && typeof data.branding.defaultDark === 'boolean') {
            setDark(data.branding.defaultDark);
            darkSyncedRef.current = true;
          }
        }
      } else {
        setServerConnectError(`Server returned HTTP ${res.status}`);
      }
    } catch (err) {
      setServerConnectError(err instanceof Error ? err.message : 'Unable to reach mIT backend server');
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    if (sharedSheetId) {
      setAuthChecking(false);
      return;
    }
    setOnUnauthorized(() => {
      setAuthToken(null);
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
    });
    void checkAuthStatus();
    return () => setOnUnauthorized(null);
  }, [checkAuthStatus, sharedSheetId]);

  const handleAuthenticated = useCallback((session: AuthenticatedSessionData) => {
    setClientAuthToken(session.token);
    setAuthToken(session.token);
    setSessionRole(session.role);
    setSessionDisplayName(session.displayName);
    setSessionAvatarImage(session.avatarImage);
    setSessionPermissions(session.permissions);
    setAuthStatus((prev) => ({
      configured: true,
      source: prev?.source === 'env' ? 'env' : 'stored',
      authenticated: true,
      role: session.role,
      displayName: session.displayName,
      username: session.username,
      avatarImage: session.avatarImage,
      permissions: session.permissions,
      branding: prev?.branding,
    }));
    if (session.role === 'worker' && session.permissions?.allowedTabs?.length) {
      const allowed = session.permissions.allowedTabs;
      setActiveTab((cur) => (allowed.includes(cur as never) ? cur : allowed[0]));
    }
  }, []);

  const handleLockApp = useCallback(async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error during lock
    }
    setClientAuthToken(null);
    setAuthToken(null);
    setShowPasswordModal(false);
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
  }, []);

  const fetchOverview = useCallback(async () => {
    if (!authToken) return;
    setRefreshing(true);
    try {
      const res = await authFetch('/api/overview');
      const raw = await res.text();
      let data: OverviewResponse & { error?: string };
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error(res.ok ? 'Invalid response from server' : `Server error (${res.status})`);
      }
      if (!res.ok) throw new Error(data.error || 'Failed to load mIT overview');
      setOverview(data);
      if (data.state.branding) {
        setBranding(data.state.branding);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to connect to mIT server', 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [authToken, notify]);

  useEffect(() => {
    if (authToken) {
      void fetchOverview();
    }
  }, [authToken, fetchOverview]);

  const handleDownloadProjectZip = useCallback(async () => {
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
      notify(
        lang === 'bn'
          ? 'mIT_Assistant_Project.zip ডাউনলোড শুরু হয়েছে (PC ও Android APK বিল্ড সহ)।'
          : 'mIT_Assistant_Project.zip download started.'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ZIP download failed', 'error');
    } finally {
      setDownloadingZip(false);
    }
  }, [lang, notify]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    if (!sharedSheetId) {
      applyElisThemeAttribute(branding.themeId);
    }
  }, [branding.themeId, sharedSheetId]);

  useEffect(() => {
    if (sharedSheetId || typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem('elis_active_tab', activeTab);
      const url = new URL(window.location.href);
      if (activeTab === 'overview') {
        url.searchParams.delete('tab');
      } else {
        url.searchParams.set('tab', activeTab);
      }
      window.history.replaceState(null, '', url.toString());
    } catch {
      // ignore
    }
  }, [activeTab, sharedSheetId]);

  const pendingCount =
    overview?.state.approvals.filter((a) => a.status === 'pending').length || 0;

  const allNavItems: Array<{
    id: NavSection;
    label: string;
    icon: typeof Cpu;
    count?: number;
  }> = [
    { id: 'overview', label: t.nav.overview, icon: Cpu },
    { id: 'desktop', label: t.nav.desktop, icon: Monitor },
    { id: 'files', label: t.nav.files, icon: FolderCog },
    { id: 'smtp', label: t.nav.smtp, icon: MailCheck },
    { id: 'accounts', label: t.nav.accounts, icon: KeyRound },
    { id: 'shares', label: t.nav.shares, icon: FolderKanban },
    { id: 'sender', label: t.nav.sender, icon: Send },
    { id: 'business', label: t.nav.business, icon: Briefcase },
    { id: 'workers', label: t.nav.workers, icon: Users },
    { id: 'mesh', label: t.nav.mesh, icon: Smartphone },
    {
      id: 'reports',
      label: t.nav.reports,
      icon: ShieldCheck,
      count: pendingCount > 0 ? pendingCount : undefined,
    },
  ];

  const isMaster = sessionRole === 'master';
  const navItems = isMaster
    ? allNavItems
    : allNavItems.filter(
        (item) =>
          item.id !== 'workers' &&
          item.id !== 'shares' &&
          Boolean(sessionPermissions?.allowedTabs?.includes(item.id as never))
      );

  if (sharedSheetId) {
    return (
      <SharedExcelSheetPage
        sheetId={sharedSheetId}
        lang={lang}
        onToggleLang={setLang}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
      />
    );
  }

  if (!authToken) {
    if (authChecking) {
      return (
        <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center p-4 text-sm">
          {lang === 'bn' ? 'সফটওয়্যার সিকিউরিটি যাচাই হচ্ছে...' : 'Checking security status...'}
        </div>
      );
    }
    if (!authStatus) {
      return (
        <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
            <h1 className="text-base font-bold text-amber-400">
              MHITSOLUTION · Server Connection
            </h1>
            <p className="text-xs text-slate-400">
              {serverConnectError ||
                (lang === 'bn'
                  ? 'সার্ভারের সাথে সংযোগ করা যায়নি। মোবাইল APK ব্যবহার করলে আপনার লাইভ সার্ভার URL লিখুন:'
                  : 'Cannot reach backend server. If running inside an Android APK, enter your live server URL:')}
            </p>
            <input
              type="url"
              value={serverConnectUrl || getRemoteServerBaseUrl()}
              onChange={(e) => setServerConnectUrl(e.target.value)}
              placeholder="https://ais-pre-....run.app"
              className="w-full px-3 py-2 rounded-lg font-mono text-xs bg-slate-950 border border-slate-800 text-white"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  try {
                    if (serverConnectUrl.trim()) {
                      setRemoteServerBaseUrl(serverConnectUrl);
                    }
                    void checkAuthStatus();
                  } catch (err) {
                    setServerConnectError(err instanceof Error ? err.message : 'Invalid URL');
                  }
                }}
                className="flex-1 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
              >
                {lang === 'bn' ? 'কানেক্ট ও রিট্রাই' : 'Connect & Retry'}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <AuthGate
        lang={lang}
        onToggleLang={setLang}
        status={authStatus}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const activeAvatarSrc =
    (!isMaster && isSafeDisplayImageSrc(sessionAvatarImage)
      ? sessionAvatarImage
      : isSafeDisplayImageSrc(branding.avatarImage)
      ? branding.avatarImage
      : '/src/assets/images/regenerated_image_1797007513829.png');

  const safeBgSrc = isSafeDisplayImageSrc(branding.backgroundImage)
    ? branding.backgroundImage
    : null;

  return (
    <div className="relative min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {safeBgSrc && (
        <img
          src={safeBgSrc}
          alt="Dashboard Custom Background"
          referrerPolicy="no-referrer"
          className={`fixed inset-0 w-full h-full object-cover pointer-events-none select-none z-0 ${getBgOpacityClass(
            branding.bgOpacity
          )}`}
        />
      )}

      {/* Sidebar Navigation (256px) */}
      <aside className="relative z-10 hidden md:flex md:w-64 md:flex-col border-r border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm shrink-0">
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap"
          >
            mh.IT.Solution
          </button>
          <a
            href="https://wa.me/16393836108"
            target="_blank"
            rel="noopener noreferrer"
            title="Chat on WhatsApp: +1 (639) 383-6108"
            className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 transition-colors shrink-0"
          >
            <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
              <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/>
            </svg>
          </a>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span className="text-xs font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Operator Profile + Language & Theme Controls */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-3">
            <img
              src={activeAvatarSrc}
              alt="Operator Profile"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {isMaster ? branding.brandTitle || 'MHITSOLUTION · abdulla al noman' : sessionDisplayName}
              </div>
              <div className="text-[11px] font-mono text-amber-600 dark:text-amber-400 truncate">
                {isMaster
                  ? 'Master Admin (Full Control)'
                  : `Worker Mode · ${sessionPermissions?.allowedTabs.length || 0} tab(s)`}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setLang('bn')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  lang === 'bn'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  lang === 'en'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        {/* Top Header Bar */}
        <header className="h-16 px-3 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm flex items-center justify-between gap-2 sm:gap-8 shrink-0">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            <span className="md:hidden text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
              MHITSOLUTION
            </span>
            <span className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 truncate">
              {t.breadcrumbs[activeTab]}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <PWAInstallButton
              lang={lang}
              onInstalledToast={() =>
                notify(
                  lang === 'bn'
                    ? 'MHITSOLUTION আপনার ডিভাইসে অ্যাপ হিসেবে ইনস্টল হয়েছে।'
                    : 'MHITSOLUTION installed as an app on your device.'
                )
              }
            />
            {isMaster && (
              <>
                <button
                  type="button"
                  onClick={() => setShowThemeModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-amber-500/15 hover:text-amber-500 transition-colors whitespace-nowrap shrink-0"
                  title={lang === 'bn' ? 'থিম ও কাস্টম ছবি (Admin Only)' : 'Theme & Photo (Admin Only)'}
                >
                  <Palette className="w-3.5 h-3.5 text-amber-500" />
                  <span className="hidden lg:inline">
                    {lang === 'bn' ? 'থিম ও ছবি' : 'Theme'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadProjectZip}
                  disabled={downloadingZip}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {downloadingZip
                      ? lang === 'bn'
                        ? 'ZIP হচ্ছে...'
                        : 'Building...'
                      : lang === 'bn'
                      ? 'প্রজেক্ট ZIP ডাউনলোড'
                      : 'Download ZIP'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
                  title={lang === 'bn' ? 'Master পাসওয়ার্ড পরিবর্তন' : 'Change Master Password'}
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                  <span className="hidden lg:inline">
                    {lang === 'bn' ? 'পাসওয়ার্ড' : 'Password'}
                  </span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setShowInvoiceModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0"
              title={lang === 'bn' ? 'স্যাম্পল ইনভয়েস জেনারেটর' : 'Sample Invoice Generator'}
            >
              <FileText className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden sm:inline">{lang === 'bn' ? 'ইনভয়েস' : 'Invoice'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLockApp()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-red-500/15 hover:text-red-500 transition-colors whitespace-nowrap shrink-0"
              title={lang === 'bn' ? 'সফটওয়্যার লক করুন' : 'Lock Software'}
            >
              <Lock className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{lang === 'bn' ? 'লক' : 'Lock'}</span>
            </button>
            <button
              type="button"
              onClick={fetchOverview}
              disabled={refreshing}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{t.refresh}</span>
            </button>
          </div>
        </header>

        {/* Mobile Tab Switcher */}
        <div className="md:hidden flex items-center gap-1 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Toast Notification */}
        {toast && (
          <div
            role="status"
            className={`mx-6 mt-4 px-4 py-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-3 ${
              toast.tone === 'error'
                ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
            }`}
          >
            <span>{toast.msg}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="p-0.5 rounded opacity-70 hover:opacity-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 pb-24 md:pb-6 max-w-[1440px] w-full mx-auto">
          {loading || !overview ? (
            <div className="space-y-4">
              <div className="h-44 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse"
                  />
                ))}
              </div>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewCommandPanel
                  lang={lang}
                  overview={overview}
                  onRefresh={fetchOverview}
                  onNavigate={setActiveTab}
                  onSetTheme={setDark}
                  onSetLang={setLang}
                  onNotify={notify}
                />
              )}
              {activeTab === 'desktop' && (
                <DesktopSystemPanel
                  lang={lang}
                  overview={overview}
                  onRefresh={fetchOverview}
                  onNotify={notify}
                />
              )}
              {activeTab === 'files' && (
                <FileOptimizerPanel
                  lang={lang}
                  onRefreshOverview={fetchOverview}
                  onNotify={notify}
                />
              )}
              {activeTab === 'smtp' && (
                <SmtpManagerPanel
                  lang={lang}
                  onRefreshOverview={fetchOverview}
                  onNotify={notify}
                />
              )}
              {activeTab === 'accounts' && (
                <AccountSecurityPanel
                  lang={lang}
                  isMaster={isMaster}
                  sessionSecrets={sessionSecrets}
                  setSessionSecrets={setSessionSecrets}
                  onRefreshOverview={fetchOverview}
                  onNotify={notify}
                />
              )}
              {activeTab === 'shares' && isMaster && (
                <AdminShareTrackerPanel lang={lang} onNotify={notify} />
              )}
              {activeTab === 'sender' && (
                <SmtpSenderPanel
                  lang={lang}
                  sessionSecrets={sessionSecrets}
                  accountProfiles={overview.state.accountProfiles}
                  canSendBulkMail={isMaster || sessionPermissions?.canSendBulkMail !== false}
                  onNotify={notify}
                />
              )}
              {activeTab === 'business' && (
                <BusinessHisabPanel lang={lang} onNotify={notify} />
              )}
              {activeTab === 'workers' && isMaster && (
                <WorkerControlPanel lang={lang} onNotify={notify} />
              )}
              {activeTab === 'mesh' && (
                <LanEncryptedMeshPanel
                  lang={lang}
                  onNotify={notify}
                />
              )}
              {activeTab === 'reports' && (
                <ReportSecurityPanel
                  lang={lang}
                  overview={overview}
                  onRefresh={fetchOverview}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Mobile Bottom Navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md grid grid-cols-4 px-1 py-1.5"
        >
          {(['overview', 'accounts', isMaster ? 'shares' : 'business', 'reports'] as NavSection[])
            .map((id) => navItems.find((n) => n.id === id))
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .slice(0, 4)
            .map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-lg text-[10px] font-medium transition-colors ${
                    active
                      ? 'text-amber-600 dark:text-amber-400 font-semibold'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate max-w-[78px]">{item.label}</span>
                </button>
              );
            })}
        </nav>

        <OfflineIndicator lang={lang} />
      </div>

      {showPasswordModal && authStatus && (
        <ChangePasswordModal
          lang={lang}
          source={authStatus.source}
          onUpdated={() =>
            setAuthStatus((prev) => (prev ? { ...prev, source: 'stored' } : prev))
          }
          onClose={() => setShowPasswordModal(false)}
          onNotify={notify}
        />
      )}

      {showThemeModal && isMaster && (
        <AdminThemeModal
          lang={lang}
          branding={branding}
          dark={dark}
          onToggleDark={setDark}
          onSaved={(updated) => {
            setBranding(updated);
            setAuthStatus((prev) => (prev ? { ...prev, branding: updated } : prev));
          }}
          onClose={() => setShowThemeModal(false)}
          onNotify={notify}
        />
      )}

      {showInvoiceModal && (
        <InvoiceTemplateModal
          lang={lang}
          onClose={() => setShowInvoiceModal(false)}
          onNotify={notify}
        />
      )}
    </div>
  );
}
