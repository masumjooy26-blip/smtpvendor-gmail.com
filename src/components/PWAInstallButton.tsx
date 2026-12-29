import { Check, Copy, Globe, MonitorDown, Package, Smartphone, WifiOff, X } from 'lucide-react';
import React, { useState } from 'react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { Lang } from '../types';
import { getRemoteServerBaseUrl, setRemoteServerBaseUrl } from '../utils/authFetch';

interface Props {
  lang: Lang;
  onInstalledToast?: () => void;
}

const CAPACITOR_COMMANDS = `npm install
npm run build
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npx cap sync
npx cap open android`;

export const PWAInstallButton: React.FC<Props> = ({ lang, onInstalledToast }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showMobileGuide, setShowMobileGuide] = useState(false);
  const [guideTab, setGuideTab] = useState<'pwa' | 'apk'>('pwa');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [serverUrlInput, setServerUrlInput] = useState(() => getRemoteServerBaseUrl());
  const [serverMsg, setServerMsg] = useState<string | null>(null);

  if (isInstalled) {
    return null;
  }

  async function handleInstall() {
    const ok = await install();
    if (ok && onInstalledToast) {
      onInstalledToast();
    }
  }

  function copyText(text: string, id: string) {
    if (!text) return;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(text).catch(() => {});
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.className = 'fixed opacity-0 pointer-events-none';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }

  function handleSaveServerUrl(e: React.FormEvent) {
    e.preventDefault();
    try {
      const saved = setRemoteServerBaseUrl(serverUrlInput);
      setServerUrlInput(saved);
      setServerMsg(
        saved
          ? lang === 'bn'
            ? `সার্ভার URL সেভ হয়েছে: ${saved}`
            : `Saved server URL: ${saved}`
          : lang === 'bn'
          ? 'কাস্টম সার্ভার URL মুছে ফেলা হয়েছে (Same-Origin)।'
          : 'Cleared custom server URL (using same-origin).'
      );
    } catch (err) {
      setServerMsg(err instanceof Error ? err.message : 'Invalid server URL');
    }
  }

  return (
    <>
      {isInstallable ? (
        <div className="inline-flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleInstall}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 hover:bg-sky-500/25 transition-colors whitespace-nowrap shrink-0"
          >
            <MonitorDown className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'অ্যাপ ইনস্টল' : 'Install App'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setGuideTab('apk');
              setShowMobileGuide(true);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            title={lang === 'bn' ? 'Android APK / AAB গাইড' : 'Android APK / AAB Guide'}
          >
            <Package className="w-3.5 h-3.5 text-amber-500" />
            <span className="hidden lg:inline">APK / AAB</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setShowMobileGuide(true)}
          className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg text-xs font-medium bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/25 hover:bg-sky-500/20 transition-colors whitespace-nowrap shrink-0"
          title={lang === 'bn' ? 'মোবাইল অ্যাপ ও Play Store গাইড' : 'Mobile App & Play Store Guide'}
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">
            {lang === 'bn' ? 'মোবাইল / APK' : 'Mobile / APK'}
          </span>
        </button>
      )}

      {showMobileGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-sky-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {lang === 'bn'
                    ? 'মোবাইল অ্যাপ, APK ও Google Play Store গাইড'
                    : 'Mobile App, Android APK & Play Store Guide'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setGuideTab('pwa')}
                className={`flex-1 py-1.5 rounded-md font-medium transition-colors ${
                  guideTab === 'pwa'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {lang === 'bn' ? '১-ট্যাপ মোবাইল অ্যাপ (PWA)' : '1-Tap Mobile App (PWA)'}
              </button>
              <button
                type="button"
                onClick={() => setGuideTab('apk')}
                className={`flex-1 py-1.5 rounded-md font-medium transition-colors ${
                  guideTab === 'apk'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {lang === 'bn' ? 'Android .apk / .aab (Capacitor)' : 'Android .apk / .aab (Capacitor)'}
              </button>
            </div>

            {guideTab === 'pwa' ? (
              <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {isIOS ? (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {lang === 'bn' ? 'iPhone / iPad-এ ইনস্টল:' : 'Install on iPhone / iPad:'}
                    </div>
                    <p>
                      {lang === 'bn'
                        ? '১. Safari টুলবারে Share আইকনে ট্যাপ করুন।\n২. নিচে স্ক্রল করে "Add to Home Screen" বেছে নিন।'
                        : '1. Tap Share in Safari toolbar and pick "Add to Home Screen".'}
                    </p>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {lang === 'bn'
                        ? 'Android Chrome-এ সরাসরি অ্যাপ ইনস্টল:'
                        : 'Direct Android Chrome Install (No PC Needed):'}
                    </div>
                    <p>
                      {lang === 'bn'
                        ? 'ফোনের Chrome ব্রাউজারে এই লিংক খুলে উপরের ⋮ মেনু → "Install app" বা "Add to Home screen" চাপলে সম্পূর্ণ ফুল-স্ক্রিন অ্যাপ হিসেবে ইনস্টল হয়ে যাবে।'
                        : 'Open this URL in Android Chrome, tap ⋮ → "Install app" to run full-screen like a native app.'}
                    </p>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    readOnly
                    value={typeof window !== 'undefined' ? window.location.origin : ''}
                    className="flex-1 px-2.5 py-1.5 rounded-lg font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      copyText(typeof window !== 'undefined' ? window.location.origin : '', 'url')
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 shrink-0"
                  >
                    {copiedId === 'url' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedId === 'url'
                        ? lang === 'bn'
                          ? 'কপি হয়েছে'
                          : 'Copied'
                        : lang === 'bn'
                        ? 'লিংক কপি'
                        : 'Copy URL'}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 space-y-1">
                  <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                    {lang === 'bn'
                      ? 'এই প্রজেক্টটি Capacitor Android-এর জন্য প্রস্তুত!'
                      : 'This Project Is Ready for Capacitor Android (.apk / .aab)!'}
                  </div>
                  <p>
                    {lang === 'bn'
                      ? 'উপরের "প্রজেক্ট ZIP ডাউনলোড" ক্লিক করলে ভেতরেই capacitor.config.ts ও ১-ক্লিক BUILD_ANDROID_APK.bat ফাইল পাবেন। Extract করে BUILD_ANDROID_APK.bat চালালে Android Studio-তে .apk / .aab তৈরি হয়ে যাবে।'
                      : 'Click "Download ZIP" in the header—the exported archive includes capacitor.config.ts and BUILD_ANDROID_APK.bat ready for Android Studio .apk / .aab builds.'}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {lang === 'bn' ? 'PowerShell / Terminal কমান্ড:' : 'PowerShell Commands:'}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(CAPACITOR_COMMANDS, 'cap')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-medium hover:text-amber-500"
                    >
                      {copiedId === 'cap' ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedId === 'cap' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-950 text-amber-300 font-mono text-[11px] overflow-x-auto">
                    {CAPACITOR_COMMANDS}
                  </pre>
                </div>

                {/* Remote Server Endpoint Config for Installed Capacitor APK */}
                <form
                  onSubmit={handleSaveServerUrl}
                  className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                    <Globe className="w-3.5 h-3.5 text-amber-500" />
                    <span>
                      {lang === 'bn'
                        ? 'APK অ্যাপের সার্ভার URL (ঐচ্ছিক)'
                        : 'APK Remote Server URL (Optional)'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={serverUrlInput}
                      onChange={(e) => setServerUrlInput(e.target.value)}
                      placeholder="https://ais-pre-....run.app"
                      className="flex-1 px-2.5 py-1.5 rounded-lg font-mono text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 shrink-0"
                    >
                      {lang === 'bn' ? 'সেভ' : 'Save'}
                    </button>
                  </div>
                  {serverMsg && (
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      {serverMsg}
                    </div>
                  )}
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC<{ lang: Lang }> = ({ lang }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500 px-3 py-1.5 text-xs font-medium text-slate-950 shadow-lg">
      <WifiOff className="w-3.5 h-3.5" />
      <span>
        {lang === 'bn'
          ? 'অফলাইন মোড — ক্যাশ করা UI চালু আছে'
          : 'Offline Mode — Cached UI active'}
      </span>
    </div>
  );
};
