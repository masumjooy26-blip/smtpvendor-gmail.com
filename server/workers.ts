import {
  getActiveWorkerSessionCounts,
  hashPasswordScrypt,
  revokeWorkerSessions,
} from './auth.ts';
import {
  type AppModuleTab,
  type WorkerAccount,
  type WorkerPermissions,
  addHistoryLog,
  loadState,
  sanitizeBrandingImage,
  saveState,
} from './store.ts';

const VALID_WORKER_TABS: AppModuleTab[] = [
  'overview',
  'desktop',
  'files',
  'smtp',
  'accounts',
  'sender',
  'business',
  'mesh',
  'reports',
];

function sanitizePermissions(raw: Partial<WorkerPermissions> | undefined): WorkerPermissions {
  const rawTabs = Array.isArray(raw?.allowedTabs) ? raw.allowedTabs : ['accounts', 'sender'];
  const allowedTabs = Array.from(
    new Set(
      rawTabs
        .map(String)
        .filter((t): t is AppModuleTab => VALID_WORKER_TABS.includes(t as AppModuleTab))
    )
  );
  if (allowedTabs.length === 0) {
    allowedTabs.push('accounts');
  }
  const dailySendLimit = Math.max(
    0,
    Math.min(50000, Math.floor(Number(raw?.dailySendLimit ?? 250) || 0))
  );
  return {
    allowedTabs,
    canExportData: Boolean(raw?.canExportData),
    canDeleteRecords: Boolean(raw?.canDeleteRecords),
    canSendBulkMail: raw?.canSendBulkMail !== false,
    dailySendLimit,
  };
}

export function sanitizePublicWorker(
  w: WorkerAccount,
  sessionCounts: Record<string, number>
) {
  const { passwordHash: _redacted, ...rest } = w;
  return {
    ...rest,
    activeSessionCount: sessionCounts[w.id] || 0,
  };
}

export function getWorkersSnapshot() {
  const state = loadState();
  const sessionCounts = getActiveWorkerSessionCounts();
  return {
    workers: state.workers.map((w) => sanitizePublicWorker(w, sessionCounts)),
    activity: (state.workerActivity || []).slice(0, 80),
  };
}

export function createWorkerAccount(input: {
  name?: string;
  username?: string;
  password?: string;
  expiresAt?: string;
  notes?: string;
  avatarImage?: string;
  permissions?: Partial<WorkerPermissions>;
}) {
  const name = String(input.name || '').trim();
  const username = String(input.username || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  const password = String(input.password || '');

  if (!name) throw new Error('Worker name is required.');
  if (username.length < 3 || username.length > 32) {
    throw new Error('Username must be 3-32 alphanumeric/dot/underscore characters.');
  }
  if (username === 'master' || username === 'admin') {
    throw new Error('Reserved username. Choose a worker-specific username.');
  }
  if (password.length < 4 || password.length > 128) {
    throw new Error('Worker passcode must be between 4 and 128 characters.');
  }

  const avatarImage = input.avatarImage ? sanitizeBrandingImage(input.avatarImage) : undefined;

  const state = loadState();
  if (state.workers.some((w) => w.username.toLowerCase() === username)) {
    throw new Error(`Worker username "${username}" already exists.`);
  }

  const worker: WorkerAccount = {
    id: `wrk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: name.slice(0, 80),
    username,
    passwordHash: hashPasswordScrypt(password),
    enabled: true,
    expiresAt: input.expiresAt ? String(input.expiresAt).trim() || undefined : undefined,
    avatarImage,
    permissions: sanitizePermissions(input.permissions),
    emailsSentToday: 0,
    emailsSentTotal: 0,
    notes: input.notes ? String(input.notes).trim().slice(0, 240) : undefined,
    createdAt: new Date().toISOString(),
  };

  state.workers = [worker, ...state.workers];
  saveState(state);

  addHistoryLog({
    category: 'security',
    action: `Created Worker Account: ${worker.name} (@${worker.username})`,
    detail: `Tabs: ${worker.permissions.allowedTabs.join(', ')} · Daily Mail Cap: ${worker.permissions.dailySendLimit}`,
    status: 'success',
  });

  return getWorkersSnapshot();
}

export function updateWorkerAccount(
  workerId: string,
  input: {
    name?: string;
    enabled?: boolean;
    password?: string;
    expiresAt?: string | null;
    notes?: string;
    avatarImage?: string | null;
    permissions?: Partial<WorkerPermissions>;
  }
) {
  const state = loadState();
  const idx = state.workers.findIndex((w) => w.id === workerId);
  if (idx === -1) {
    throw new Error('Worker account not found.');
  }

  const current = state.workers[idx];
  const nextAvatar =
    input.avatarImage === null || input.avatarImage === ''
      ? undefined
      : typeof input.avatarImage === 'string'
      ? sanitizeBrandingImage(input.avatarImage)
      : current.avatarImage;

  const next: WorkerAccount = {
    ...current,
    name:
      typeof input.name === 'string' && input.name.trim()
        ? input.name.trim().slice(0, 80)
        : current.name,
    enabled: typeof input.enabled === 'boolean' ? input.enabled : current.enabled,
    passwordHash:
      typeof input.password === 'string' && input.password.length >= 4
        ? hashPasswordScrypt(input.password)
        : current.passwordHash,
    expiresAt:
      input.expiresAt === null || input.expiresAt === ''
        ? undefined
        : typeof input.expiresAt === 'string'
        ? input.expiresAt.trim()
        : current.expiresAt,
    avatarImage: nextAvatar,
    notes: typeof input.notes === 'string' ? input.notes.trim().slice(0, 240) : current.notes,
    permissions: input.permissions
      ? sanitizePermissions(input.permissions)
      : current.permissions,
  };

  state.workers[idx] = next;
  saveState(state);

  // Immediately terminate live sessions if worker was suspended or password rotated
  if (!next.enabled || (typeof input.password === 'string' && input.password.length >= 4)) {
    revokeWorkerSessions(workerId);
  }

  addHistoryLog({
    category: 'security',
    action: `Updated Worker Control: ${next.name} (@${next.username})`,
    detail: `Status: ${next.enabled ? 'ACTIVE' : 'SUSPENDED'} · Tabs: ${next.permissions.allowedTabs.join(', ')}`,
    status: next.enabled ? 'success' : 'warning',
  });

  return getWorkersSnapshot();
}

export function kickWorkerActiveSessions(workerId: string) {
  const state = loadState();
  const worker = state.workers.find((w) => w.id === workerId);
  if (!worker) throw new Error('Worker account not found.');
  const kickedCount = revokeWorkerSessions(workerId);
  addHistoryLog({
    category: 'security',
    action: `Master Kicked Active Sessions: @${worker.username}`,
    detail: `Terminated ${kickedCount} active session(s)`,
    status: 'warning',
  });
  return { kickedCount, ...getWorkersSnapshot() };
}

export function deleteWorkerAccount(workerId: string) {
  const state = loadState();
  const target = state.workers.find((w) => w.id === workerId);
  if (!target) throw new Error('Worker account not found.');
  revokeWorkerSessions(workerId);
  state.workers = state.workers.filter((w) => w.id !== workerId);
  saveState(state);

  addHistoryLog({
    category: 'security',
    action: `Deleted Worker Account: ${target.name} (@${target.username})`,
    detail: 'All worker sessions terminated and access revoked',
    status: 'warning',
  });

  return getWorkersSnapshot();
}
