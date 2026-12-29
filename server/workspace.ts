import AdmZip from 'adm-zip';
import { execFile } from 'child_process';
import crypto from 'crypto';
import { parse as parseCsvSync } from 'csv-parse/sync';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { appConfig, resolveWritableDirectory } from './core/config.ts';
import { addHistoryLog, type BackupRecord, loadState, saveState } from './store.ts';

const execFileAsync = promisify(execFile);

export const WORKSPACE_ROOT = appConfig.workspaceDir;
export const BACKUPS_ROOT = resolveWritableDirectory(path.resolve(process.cwd(), 'elis_backups'), 'elis_backups');

export interface WorkspaceEntry {
  name: string;
  relPath: string;
  isDir: boolean;
  size: number;
  ext: string;
  modifiedAt: string;
  sha256?: string;
}

export interface DuplicateGroup {
  sha256: string;
  size: number;
  wastedBytes: number;
  files: string[];
}

export interface OptimizationScanResult {
  totalFiles: number;
  totalFolders: number;
  totalBytes: number;
  duplicateGroups: DuplicateGroup[];
  potentialDuplicateSavingsBytes: number;
  unnecessaryFiles: WorkspaceEntry[];
  largeFiles: WorkspaceEntry[];
  categoryBreakdown: Array<{ category: string; count: number; bytes: number }>;
}

export function resolveSafePath(relPath: string): string {
  const cleaned = relPath.replace(/^[/\\]+/, '');
  const full = path.resolve(WORKSPACE_ROOT, cleaned);
  if (full !== WORKSPACE_ROOT && !full.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Access denied: path outside ELIS workspace.');
  }
  return full;
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

export function ensureWorkspaceSeeded(): void {
  if (!fs.existsSync(WORKSPACE_ROOT)) {
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
  }
  if (!fs.existsSync(BACKUPS_ROOT)) {
    fs.mkdirSync(BACKUPS_ROOT, { recursive: true });
  }

  // Seed initial sample files only if workspace is completely empty
  const existing = fs.readdirSync(WORKSPACE_ROOT);
  if (existing.length > 0) return;

  const sampleCsv = [
    'email,smtp_host,port,app_password_set,owner,notes',
    'ops.alerts@gmail.com,smtp.gmail.com,587,yes,Operations,Primary notification relay',
    'billing.noreply@gmail.com,smtp.gmail.com,465,yes,Finance,SSL port 465 relay',
    'support.desk@googlemail.com,smtp.gmail.com,587,no,Support,Needs 16-char App Password',
    'ops.alerts@gmail.com,smtp.gmail.com,587,yes,Operations,Duplicate row check',
    'invalid-email-entry,smtp.gmail.com,587,no,Test,Malformed email test row',
  ].join('\n');

  const sampleNotes = `ELIS Personal AI Desktop Assistant — Workspace Notes
Target Windows Agent Path: C:\\windows 11\\Elis\\elis-—-personal-ai-desktop-assistant
Capabilities:
1. App & PC Control with user approval
2. File Optimization & Automatic Pre-Change Backups
3. Gmail SMTP Host/Port Diagnostics & CSV Audit
4. Bilingual Bengali & English AI Command Core
`;

  const sampleLog = `[2026-12-05T07:45:12Z] INFO ELIS desktop bridge ready
[2026-12-05T07:48:04Z] INFO SMTP probe smtp.gmail.com:587 OK
[2026-12-05T07:52:19Z] WARN Temp cache cleanup recommended
`;

  fs.writeFileSync(path.join(WORKSPACE_ROOT, 'gmail_smtp_accounts.csv'), sampleCsv, 'utf-8');
  fs.writeFileSync(path.join(WORKSPACE_ROOT, 'gmail_smtp_accounts_copy.csv'), sampleCsv, 'utf-8');
  fs.writeFileSync(path.join(WORKSPACE_ROOT, 'elis_architecture_notes.txt'), sampleNotes, 'utf-8');
  fs.writeFileSync(path.join(WORKSPACE_ROOT, 'elis_architecture_notes_backup.txt'), sampleNotes, 'utf-8');
  fs.writeFileSync(path.join(WORKSPACE_ROOT, 'old_session_cache.tmp'), 'temporary cache buffer\n', 'utf-8');
  fs.writeFileSync(path.join(WORKSPACE_ROOT, 'agent_runtime.log'), sampleLog, 'utf-8');
  fs.mkdirSync(path.join(WORKSPACE_ROOT, 'Reports'), { recursive: true });
  fs.writeFileSync(
    path.join(WORKSPACE_ROOT, 'Reports', 'system_baseline.json'),
    JSON.stringify({ agent: 'ELIS', mode: 'Desktop Control Center', backupEnabled: true }, null, 2),
    'utf-8'
  );
}

export function listWorkspaceEntries(): WorkspaceEntry[] {
  ensureWorkspaceSeeded();
  const entries: WorkspaceEntry[] = [];

  function walk(dir: string) {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      const full = path.join(dir, item.name);
      const relPath = path.relative(WORKSPACE_ROOT, full).replace(/\\/g, '/');
      const stat = fs.statSync(full);
      if (item.isDirectory()) {
        entries.push({
          name: item.name,
          relPath,
          isDir: true,
          size: 0,
          ext: '',
          modifiedAt: stat.mtime.toISOString(),
        });
        walk(full);
      } else {
        const ext = path.extname(item.name).toLowerCase();
        entries.push({
          name: item.name,
          relPath,
          isDir: false,
          size: stat.size,
          ext,
          modifiedAt: stat.mtime.toISOString(),
          sha256: stat.size <= 15 * 1024 * 1024 ? sha256File(full) : undefined,
        });
      }
    }
  }

  walk(WORKSPACE_ROOT);
  return entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.relPath.localeCompare(b.relPath);
  });
}

export function createBackupSnapshot(relPaths: string[], reason: string): BackupRecord {
  ensureWorkspaceSeeded();
  const id = `bak_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const destDir = path.join(BACKUPS_ROOT, id);
  fs.mkdirSync(destDir, { recursive: true });

  const backedFiles: BackupRecord['files'] = [];
  let totalBytes = 0;

  for (const rel of relPaths) {
    const full = resolveSafePath(rel);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue;
    const backupFileTarget = path.join(destDir, rel);
    fs.mkdirSync(path.dirname(backupFileTarget), { recursive: true });
    fs.copyFileSync(full, backupFileTarget);
    const size = fs.statSync(full).size;
    totalBytes += size;
    backedFiles.push({
      originalPath: rel,
      backupRelPath: path.join(id, rel).replace(/\\/g, '/'),
      size,
    });
  }

  const record: BackupRecord = {
    id,
    createdAt: new Date().toISOString(),
    reason,
    fileCount: backedFiles.length,
    totalBytes,
    files: backedFiles,
  };

  const state = loadState();
  state.backups = [record, ...state.backups].slice(0, 50);
  saveState(state);

  addHistoryLog({
    category: 'backup',
    action: `Backup Created (${backedFiles.length} files)`,
    detail: `${reason} — Snapshot ${id}`,
    status: 'success',
  });

  return record;
}

export function restoreBackupSnapshot(backupId: string): { restored: number; record: BackupRecord } {
  const state = loadState();
  const record = state.backups.find((b) => b.id === backupId);
  if (!record) {
    throw new Error('Backup record not found.');
  }

  let restored = 0;
  for (const file of record.files) {
    const src = path.join(BACKUPS_ROOT, file.backupRelPath);
    const dst = resolveSafePath(file.originalPath);
    if (fs.existsSync(src)) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      restored++;
    }
  }

  record.restoredAt = new Date().toISOString();
  saveState(state);

  addHistoryLog({
    category: 'backup',
    action: `Backup Restored (${restored} files)`,
    detail: `Restored snapshot ${backupId} (${record.reason})`,
    status: 'success',
  });

  return { restored, record };
}

export function scanWorkspaceOptimization(): OptimizationScanResult {
  const entries = listWorkspaceEntries();
  const files = entries.filter((e) => !e.isDir);
  const folders = entries.filter((e) => e.isDir);

  const hashMap = new Map<string, WorkspaceEntry[]>();
  for (const f of files) {
    if (!f.sha256) continue;
    const list = hashMap.get(f.sha256) || [];
    list.push(f);
    hashMap.set(f.sha256, list);
  }

  const duplicateGroups: DuplicateGroup[] = [];
  let potentialDuplicateSavingsBytes = 0;
  for (const [sha256, group] of hashMap.entries()) {
    if (group.length > 1) {
      const size = group[0].size;
      const wastedBytes = size * (group.length - 1);
      potentialDuplicateSavingsBytes += wastedBytes;
      duplicateGroups.push({
        sha256,
        size,
        wastedBytes,
        files: group.map((g) => g.relPath),
      });
    }
  }

  const unnecessaryExts = new Set(['.tmp', '.bak', '.cache', '.dmp', '.log']);
  const unnecessaryFiles = files.filter(
    (f) => unnecessaryExts.has(f.ext) || f.size === 0 || f.name.startsWith('~$')
  );

  const largeFiles = [...files]
    .filter((f) => f.size >= 50 * 1024)
    .sort((a, b) => b.size - a.size)
    .slice(0, 10);

  const catMap = new Map<string, { count: number; bytes: number }>();
  for (const f of files) {
    let cat = 'Other';
    if (['.csv', '.xlsx', '.tsv', '.json'].includes(f.ext)) cat = 'Data & Spreadsheets';
    else if (['.txt', '.md', '.pdf', '.doc', '.docx'].includes(f.ext)) cat = 'Documents';
    else if (['.zip', '.tar', '.gz', '.7z'].includes(f.ext)) cat = 'Archives';
    else if (['.tmp', '.log', '.bak', '.cache'].includes(f.ext)) cat = 'Temp & Logs';
    else if (['.py', '.ts', '.js', '.ps1', '.bat'].includes(f.ext)) cat = 'Scripts';

    const cur = catMap.get(cat) || { count: 0, bytes: 0 };
    cur.count += 1;
    cur.bytes += f.size;
    catMap.set(cat, cur);
  }

  return {
    totalFiles: files.length,
    totalFolders: folders.length,
    totalBytes: files.reduce((acc, f) => acc + f.size, 0),
    duplicateGroups,
    potentialDuplicateSavingsBytes,
    unnecessaryFiles,
    largeFiles,
    categoryBreakdown: Array.from(catMap.entries()).map(([category, v]) => ({
      category,
      count: v.count,
      bytes: v.bytes,
    })),
  };
}

export function analyzeWorkspaceFile(relPath: string) {
  const full = resolveSafePath(relPath);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    throw new Error('File not found.');
  }
  const stat = fs.statSync(full);
  const ext = path.extname(full).toLowerCase();

  if (ext === '.zip') {
    const zip = new AdmZip(full);
    const zipEntries = zip.getEntries().map((e) => ({
      entryName: e.entryName,
      size: e.header.size,
      compressedSize: e.header.compressedSize,
      isDirectory: e.isDirectory,
    }));
    return {
      relPath,
      ext,
      size: stat.size,
      type: 'zip',
      entries: zipEntries,
    };
  }

  if (ext === '.csv') {
    const raw = fs.readFileSync(full, 'utf-8').replace(/^\uFEFF/, '');
    let records: Record<string, string>[] = [];
    let headers: string[] = [];
    try {
      records = parseCsvSync(raw, {
        columns: true,
        skip_empty_lines: true,
        relax_column_count: true,
        relax_quotes: true,
        trim: true,
      }) as Record<string, string>[];
      headers = records.length > 0 ? Object.keys(records[0]) : [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to parse CSV file "${relPath}": ${msg}`);
    }
    const previewRows = records.slice(0, 25);
    const emptyCells = records.reduce(
      (acc, r) => acc + headers.filter((h) => !String(r[h] ?? '').trim()).length,
      0
    );
    return {
      relPath,
      ext,
      size: stat.size,
      type: 'csv',
      rowCount: records.length,
      headers,
      emptyCells,
      previewRows,
      rawPreview: raw.slice(0, 4000),
    };
  }

  if (['.txt', '.log', '.md', '.json', '.py', '.ts', '.js', '.ps1'].includes(ext)) {
    const raw = fs.readFileSync(full, 'utf-8');
    return {
      relPath,
      ext,
      size: stat.size,
      type: 'text',
      lineCount: raw.split(/\r?\n/).length,
      wordCount: raw.trim() ? raw.trim().split(/\s+/).length : 0,
      rawPreview: raw.slice(0, 8000),
    };
  }

  if (ext === '.xlsx') {
    const rows = parseXlsxRows(full);
    const headers = rows[0] || [];
    const rawPreview = rows
      .slice(0, 30)
      .map((r) => r.join('\t'))
      .join('\n');
    return {
      relPath,
      ext,
      size: stat.size,
      type: 'xlsx',
      rowCount: Math.max(0, rows.length - 1),
      headers,
      rawPreview,
    };
  }

  return {
    relPath,
    ext,
    size: stat.size,
    type: 'binary',
    sha256: sha256File(full),
    note: ext === '.pdf' ? 'PDF binary detected; ready for metadata/AI inspection or archive.' : 'Binary file metadata inspected.',
  };
}

export function createFolder(relPath: string): string {
  const full = resolveSafePath(relPath);
  fs.mkdirSync(full, { recursive: true });
  addHistoryLog({
    category: 'file',
    action: `Folder Created: ${relPath}`,
    detail: 'Created inside ELIS Workspace',
    status: 'success',
  });
  return relPath;
}

export function renameWorkspaceFile(relPath: string, newName: string): { oldPath: string; newPath: string; backupId: string } {
  const cleanName = path.basename(newName.trim());
  if (!cleanName) throw new Error('Invalid new filename.');
  const srcFull = resolveSafePath(relPath);
  if (!fs.existsSync(srcFull)) throw new Error('Source file does not exist.');

  const backup = createBackupSnapshot([relPath], `Pre-rename backup for ${relPath}`);
  const targetRel = path.join(path.dirname(relPath), cleanName).replace(/\\/g, '/').replace(/^\.\//, '');
  const dstFull = resolveSafePath(targetRel);
  fs.renameSync(srcFull, dstFull);

  addHistoryLog({
    category: 'file',
    action: `File Renamed: ${relPath} -> ${targetRel}`,
    detail: `Auto-backup ${backup.id} saved`,
    status: 'success',
  });

  return { oldPath: relPath, newPath: targetRel, backupId: backup.id };
}

export function copyOrMoveFile(srcRel: string, destFolderRel: string, mode: 'copy' | 'move') {
  const srcFull = resolveSafePath(srcRel);
  if (!fs.existsSync(srcFull) || fs.statSync(srcFull).isDirectory()) {
    throw new Error('Source file not found.');
  }
  const destDirFull = destFolderRel ? resolveSafePath(destFolderRel) : WORKSPACE_ROOT;
  fs.mkdirSync(destDirFull, { recursive: true });

  const destRel = (destFolderRel ? `${destFolderRel.replace(/\/+$/, '')}/` : '') + path.basename(srcRel);
  const dstFull = resolveSafePath(destRel);

  let backupId = '';
  if (mode === 'move') {
    backupId = createBackupSnapshot([srcRel], `Pre-move backup for ${srcRel}`).id;
    fs.renameSync(srcFull, dstFull);
  } else {
    fs.copyFileSync(srcFull, dstFull);
  }

  addHistoryLog({
    category: 'file',
    action: `File ${mode === 'move' ? 'Moved' : 'Copied'}: ${srcRel} -> ${destRel}`,
    detail: backupId ? `Auto-backup ${backupId} saved` : 'Copy completed',
    status: 'success',
  });

  return { srcRel, destRel, mode, backupId };
}

export function deleteWorkspaceFiles(relPaths: string[], reason = 'User approved file cleanup') {
  const backup = createBackupSnapshot(relPaths, reason);
  let deletedCount = 0;
  for (const rel of relPaths) {
    const full = resolveSafePath(rel);
    if (fs.existsSync(full) && !fs.statSync(full).isDirectory()) {
      fs.unlinkSync(full);
      deletedCount++;
    }
  }
  addHistoryLog({
    category: 'file',
    action: `Deleted ${deletedCount} file(s)`,
    detail: `${reason} — Auto-backup ${backup.id}`,
    status: 'success',
  });
  return { deletedCount, backup };
}

export function organizeWorkspaceByType() {
  const rootItems = fs.readdirSync(WORKSPACE_ROOT, { withFileTypes: true });
  const rootFiles = rootItems.filter((i) => !i.isDirectory()).map((i) => i.name);
  if (rootFiles.length === 0) {
    return { movedCount: 0, backup: null };
  }

  const backup = createBackupSnapshot(rootFiles, 'Pre-organize root files backup');
  let movedCount = 0;
  for (const name of rootFiles) {
    const ext = path.extname(name).toLowerCase();
    let folder = 'Documents';
    if (['.csv', '.xlsx', '.json'].includes(ext)) folder = 'Data_CSV';
    else if (['.zip', '.tar', '.gz'].includes(ext)) folder = 'Archives';
    else if (['.log', '.tmp', '.bak'].includes(ext)) folder = 'Logs_Temp';
    else if (['.py', '.ts', '.js', '.ps1'].includes(ext)) folder = 'Scripts';

    const destDir = resolveSafePath(folder);
    fs.mkdirSync(destDir, { recursive: true });
    fs.renameSync(resolveSafePath(name), path.join(destDir, name));
    movedCount++;
  }

  addHistoryLog({
    category: 'file',
    action: `Organized ${movedCount} root file(s) into typed folders`,
    detail: `Auto-backup ${backup.id} saved`,
    status: 'success',
  });

  return { movedCount, backup };
}

export function createZipArchive(relPaths: string[], zipName: string) {
  const cleanZip = (zipName.trim() || `archive_${Date.now()}`).replace(/\.zip$/i, '') + '.zip';
  const zip = new AdmZip();
  let added = 0;
  for (const rel of relPaths) {
    const full = resolveSafePath(rel);
    if (fs.existsSync(full) && !fs.statSync(full).isDirectory()) {
      zip.addLocalFile(full, path.dirname(rel) === '.' ? '' : path.dirname(rel));
      added++;
    }
  }
  if (added === 0) throw new Error('No valid files selected for ZIP archive.');
  const destFull = resolveSafePath(cleanZip);
  zip.writeZip(destFull);

  addHistoryLog({
    category: 'file',
    action: `Created ZIP Archive: ${cleanZip}`,
    detail: `Compressed ${added} file(s)`,
    status: 'success',
  });

  return { zipPath: cleanZip, added };
}

export function extractZipArchive(zipRelPath: string, targetFolderRel?: string) {
  const zipFull = resolveSafePath(zipRelPath);
  if (!fs.existsSync(zipFull)) throw new Error('ZIP file not found.');
  const folder = targetFolderRel?.trim() || path.basename(zipRelPath, '.zip') + '_extracted';
  const targetFull = resolveSafePath(folder);
  fs.mkdirSync(targetFull, { recursive: true });

  const zip = new AdmZip(zipFull);
  zip.extractAllTo(targetFull, true);

  addHistoryLog({
    category: 'file',
    action: `Extracted ZIP: ${zipRelPath}`,
    detail: `Extracted to ${folder}/`,
    status: 'success',
  });

  return { extractedTo: folder, entryCount: zip.getEntries().length };
}

export function findWorkspaceFiles(query: string, extFilter?: string): WorkspaceEntry[] {
  const entries = listWorkspaceEntries();
  const q = query.trim().toLowerCase();
  const extNorm = extFilter ? `.${extFilter.replace(/^\./, '').toLowerCase()}` : '';
  return entries.filter((entry) => {
    if (extNorm && entry.ext.toLowerCase() !== extNorm) return false;
    if (!q) return true;
    return (
      entry.name.toLowerCase().includes(q) || entry.relPath.toLowerCase().includes(q)
    );
  });
}

function escapeXml(val: string): string {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(val: string): string {
  return String(val)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function indexToColLetters(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function parseXlsxRows(filePath: string): string[][] {
  const zip = new AdmZip(filePath);
  const sharedStrings: string[] = [];
  const ssEntry = zip.getEntry('xl/sharedStrings.xml');
  if (ssEntry) {
    const xml = ssEntry.getData().toString('utf-8');
    const siMatches = xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      const textParts = Array.from(m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((tp) =>
        unescapeXml(tp[1])
      );
      sharedStrings.push(textParts.join(''));
    }
  }

  const sheetEntry =
    zip.getEntry('xl/worksheets/sheet1.xml') ||
    zip.getEntries().find((e) => e.entryName.startsWith('xl/worksheets/sheet') && e.entryName.endsWith('.xml'));
  if (!sheetEntry) {
    throw new Error('No worksheet found inside XLSX file.');
  }

  const sheetXml = sheetEntry.getData().toString('utf-8');
  const rows: string[][] = [];
  const rowMatches = sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g);
  for (const rm of rowMatches) {
    const rowCells: string[] = [];
    const cellMatches = rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g);
    for (const cm of cellMatches) {
      const attrs = cm[1];
      const inner = cm[2];
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1].toUpperCase()) : rowCells.length;
      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const cellType = typeMatch ? typeMatch[1] : '';
      let val = '';
      if (cellType === 'inlineStr') {
        const tMatch = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
        val = tMatch ? unescapeXml(tMatch[1]) : '';
      } else {
        const vMatch = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const rawVal = vMatch ? unescapeXml(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = Number(rawVal);
          val = Number.isInteger(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : rawVal;
        } else {
          val = rawVal;
        }
      }
      while (rowCells.length <= colIdx) rowCells.push('');
      rowCells[colIdx] = val;
    }
    rows.push(rowCells);
  }
  return rows;
}

export function buildXlsxBuffer(rows: string[][], sheetName = 'ELIS Sheet'): Buffer {
  const zip = new AdmZip();
  const safeSheet = escapeXml(sheetName.slice(0, 31) || 'Sheet1');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${safeSheet}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;

  const rowXmlList = rows.map((cols, rIdx) => {
    const cellsXml = cols
      .map((val, cIdx) => {
        const ref = `${indexToColLetters(cIdx)}${rIdx + 1}`;
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(val ?? '')}</t></is></c>`;
      })
      .join('');
    return `<row r="${rIdx + 1}">${cellsXml}</row>`;
  });

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmlList.join('')}</sheetData>
</worksheet>`;

  zip.addFile('[Content_Types].xml', Buffer.from(contentTypesXml, 'utf-8'));
  zip.addFile('_rels/.rels', Buffer.from(rootRelsXml, 'utf-8'));
  zip.addFile('xl/workbook.xml', Buffer.from(workbookXml, 'utf-8'));
  zip.addFile('xl/_rels/workbook.xml.rels', Buffer.from(workbookRelsXml, 'utf-8'));
  zip.addFile('xl/worksheets/sheet1.xml', Buffer.from(sheetXml, 'utf-8'));

  return zip.toBuffer();
}

export type FileConvertTarget = 'xlsx' | 'csv' | 'txt' | 'json';

function csvEscapeCell(val: string): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function convertWorkspaceFile(
  relPath: string,
  targetFormat: FileConvertTarget,
  outputRelPath?: string
): {
  sourceRelPath: string;
  outputRelPath: string;
  targetFormat: FileConvertTarget;
  rowCount: number;
  size: number;
} {
  const srcFull = resolveSafePath(relPath);
  if (!fs.existsSync(srcFull) || fs.statSync(srcFull).isDirectory()) {
    throw new Error('Source file not found in workspace.');
  }

  const ext = path.extname(srcFull).toLowerCase();
  let rows: string[][] = [];

  if (ext === '.xlsx') {
    rows = parseXlsxRows(srcFull);
  } else if (ext === '.json') {
    const parsed = JSON.parse(fs.readFileSync(srcFull, 'utf-8')) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object' && parsed[0] !== null) {
      const keys = Array.from(
        parsed.reduce((set: Set<string>, item: unknown) => {
          if (item && typeof item === 'object') {
            Object.keys(item as Record<string, unknown>).forEach((k) => set.add(k));
          }
          return set;
        }, new Set<string>())
      );
      rows.push(keys);
      for (const item of parsed) {
        const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        rows.push(keys.map((k) => String(rec[k] ?? '')));
      }
    } else if (Array.isArray(parsed)) {
      rows = parsed.map((r) => (Array.isArray(r) ? r.map((v) => String(v ?? '')) : [String(r ?? '')]));
    } else {
      rows = Object.entries((parsed as Record<string, unknown>) || {}).map(([k, v]) => [k, String(v ?? '')]);
    }
  } else if (ext === '.csv' || ext === '.tsv') {
    const raw = fs.readFileSync(srcFull, 'utf-8').replace(/^\uFEFF/, '');
    rows = parseCsvSync(raw, {
      columns: false,
      skip_empty_lines: true,
      relax_column_count: true,
      relax_quotes: true,
      delimiter: ext === '.tsv' ? '\t' : ',',
      trim: true,
    }) as string[][];
  } else {
    // Plain text / log / lines -> smart delimiter split (tab, comma, pipe, or single column)
    const raw = fs.readFileSync(srcFull, 'utf-8').replace(/^\uFEFF/, '');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    rows = lines.map((line) => {
      if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
      if (line.includes(',')) return line.split(',').map((c) => c.trim());
      if (line.includes('|')) return line.split('|').map((c) => c.trim());
      return [line.trim()];
    });
  }

  const baseWithoutExt = relPath.replace(/\.[^/.]+$/, '');
  const cleanOutRel =
    outputRelPath?.trim().replace(/^[/\\]+/, '') || `${baseWithoutExt}.${targetFormat}`;
  const outFull = resolveSafePath(cleanOutRel);
  fs.mkdirSync(path.dirname(outFull), { recursive: true });

  if (targetFormat === 'xlsx') {
    const buf = buildXlsxBuffer(rows, path.basename(baseWithoutExt));
    fs.writeFileSync(outFull, buf);
  } else if (targetFormat === 'csv') {
    const csvBody = rows.map((r) => r.map(csvEscapeCell).join(',')).join('\n') + '\n';
    fs.writeFileSync(outFull, '\uFEFF' + csvBody, 'utf-8');
  } else if (targetFormat === 'txt') {
    const txtBody = rows.map((r) => r.join('\t')).join('\n') + '\n';
    fs.writeFileSync(outFull, txtBody, 'utf-8');
  } else {
    let jsonPayload: unknown = rows;
    if (rows.length > 1) {
      const headers = rows[0].map((h, i) => h.trim() || `col_${i + 1}`);
      jsonPayload = rows.slice(1).map((r) => {
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => {
          obj[h] = r[i] ?? '';
        });
        return obj;
      });
    }
    fs.writeFileSync(outFull, JSON.stringify(jsonPayload, null, 2), 'utf-8');
  }

  const outSize = fs.statSync(outFull).size;
  addHistoryLog({
    category: 'file',
    action: `Converted File: ${relPath} -> ${cleanOutRel}`,
    detail: `Format: ${targetFormat.toUpperCase()} (${rows.length} rows, ${outSize} bytes)`,
    status: 'success',
  });

  return {
    sourceRelPath: relPath,
    outputRelPath: cleanOutRel,
    targetFormat,
    rowCount: rows.length,
    size: outSize,
  };
}

export async function runWorkspacePythonBot(
  relPath: string,
  args: string[] = []
): Promise<{
  relPath: string;
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const full = resolveSafePath(relPath);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    throw new Error(`Python script "${relPath}" not found in workspace.`);
  }
  if (path.extname(full).toLowerCase() !== '.py') {
    throw new Error('Only .py Python scripts can be executed.');
  }

  const pythonBin = process.platform === 'win32' ? 'python' : 'python3';
  const cleanArgs = args.map((a) => String(a)).slice(0, 12);

  try {
    const { stdout, stderr } = await execFileAsync(pythonBin, [full, ...cleanArgs], {
      cwd: WORKSPACE_ROOT,
      timeout: 15000,
      maxBuffer: 512 * 1024,
      windowsHide: true,
    });
    addHistoryLog({
      category: 'system',
      action: `Python Bot Completed: ${relPath}`,
      detail: (stdout || stderr || 'Exited with code 0').slice(0, 140),
      status: 'success',
    });
    return {
      relPath,
      exitCode: 0,
      stdout: String(stdout || '').slice(0, 8000),
      stderr: String(stderr || '').slice(0, 4000),
    };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    const stdout = String(e.stdout || '').slice(0, 8000);
    const stderr = String(e.stderr || e.message || 'Python execution failed').slice(0, 4000);
    addHistoryLog({
      category: 'system',
      action: `Python Bot Finished (${e.code ?? 1}): ${relPath}`,
      detail: stderr.slice(0, 140),
      status: 'warning',
    });
    return {
      relPath,
      exitCode: typeof e.code === 'number' ? e.code : 1,
      stdout,
      stderr,
    };
  }
}
