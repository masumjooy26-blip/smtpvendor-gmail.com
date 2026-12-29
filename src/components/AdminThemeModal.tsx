import { Image as ImageIcon, Palette, RotateCcw, Save, Trash2, Upload, X } from 'lucide-react';
import { FormEvent, useRef, useState } from 'react';
import { AdminBrandingConfig, BrandingThemeId, Lang } from '../types';
import { authFetch } from '../utils/authFetch';
import {
  compressImageFileToDataUrl,
  isSafeDisplayImageSrc,
  THEME_PRESETS,
} from '../utils/branding';

interface AdminThemeModalProps {
  lang: Lang;
  branding: AdminBrandingConfig;
  dark: boolean;
  onToggleDark: (nextDark: boolean) => void;
  onSaved: (updated: AdminBrandingConfig) => void;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function AdminThemeModal({
  lang,
  branding,
  dark,
  onToggleDark,
  onSaved,
  onClose,
  onNotify,
}: AdminThemeModalProps) {
  const [themeId, setThemeId] = useState<BrandingThemeId>(branding.themeId || 'amber');
  const [brandTitle, setBrandTitle] = useState(
    branding.brandTitle || 'MHITSOLUTION · abdulla al noman'
  );
  const [avatarImage, setAvatarImage] = useState<string>(branding.avatarImage || '');
  const [backgroundImage, setBackgroundImage] = useState<string>(branding.backgroundImage || '');
  const [bgOpacity, setBgOpacity] = useState<number>(branding.bgOpacity ?? 18);
  const [applyToSharedSheets, setApplyToSharedSheets] = useState<boolean>(
    branding.applyToSharedSheets !== false
  );
  const [defaultDark, setDefaultDark] = useState<boolean>(branding.defaultDark ?? dark);
  const [saving, setSaving] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);

  const handleUploadFile = async (
    file: File | undefined,
    target: 'avatar' | 'background'
  ) => {
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(
        file,
        target === 'avatar'
          ? { maxWidth: 400, maxHeight: 400, quality: 0.85 }
          : { maxWidth: 1600, maxHeight: 1000, quality: 0.82 }
      );
      if (target === 'avatar') {
        setAvatarImage(dataUrl);
      } else {
        setBackgroundImage(dataUrl);
      }
      onNotify(
        lang === 'bn'
          ? 'ছবি লোড হয়েছে! সেভ করতে নিচের "থিম ও ছবি সেভ করুন" বাটনে ক্লিক করুন।'
          : 'Image ready! Click "Save Theme & Photo" below to apply.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Image upload failed', 'error');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/branding', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          themeId,
          brandTitle: brandTitle.trim(),
          avatarImage: avatarImage.trim() || null,
          backgroundImage: backgroundImage.trim() || null,
          bgOpacity,
          applyToSharedSheets,
          defaultDark,
        }),
      });
      const data = (await res.json()) as { branding?: AdminBrandingConfig; error?: string };
      if (!res.ok || !data.branding) {
        throw new Error(data.error || 'Failed to save branding');
      }
      onToggleDark(defaultDark);
      onSaved(data.branding);
      onNotify(
        lang === 'bn'
          ? 'ড্যাশবোর্ড ও শেয়ার করা ওয়ার্কার শীটের থিম ও ছবি সেভ হয়েছে (শুধু Admin কন্ট্রোল)!'
          : 'Dashboard & Shared Sheet theme and custom image saved (Admin Only).'
      );
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save theme', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Palette className="w-4 h-4 text-amber-500" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {lang === 'bn'
                  ? 'ড্যাশবোর্ড ও ওয়ার্কার শীট থিম ও কাস্টম ছবি (Admin Only)'
                  : 'Dashboard & Shared Sheet Theme + Photo (Admin Only)'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'শুধুমাত্র Master Admin এই থিম ও ব্যাকগ্রাউন্ড/প্রোফাইল ছবি বদলাতে পারবেন — কোনো ওয়ার্কার বদলাতে পারবে না।'
                  : 'Only Master Admin can customize dashboard theme and custom images; worker accounts have read-only display.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5 text-xs">
          {/* Brand Title */}
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'bn' ? 'ব্র্যান্ড / হেডার নাম' : 'Brand / Header Title'}
            </label>
            <input
              type="text"
              maxLength={80}
              value={brandTitle}
              onChange={(e) => setBrandTitle(e.target.value)}
              placeholder="MHITSOLUTION · abdulla al noman"
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>

          {/* Color Theme Swatches + Mode */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                {lang === 'bn' ? 'কালার থিম পছন্দ করুন' : 'Select Accent Theme'}
              </label>
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setDefaultDark(true)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                    defaultDark
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  {lang === 'bn' ? 'ডার্ক মোড' : 'Dark'}
                </button>
                <button
                  type="button"
                  onClick={() => setDefaultDark(false)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                    !defaultDark
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-400'
                  }`}
                >
                  {lang === 'bn' ? 'লাইট মোড' : 'Light'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {THEME_PRESETS.map((preset) => {
                const active = themeId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setThemeId(preset.id)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-slate-900 dark:border-white bg-slate-100 dark:bg-slate-800 font-semibold'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded-full shrink-0 ${preset.swatchClass}`}
                    />
                    <span className="truncate text-[11px] text-slate-800 dark:text-slate-200">
                      {lang === 'bn' ? preset.bn : preset.en}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Brand Logo / Profile Photo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {lang === 'bn' ? 'লোগো / অ্যাডমিন ছবি' : 'Logo / Admin Photo'}
                </span>
                {avatarImage && (
                  <button
                    type="button"
                    onClick={() => setAvatarImage('')}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-amber-500"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{lang === 'bn' ? 'ডিফল্ট' : 'Reset'}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-900 flex items-center justify-center shrink-0">
                  {isSafeDisplayImageSrc(avatarImage) ? (
                    <img
                      src={avatarImage}
                      alt="Brand Logo"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-5 h-5 text-slate-400" />
                  )}
                </div>

                <div className="flex-1 space-y-2 min-w-0">
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleUploadFile(f, 'avatar');
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'ডিভাইস থেকে ছবি দিন' : 'Upload Photo'}</span>
                  </button>
                  <input
                    type="url"
                    value={avatarImage.startsWith('data:') ? '' : avatarImage}
                    onChange={(e) => setAvatarImage(e.target.value)}
                    placeholder="https://... (optional image link)"
                    className="w-full px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]"
                  />
                </div>
              </div>
            </div>

            {/* Custom Background Photo */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {lang === 'bn' ? 'ব্যাকগ্রাউন্ড / ওয়ালপেপার ছবি' : 'Background Wallpaper Photo'}
                </span>
                {backgroundImage && (
                  <button
                    type="button"
                    onClick={() => setBackgroundImage('')}
                    className="inline-flex items-center gap-1 text-[11px] text-red-500 hover:underline"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{lang === 'bn' ? 'মুছুন' : 'Remove'}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-900 flex items-center justify-center shrink-0">
                  {isSafeDisplayImageSrc(backgroundImage) ? (
                    <img
                      src={backgroundImage}
                      alt="Background Wallpaper"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-5 h-5 text-slate-400" />
                  )}
                </div>

                <div className="flex-1 space-y-2 min-w-0">
                  <input
                    ref={bgInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleUploadFile(f, 'background');
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => bgInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'ছবি আপলোড করুন' : 'Choose Background'}</span>
                  </button>
                  <input
                    type="url"
                    value={backgroundImage.startsWith('data:') ? '' : backgroundImage}
                    onChange={(e) => setBackgroundImage(e.target.value)}
                    placeholder="https://... (optional image link)"
                    className="w-full px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Opacity + Shared Sheets Toggle */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                {lang === 'bn'
                  ? `ব্যাকগ্রাউন্ড ছবির স্বচ্ছতা (Opacity): ${bgOpacity}%`
                  : `Background Image Visibility: ${bgOpacity}%`}
              </label>
              <span className="font-mono text-[11px] text-slate-500">5% – 45%</span>
            </div>
            <input
              type="range"
              min={5}
              max={45}
              step={1}
              value={bgOpacity}
              onChange={(e) => setBgOpacity(Number(e.target.value))}
              className="w-full accent-amber-500"
            />
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={applyToSharedSheets}
                onChange={(e) => setApplyToSharedSheets(e.target.checked)}
              />
              <span>
                {lang === 'bn'
                  ? 'আমার শেয়ার করা সব ওয়ার্কার শীট লিংকেও এই থিম ও ছবি দেখাবে (কোনো শীটে আলাদা থিম না দিলে)'
                  : 'Apply this global theme & custom image to all Shared Worker Sheets by default'}
              </span>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
            >
              {lang === 'bn' ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {saving
                  ? lang === 'bn'
                    ? 'সেভ হচ্ছে...'
                    : 'Saving...'
                  : lang === 'bn'
                  ? 'থিম ও ছবি সেভ করুন'
                  : 'Save Theme & Photo'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
