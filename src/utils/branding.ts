import { BrandingThemeId } from '../types';

export interface ThemePresetMeta {
  id: BrandingThemeId;
  bn: string;
  en: string;
  swatchClass: string;
}

export const THEME_PRESETS: ThemePresetMeta[] = [
  { id: 'amber', bn: 'গোল্ড (ডিফল্ট)', en: 'Amber Gold', swatchClass: 'bg-amber-500' },
  { id: 'emerald', bn: 'এমেরাল্ড গ্রিন', en: 'Emerald Green', swatchClass: 'bg-emerald-500' },
  { id: 'sky', bn: 'ওশান ব্লু', en: 'Ocean Blue', swatchClass: 'bg-sky-500' },
  { id: 'violet', bn: 'রয়্যাল ভায়োলেট', en: 'Royal Violet', swatchClass: 'bg-violet-400' },
  { id: 'rose', bn: 'ক্রিমসন রোজ', en: 'Crimson Rose', swatchClass: 'bg-rose-400' },
];

export function getBgOpacityClass(opacity?: number): string {
  const val = Number(opacity ?? 18);
  if (val <= 8) return 'opacity-5';
  if (val <= 13) return 'opacity-10';
  if (val <= 18) return 'opacity-15';
  if (val <= 23) return 'opacity-20';
  if (val <= 28) return 'opacity-25';
  if (val <= 33) return 'opacity-30';
  if (val <= 38) return 'opacity-35';
  return 'opacity-40';
}

export function applyElisThemeAttribute(themeId?: BrandingThemeId): void {
  if (typeof document === 'undefined') return;
  if (!themeId || themeId === 'amber') {
    document.documentElement.removeAttribute('data-elis-theme');
  } else {
    document.documentElement.setAttribute('data-elis-theme', themeId);
  }
}

export function isSafeDisplayImageSrc(src?: string): src is string {
  if (!src || typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  if (/^(?:\/src)?\/assets\/images\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return true;
  }
  if (/^https:\/\//i.test(trimmed) && !/[\s"'<>]/.test(trimmed)) {
    return true;
  }
  return false;
}

export async function compressImageFileToDataUrl(
  file: File,
  options?: { maxWidth?: number; maxHeight?: number; quality?: number }
): Promise<string> {
  const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
  if (!allowedTypes.has(file.type.toLowerCase())) {
    throw new Error('Only PNG, JPG, WebP, or GIF image files are supported.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Selected image file is larger than 12 MB.');
  }

  const maxW = options?.maxWidth ?? 1440;
  const maxH = options?.maxHeight ?? 900;
  const quality = options?.quality ?? 0.82;

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });

  // Preserve small animated GIFs or already compact images cleanly
  if (file.type === 'image/gif' && rawDataUrl.length < 1_800_000) {
    return rawDataUrl;
  }

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width <= 0 || height <= 0) {
        reject(new Error('Invalid image dimensions.'));
        return;
      }
      const scale = Math.min(1, maxW / width, maxH / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const encoded = canvas.toDataURL('image/jpeg', quality);
      if (encoded.length > 2_500_000) {
        resolve(canvas.toDataURL('image/jpeg', 0.65));
      } else {
        resolve(encoded);
      }
    };
    img.onerror = () => reject(new Error('Failed to decode selected image.'));
    img.src = rawDataUrl;
  });
}
