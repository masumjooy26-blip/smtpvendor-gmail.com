import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';

export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export interface ComputedTotpResult {
  code: string;
  previousCode: string;
  nextCode: string;
  secondsRemaining: number;
  periodSeconds: number;
  algorithm: TotpAlgorithm;
  digits: 6 | 7 | 8;
  epochSeconds: number;
}

export interface ParsedOtpAuthUri {
  secret: string;
  label: string;
  issuer: string;
  algorithm: TotpAlgorithm;
  digits: 6 | 7 | 8;
  period: number;
}

export function normalizeTotpAlgorithm(raw?: string): TotpAlgorithm {
  const up = String(raw || 'SHA1').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (up === 'SHA256') return 'SHA256';
  if (up === 'SHA512') return 'SHA512';
  return 'SHA1';
}

export function normalizeTotpDigits(raw?: number | string): 6 | 7 | 8 {
  const n = Number(raw);
  if (n === 7) return 7;
  if (n === 8) return 8;
  return 6;
}

export function normalizeTotpPeriod(raw?: number | string): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 5 || n > 300) return 30;
  return n;
}

export function parseOtpAuthUri(input: string): ParsedOtpAuthUri | null {
  const trimmed = String(input || '').trim();
  if (!trimmed.toLowerCase().startsWith('otpauth://')) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    const secret = url.searchParams.get('secret') || '';
    if (!secret.trim()) return null;

    const rawPath = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    let issuer = url.searchParams.get('issuer') || '';
    let label = rawPath || 'Account';
    if (rawPath.includes(':')) {
      const [prefixIssuer, restLabel] = rawPath.split(':', 2);
      if (!issuer && prefixIssuer) issuer = prefixIssuer.trim();
      if (restLabel) label = restLabel.trim();
    }

    return {
      secret: secret.toUpperCase().replace(/[\s\-=]+/g, ''),
      label: label || 'Account',
      issuer: issuer || 'MH.it 2FA',
      algorithm: normalizeTotpAlgorithm(url.searchParams.get('algorithm') || 'SHA1'),
      digits: normalizeTotpDigits(url.searchParams.get('digits') || 6),
      period: normalizeTotpPeriod(url.searchParams.get('period') || 30),
    };
  } catch {
    return null;
  }
}

export function buildOtpAuthUri(params: {
  secret: string;
  label?: string;
  issuer?: string;
  algorithm?: TotpAlgorithm;
  digits?: number;
  period?: number;
}): string {
  const cleanSecret = String(params.secret || '').toUpperCase().replace(/[\s\-=]+/g, '');
  const issuer = (params.issuer || 'MHITSOLUTION').trim();
  const label = (params.label || 'Account').trim();
  const algo = normalizeTotpAlgorithm(params.algorithm);
  const digits = normalizeTotpDigits(params.digits);
  const period = normalizeTotpPeriod(params.period);
  const accountPart = issuer ? `${encodeURIComponent(issuer)}:${encodeURIComponent(label)}` : encodeURIComponent(label);
  const query = new URLSearchParams({
    secret: cleanSecret,
    issuer,
    algorithm: algo,
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${accountPart}?${query.toString()}`;
}

export function generateRandomBase32Secret(byteLength = 20): string {
  const bytes = new Uint8Array(Math.max(10, Math.min(40, byteLength)));
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function decodeBase32ToBytes(rawSecret: string): Uint8Array | null {
  const cleaned = rawSecret.toUpperCase().replace(/[\s\-=]+/g, '');
  if (!cleaned) return null;

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bytes.length === 0) return null;
  return new Uint8Array(bytes);
}

function hotpAtCounter(
  key: Uint8Array,
  counter: number,
  digits: 6 | 7 | 8,
  algorithm: TotpAlgorithm
): string {
  const counterBuf = new Uint8Array(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf[0] = (high >>> 24) & 0xff;
  counterBuf[1] = (high >>> 16) & 0xff;
  counterBuf[2] = (high >>> 8) & 0xff;
  counterBuf[3] = high & 0xff;
  counterBuf[4] = (low >>> 24) & 0xff;
  counterBuf[5] = (low >>> 16) & 0xff;
  counterBuf[6] = (low >>> 8) & 0xff;
  counterBuf[7] = low & 0xff;

  const hashFn = algorithm === 'SHA256' ? sha256 : algorithm === 'SHA512' ? sha512 : sha1;
  const digest = hmac(hashFn, key, counterBuf);
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % Math.pow(10, digits)).padStart(digits, '0');
}

export function computeBrowserTotp(
  secretOrUri: string,
  stepSeconds = 30,
  digits: number = 6,
  algorithm: TotpAlgorithm = 'SHA1'
): ComputedTotpResult | null {
  const parsedUri = parseOtpAuthUri(secretOrUri);
  const effectiveSecret = parsedUri ? parsedUri.secret : secretOrUri;
  const effectiveStep = parsedUri ? parsedUri.period : normalizeTotpPeriod(stepSeconds);
  const effectiveDigits = parsedUri ? parsedUri.digits : normalizeTotpDigits(digits);
  const effectiveAlgo = parsedUri ? parsedUri.algorithm : normalizeTotpAlgorithm(algorithm);

  const key = decodeBase32ToBytes(effectiveSecret);
  if (!key) return null;

  const epochSeconds = Math.floor(Date.now() / 1000);
  const counter = Math.floor(epochSeconds / effectiveStep);
  const secondsRemaining = effectiveStep - (epochSeconds % effectiveStep);

  return {
    code: hotpAtCounter(key, counter, effectiveDigits, effectiveAlgo),
    previousCode: hotpAtCounter(key, Math.max(0, counter - 1), effectiveDigits, effectiveAlgo),
    nextCode: hotpAtCounter(key, counter + 1, effectiveDigits, effectiveAlgo),
    secondsRemaining,
    periodSeconds: effectiveStep,
    algorithm: effectiveAlgo,
    digits: effectiveDigits,
    epochSeconds,
  };
}
