export interface ReportPayloadFile {
  filename: string;
  content: string;
}

interface FsWritable {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandle {
  createWritable: () => Promise<FsWritable>;
}

export interface FsDirectoryHandle {
  name: string;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FsFileHandle>;
  queryPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

const IDB_NAME = 'mit_desktop_fs_v1';
const IDB_STORE = 'handles';
const IDB_KEY = 'desktop_reports_dir';

let memoryDirHandle: FsDirectoryHandle | null = null;

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function storeHandleInIdb(handle: FsDirectoryHandle): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(handle, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore IndexedDB errors
  }
}

export async function getStoredDesktopDirHandle(): Promise<FsDirectoryHandle | null> {
  if (memoryDirHandle) return memoryDirHandle;
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openHandleDb();
    const handle = await new Promise<FsDirectoryHandle | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as FsDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    if (handle) memoryDirHandle = handle;
    return handle;
  } catch {
    return null;
  }
}

export function isInCrossOriginSubframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.self === window.top) return false;
    return window.top?.location.origin !== window.location.origin;
  } catch {
    return true;
  }
}

export function isDirectoryPickerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    !isInCrossOriginSubframe() &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

export async function pickDesktopReportsFolder(): Promise<FsDirectoryHandle | null> {
  if (isInCrossOriginSubframe()) {
    return null;
  }
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: Record<string, unknown>) => Promise<FsDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error(
      'Direct Desktop folder picker requires Chrome or Edge on Desktop. Use Download buttons instead.'
    );
  }
  try {
    const handle = await win.showDirectoryPicker({
      id: 'mit-desktop-reports',
      mode: 'readwrite',
      startIn: 'desktop',
    });
    memoryDirHandle = handle;
    await storeHandleInIdb(handle);
    return handle;
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'AbortError' || err.name === 'SecurityError' || err.name === 'NotAllowedError')) {
      return null;
    }
    throw err;
  }
}

export async function clearStoredDesktopDirHandle(): Promise<void> {
  memoryDirHandle = null;
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function writeReportsToLinkedDesktopFolder(
  files: ReportPayloadFile[],
  requestPermissionIfNeeded = false
): Promise<{ written: number; folderName: string } | null> {
  if (!files || files.length === 0) return null;
  try {
    const handle = await getStoredDesktopDirHandle();
    if (!handle) return null;

    if (typeof handle.queryPermission === 'function') {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (
        perm !== 'granted' &&
        requestPermissionIfNeeded &&
        !isInCrossOriginSubframe() &&
        typeof handle.requestPermission === 'function'
      ) {
        perm = await handle.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') {
        return null;
      }
    }

    let written = 0;
    for (const f of files) {
      const safeName = f.filename.replace(/[^a-zA-Z0-9._\-]/g, '_');
      if (!safeName) continue;
      const fileHandle = await handle.getFileHandle(safeName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(f.content);
      await writable.close();
      written++;
    }
    return { written, folderName: handle.name };
  } catch {
    return null;
  }
}

export function triggerBrowserTextDownload(filename: string, content: string): void {
  const mime = filename.endsWith('.csv') ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
