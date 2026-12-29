import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes } from '@noble/ciphers/utils.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateRandomRoomId(): string {
  const bytes = randomBytes(3);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return `ELIS-${hex}`;
}

export function generateRandomRoomSecret(): string {
  const bytes = randomBytes(18);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function deriveRoomAesKey(
  roomId: string,
  secret: string
): { rawKey: Uint8Array; fingerprint: string } {
  const cleanRoom = roomId.trim().toUpperCase() || 'ELIS-MAIN';
  const cleanSecret = secret.trim();
  const salt = encoder.encode(`ELIS-LAN-E2EE-V1:${cleanRoom}`);
  const pass = encoder.encode(cleanSecret);

  const rawKey = pbkdf2(sha256, pass, salt, { c: 50000, dkLen: 32 });
  const digest = sha256(rawKey);
  const hex = Array.from(digest.slice(0, 4))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  const fingerprint = `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;

  return { rawKey, fingerprint };
}

export function encryptBytesAesGcm(
  rawKey: Uint8Array,
  plaintext: Uint8Array
): { ivBase64: string; ciphertextBase64: string } {
  const iv = randomBytes(12);
  const cipher = gcm(rawKey, iv).encrypt(plaintext);
  return {
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(cipher),
  };
}

export function decryptBytesAesGcm(
  rawKey: Uint8Array,
  ivBase64: string,
  ciphertextBase64: string
): Uint8Array {
  const iv = base64ToBytes(ivBase64);
  const ciphertext = base64ToBytes(ciphertextBase64);
  return gcm(rawKey, iv).decrypt(ciphertext);
}

export function encryptJsonAesGcm(
  rawKey: Uint8Array,
  obj: unknown
): { ivBase64: string; ciphertextBase64: string } {
  const bytes = encoder.encode(JSON.stringify(obj));
  return encryptBytesAesGcm(rawKey, bytes);
}

export function decryptJsonAesGcm<T>(
  rawKey: Uint8Array,
  ivBase64: string,
  ciphertextBase64: string
): T {
  const plain = decryptBytesAesGcm(rawKey, ivBase64, ciphertextBase64);
  return JSON.parse(decoder.decode(plain)) as T;
}

export function encryptUtf8AesGcm(
  rawKey: Uint8Array,
  text: string
): { ivBase64: string; ciphertextBase64: string } {
  return encryptBytesAesGcm(rawKey, encoder.encode(text));
}

export function decryptUtf8AesGcm(
  rawKey: Uint8Array,
  ivBase64: string,
  ciphertextBase64: string
): string {
  return decoder.decode(decryptBytesAesGcm(rawKey, ivBase64, ciphertextBase64));
}
