const REMOTE_SERVER_STORAGE_KEY = 'elis_remote_server_url';
const SESSION_TOKEN_STORAGE_KEY = 'elis_session_token';

function readStoredSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const tok = window.sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
    return tok && tok.trim() ? tok.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredSessionToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim()) {
      window.sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors in restricted iframes
  }
}

let inMemoryToken: string | null = readStoredSessionToken();
let unauthorizedHandler: (() => void) | null = null;

export function setClientAuthToken(token: string | null) {
  inMemoryToken = token;
  writeStoredSessionToken(token);
}

export function getClientAuthToken(): string | null {
  if (!inMemoryToken) {
    inMemoryToken = readStoredSessionToken();
  }
  return inMemoryToken;
}

export function setOnUnauthorized(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

export function getRemoteServerBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(REMOTE_SERVER_STORAGE_KEY) || '';
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
  } catch {
    return '';
  }
  return '';
}

export function setRemoteServerBaseUrl(rawUrl: string): string {
  if (typeof window === 'undefined') return '';
  const cleaned = rawUrl.trim().replace(/\/+$/, '');
  if (!cleaned) {
    window.localStorage.removeItem(REMOTE_SERVER_STORAGE_KEY);
    return '';
  }
  const parsed = new URL(cleaned);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server URL must start with http:// or https://');
  }
  const normalized = parsed.origin + parsed.pathname.replace(/\/+$/, '');
  window.localStorage.setItem(REMOTE_SERVER_STORAGE_KEY, normalized);
  return normalized;
}

function isSameOriginApiRequest(input: RequestInfo | URL): string | null {
  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.href
        : input.url;
    if (rawUrl.startsWith('/api/')) {
      return rawUrl;
    }
    if (typeof window !== 'undefined') {
      const resolved = new URL(rawUrl, window.location.origin);
      if (resolved.origin === window.location.origin && resolved.pathname.startsWith('/api/')) {
        return resolved.pathname + resolved.search;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const apiPath = isSameOriginApiRequest(input);
  if (!apiPath) {
    return nativeFetch(input, init);
  }

  const headers = new Headers(
    init?.headers || (input instanceof Request ? input.headers : undefined)
  );
  const activeToken = getClientAuthToken();
  if (activeToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }

  const remoteBase = getRemoteServerBaseUrl();
  const targetInput =
    remoteBase && typeof input === 'string' && input.startsWith('/api/')
      ? `${remoteBase}${input}`
      : input;

  const response = await nativeFetch(targetInput, { ...init, headers });

  const isPublicAuth =
    apiPath === '/api/auth/status' ||
    apiPath === '/api/auth/login' ||
    apiPath === '/api/auth/setup' ||
    apiPath === '/api/auth/logout';

  if (response.status === 401 && !isPublicAuth && activeToken) {
    setClientAuthToken(null);
    unauthorizedHandler?.();
  }

  return response;
}

export async function downloadProtectedFile(apiPath: string, fallbackFilename: string): Promise<void> {
  const res = await authFetch(apiPath);
  if (!res.ok) {
    let errMsg = `Download failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) errMsg = data.error;
    } catch {
      // ignore non-json error
    }
    throw new Error(errMsg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
