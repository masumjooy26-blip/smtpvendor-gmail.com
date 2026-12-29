import {
  type Content,
  type FunctionDeclaration,
  GoogleGenAI,
  type Part,
  ThinkingLevel,
  Type,
} from '@google/genai';
import fs from 'fs';
import {
  parseAndImportBulkAccountsText,
  runAccountVerificationPipeline,
} from './accountSecurity.ts';
import type { ResolvedAuthContext } from './auth.ts';
import {
  addBusinessSale,
  getBusinessSnapshot,
  recordBusinessPayment,
} from './business.ts';
import { resolveApprovalDecision } from './executor.ts';
import { createCustomSheet, listCustomSheetsSummary } from './sheets.ts';
import { auditSmtpCsv, generateFullSmtpHealthReport, probeSmtpPort } from './smtp.ts';
import {
  addAiMemoryNote,
  addHistoryLog,
  addPendingApproval,
  addReport,
  type AppModuleTab,
  type ChatMessageRecord,
  type ExecutedToolTrace,
  loadState,
  type PendingApproval,
} from './store.ts';
import { getSystemSnapshot, dispatchToWindowsBridge } from './system.ts';
import {
  createWorkerAccount,
  getWorkersSnapshot,
  updateWorkerAccount,
} from './workers.ts';
import {
  analyzeWorkspaceFile,
  convertWorkspaceFile,
  copyOrMoveFile,
  createBackupSnapshot,
  createFolder,
  createZipArchive,
  extractZipArchive,
  type FileConvertTarget,
  findWorkspaceFiles,
  listWorkspaceEntries,
  renameWorkspaceFile,
  resolveSafePath,
  restoreBackupSnapshot,
  scanWorkspaceOptimization,
} from './workspace.ts';

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not set yet. Paste your key from https://aistudio.google.com/apikey inside your .env file and restart ELIS.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getTtsClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not set yet. Paste your key inside your .env file and restart ELIS.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const ELIS_TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_system_status',
    description: 'Get live CPU, RAM, disk space, hostname, uptime, and top running processes.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'list_workspace_files',
    description: 'List all files and folders currently inside the ELIS workspace.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'scan_duplicates_and_clutter',
    description: 'Run SHA-256 duplicate file detection, unnecessary/temp file scan, and disk category breakdown.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'analyze_workspace_file',
    description: 'Inspect and parse a specific file (CSV, TXT, LOG, JSON, ZIP, etc.) in the workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        relPath: { type: Type.STRING, description: 'Relative path of the file in workspace' },
      },
      required: ['relPath'],
    },
  },
  {
    name: 'create_folder',
    description: 'Create a new folder inside the ELIS workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        folderPath: { type: Type.STRING, description: 'Relative folder path to create' },
      },
      required: ['folderPath'],
    },
  },
  {
    name: 'rename_file',
    description: 'Safely rename a file in the workspace (takes an automatic backup before renaming).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        relPath: { type: Type.STRING, description: 'Current relative path of the file' },
        newName: { type: Type.STRING, description: 'New filename (basename)' },
      },
      required: ['relPath', 'newName'],
    },
  },
  {
    name: 'copy_or_move_file',
    description: 'Copy or move a workspace file into a target folder (auto-backups before moving).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        srcRel: { type: Type.STRING, description: 'Source file relative path' },
        destFolderRel: { type: Type.STRING, description: 'Destination folder path (empty string for root)' },
        mode: { type: Type.STRING, description: 'Either "copy" or "move"' },
      },
      required: ['srcRel', 'destFolderRel', 'mode'],
    },
  },
  {
    name: 'compress_files_to_zip',
    description: 'Compress one or more workspace files into a ZIP archive.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        paths: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'List of relative file paths' },
        zipName: { type: Type.STRING, description: 'Output ZIP filename' },
      },
      required: ['paths', 'zipName'],
    },
  },
  {
    name: 'extract_zip_archive',
    description: 'Extract a ZIP archive in the workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        zipRelPath: { type: Type.STRING, description: 'Relative path to ZIP file' },
        targetFolderRel: { type: Type.STRING, description: 'Optional destination folder' },
      },
      required: ['zipRelPath'],
    },
  },
  {
    name: 'backup_files',
    description: 'Create a snapshot backup of specific workspace files (or all CSVs if omitted).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        paths: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Relative paths to backup' },
        reason: { type: Type.STRING, description: 'Reason for backup' },
      },
    },
  },
  {
    name: 'restore_backup',
    description: 'Restore files from a previously saved backup ID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        backupId: { type: Type.STRING, description: 'Backup snapshot ID (e.g., bak_...)' },
      },
      required: ['backupId'],
    },
  },
  {
    name: 'probe_gmail_smtp',
    description: 'Probe TCP/TLS reachability and latency of an SMTP host (default smtp.gmail.com) on ports 587, 465, 25.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        host: { type: Type.STRING, description: 'SMTP host (default smtp.gmail.com)' },
        ports: { type: Type.ARRAY, items: { type: Type.NUMBER }, description: 'Ports to test' },
      },
    },
  },
  {
    name: 'audit_smtp_csv',
    description: 'Audit a workspace CSV file for email syntax, live DNS MX records, duplicate accounts, and App Password status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        workspaceRelPath: { type: Type.STRING, description: 'Relative path to CSV file in workspace' },
      },
      required: ['workspaceRelPath'],
    },
  },
  {
    name: 'generate_report',
    description: 'Generate and save a System Health Report, File Optimization Report, or SMTP Health Report.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reportType: {
          type: Type.STRING,
          description: 'One of: "system_health", "file_optimization", "smtp_health"',
        },
      },
      required: ['reportType'],
    },
  },
  {
    name: 'queue_approval_action',
    description:
      'Queue a sensitive/destructive action for user approval: pc_power (shutdown/restart/sleep), app_control (open/close app), file_delete, file_deduplicate, file_organize, or smtp_security_nav.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        actionType: { type: Type.STRING, description: 'pc_power | app_control | file_delete | file_deduplicate | file_organize | smtp_security_nav' },
        title: { type: Type.STRING, description: 'Short English title' },
        titleBn: { type: Type.STRING, description: 'Short Bengali title' },
        description: { type: Type.STRING, description: 'Detailed English explanation' },
        descriptionBn: { type: Type.STRING, description: 'Detailed Bengali explanation' },
        risk: { type: Type.STRING, description: 'low | medium | high' },
        paths: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Affected file paths if file_delete or file_deduplicate' },
        target: { type: Type.STRING, description: 'Power mode (shutdown/restart/sleep) or app name if applicable' },
      },
      required: ['actionType', 'title', 'titleBn', 'description', 'descriptionBn', 'risk'],
    },
  },
  {
    name: 'resolve_pending_approval',
    description: 'Approve or reject a pending approval item when the user explicitly confirms or cancels in chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        approvalId: { type: Type.STRING, description: 'Approval ID (or "latest" for the most recent pending approval)' },
        decision: { type: Type.STRING, description: '"approve" or "reject"' },
      },
      required: ['approvalId', 'decision'],
    },
  },
  {
    name: 'remember_important_fact',
    description:
      'Permanently save a user rule, preference, business note, client info, or instruction so ELIS never forgets it across sessions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        note: { type: Type.STRING, description: 'Concise fact or user instruction to remember permanently' },
      },
      required: ['note'],
    },
  },
  {
    name: 'navigate_app_tab',
    description:
      'Switch the active screen/tab in the dashboard UI (overview, desktop, files, smtp, accounts, sender, business, workers, mesh, reports).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tab: {
          type: Type.STRING,
          description: 'One of: overview, desktop, files, smtp, accounts, sender, business, workers, mesh, reports',
        },
      },
      required: ['tab'],
    },
  },
  {
    name: 'get_accounts_excel_report',
    description:
      'Get the live Excel health report breakdown of all tracked Gmail accounts (GOOD, WRONG 2FA CODE, WRONG PASSWORD, PHONE VERIFICATION, 28 DAYS AGO PASSWORD, NOT FOUND, etc.) and filter matching rows.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        search: { type: Type.STRING, description: 'Optional email/status filter query' },
        statusFilter: { type: Type.STRING, description: 'Optional exact Excel status label (e.g. GOOD (2FA OK), WRONG 2FA CODE)' },
      },
    },
  },
  {
    name: 'import_gmail_accounts_text',
    description: 'Import pasted Gmail lines (email,password,recovery,2fa) directly into the Accounts Excel dashboard.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        rawText: { type: Type.STRING, description: 'Multiline email/password/recovery/2fa data' },
      },
      required: ['rawText'],
    },
  },
  {
    name: 'check_gmail_accounts_live',
    description:
      'Run live automated Google Sign-In/PW/2FA check on specified emails or up to 10 accounts from the roster.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emails: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Optional list of specific email addresses to check; omit to check top untested accounts',
        },
        limit: { type: Type.NUMBER, description: 'Max accounts to check in this run (1 to 10, default 5)' },
      },
    },
  },
  {
    name: 'create_worker_sheet_link',
    description:
      'Create a password-protected shareable Custom Worker Excel Sheet link (1 Link = 1 Sheet) populated with matching Gmail accounts or blank.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Sheet title (e.g., Today Worker Sheet)' },
        password: { type: Type.STRING, description: 'Password for worker unlock (min 3 chars)' },
        statusFilter: { type: Type.STRING, description: 'Optional filter: "all", "good", "bad", "untested", or blank for empty sheet' },
        allowEdit: { type: Type.BOOLEAN, description: 'Whether worker can edit cells (default true)' },
        allowCheck: { type: Type.BOOLEAN, description: 'Whether worker can run live Gmail check (default true)' },
      },
      required: ['title', 'password'],
    },
  },
  {
    name: 'get_business_hisab_report',
    description:
      'Get the live Business Hisab (Sell, Paid, Due / পামু-বাকি) totals in BDT & USD and recent client entries.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        clientSearch: { type: Type.STRING, description: 'Optional client name to filter' },
      },
    },
  },
  {
    name: 'record_business_hisab_sale',
    description: 'Record a new client sale entry in Business Hisab ledger.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        clientName: { type: Type.STRING, description: 'Client name' },
        itemName: { type: Type.STRING, description: 'Product/service sold (e.g., 2026 Gmail Accounts)' },
        quantity: { type: Type.NUMBER, description: 'Quantity sold (default 1)' },
        unitPrice: { type: Type.NUMBER, description: 'Unit price' },
        totalAmount: { type: Type.NUMBER, description: 'Optional explicit total amount' },
        paidAmount: { type: Type.NUMBER, description: 'Amount paid so far (default 0)' },
        currency: { type: Type.STRING, description: 'BDT or USD (default BDT)' },
        paymentMethod: { type: Type.STRING, description: 'bKash, Nagad, Rocket, Cash, Bank, Binance, USDT' },
        notes: { type: Type.STRING, description: 'Optional notes' },
      },
      required: ['clientName', 'itemName'],
    },
  },
  {
    name: 'record_business_hisab_payment',
    description: 'Record a client due/partial payment received for an existing unpaid sale.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        clientName: { type: Type.STRING, description: 'Client name to match unpaid entry' },
        saleId: { type: Type.STRING, description: 'Optional exact sale ID' },
        amount: { type: Type.NUMBER, description: 'Payment amount received' },
        method: { type: Type.STRING, description: 'Payment method (bKash, Cash, Bank, etc.)' },
        note: { type: Type.STRING, description: 'Optional payment note' },
      },
      required: ['amount'],
    },
  },
  {
    name: 'manage_worker_access',
    description:
      'List all Worker accounts and their activity, create a new Worker ID, or enable/suspend an existing worker (Master Admin only).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: 'One of: list, create, suspend, enable' },
        name: { type: Type.STRING, description: 'Worker display name (for create)' },
        username: { type: Type.STRING, description: 'Worker login username (for create/suspend/enable)' },
        password: { type: Type.STRING, description: 'Worker login passcode (for create)' },
        allowedTabs: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Allowed tabs for worker (e.g. ["accounts", "sender"])',
        },
        dailySendLimit: { type: Type.NUMBER, description: 'Daily SMTP send cap (default 250)' },
      },
      required: ['action'],
    },
  },
  {
    name: 'find_files',
    description:
      'Find files by name or extension inside ELIS Workspace AND on the user Windows laptop (Desktop, Documents, Downloads, target folder) via Windows Bridge when connected.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Filename or keyword to search (empty string for all)' },
        ext: { type: Type.STRING, description: 'Optional file extension filter like .csv, .xlsx, .txt, .py' },
        scope: { type: Type.STRING, description: '"both" (default), "workspace", or "laptop"' },
      },
    },
  },
  {
    name: 'convert_file_format',
    description:
      'Convert a workspace file between Excel (.xlsx), CSV (.csv), Text (.txt), and JSON (.json). Saves the converted output in ELIS Workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        relPath: { type: Type.STRING, description: 'Source file relative path in ELIS workspace' },
        targetFormat: { type: Type.STRING, description: 'Target format: xlsx, csv, txt, or json' },
        outputRelPath: { type: Type.STRING, description: 'Optional custom output relative path' },
      },
      required: ['relPath', 'targetFormat'],
    },
  },
  {
    name: 'open_laptop_file',
    description:
      'Queue approval to open a file or folder directly on the user Windows laptop using the Windows Bridge (os.startfile).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Full Windows path or laptop file path returned by find_files' },
      },
      required: ['path'],
    },
  },
  {
    name: 'run_python_bot',
    description:
      'Queue approval to execute a Python (.py) bot script either in ELIS Workspace or on the user Windows laptop via Windows Bridge.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Workspace relative path (e.g. bot.py) or full Windows path' },
        location: { type: Type.STRING, description: '"workspace" (default) or "laptop"' },
        args: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional CLI arguments' },
        background: { type: Type.BOOLEAN, description: 'Run detached in background on laptop (default false)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'run_pc_command',
    description:
      'Queue approval to run a safe allowlisted system/CMD command on the user laptop via Windows Bridge (dir, whoami, ipconfig, systeminfo, tasklist, where, ping, netstat, python, pip, node, git).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: { type: Type.STRING, description: 'Command keyword from safe list' },
        args: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional command arguments' },
      },
      required: ['command'],
    },
  },
];

const VALID_NAV_TABS = new Set<AppModuleTab | 'workers'>([
  'overview',
  'desktop',
  'files',
  'smtp',
  'accounts',
  'sender',
  'business',
  'workers',
  'mesh',
  'reports',
]);

async function executeElisTool(
  name: string,
  args: Record<string, unknown>,
  operatorAuth?: ResolvedAuthContext
): Promise<{
  output: Record<string, unknown>;
  summary: string;
  approvalQueued?: PendingApproval;
  navigateToTab?: AppModuleTab | 'workers';
}> {
  const isMaster = !operatorAuth || operatorAuth.role === 'master';
  const hasTab = (tab: AppModuleTab | 'workers') =>
    isMaster || (tab !== 'workers' && Boolean(operatorAuth?.permissions?.allowedTabs?.includes(tab)));
  switch (name) {
    case 'get_system_status': {
      const sys = getSystemSnapshot();
      return {
        output: {
          hostname: sys.hostname,
          platform: sys.platform,
          cpuCores: sys.cpuCores,
          cpuLoadPercent: sys.cpuUsageEstimatePercent,
          memoryUsedPercent: sys.memory.usedPercent,
          memoryUsedBytes: sys.memory.usedBytes,
          memoryTotalBytes: sys.memory.totalBytes,
          diskUsedPercent: sys.disk.usedPercent,
          diskFreeBytes: sys.disk.freeBytes,
          uptimeSeconds: sys.uptimeSeconds,
          topProcesses: sys.processes.slice(0, 6),
        },
        summary: `CPU ${sys.cpuUsageEstimatePercent}% · RAM ${sys.memory.usedPercent}% · Disk ${sys.disk.usedPercent}%`,
      };
    }
    case 'list_workspace_files': {
      const entries = listWorkspaceEntries();
      return {
        output: {
          count: entries.length,
          entries: entries.map((e) => ({
            relPath: e.relPath,
            isDir: e.isDir,
            size: e.size,
            ext: e.ext,
          })),
        },
        summary: `${entries.length} workspace item(s) listed`,
      };
    }
    case 'scan_duplicates_and_clutter': {
      const scan = scanWorkspaceOptimization();
      addHistoryLog({
        category: 'file',
        action: 'Agentic Duplicate & Clutter Scan',
        detail: `${scan.duplicateGroups.length} duplicate group(s), ${scan.unnecessaryFiles.length} temp/log`,
        status: 'success',
      });
      return {
        output: {
          totalFiles: scan.totalFiles,
          totalBytes: scan.totalBytes,
          duplicateGroups: scan.duplicateGroups,
          potentialDuplicateSavingsBytes: scan.potentialDuplicateSavingsBytes,
          unnecessaryFiles: scan.unnecessaryFiles.map((f) => ({ relPath: f.relPath, size: f.size })),
          categoryBreakdown: scan.categoryBreakdown,
        },
        summary: `${scan.duplicateGroups.length} duplicate group(s) · ${scan.unnecessaryFiles.length} temp/log`,
      };
    }
    case 'analyze_workspace_file': {
      const relPath = String(args.relPath || '');
      const parsed = analyzeWorkspaceFile(relPath);
      return {
        output: parsed,
        summary: `Inspected ${relPath} (${parsed.type})`,
      };
    }
    case 'create_folder': {
      const folderPath = String(args.folderPath || '').trim();
      const created = createFolder(folderPath);
      return {
        output: { created },
        summary: `Created folder ${created}/`,
      };
    }
    case 'rename_file': {
      const relPath = String(args.relPath || '');
      const newName = String(args.newName || '');
      const res = renameWorkspaceFile(relPath, newName);
      return {
        output: res,
        summary: `Renamed ${res.oldPath} -> ${res.newPath} (backup ${res.backupId})`,
      };
    }
    case 'copy_or_move_file': {
      const srcRel = String(args.srcRel || '');
      const destFolderRel = String(args.destFolderRel || '');
      const mode = args.mode === 'move' ? 'move' : 'copy';
      const res = copyOrMoveFile(srcRel, destFolderRel, mode);
      return {
        output: res,
        summary: `${mode === 'move' ? 'Moved' : 'Copied'} ${srcRel} -> ${res.destRel}`,
      };
    }
    case 'compress_files_to_zip': {
      const paths = Array.isArray(args.paths) ? args.paths.map(String) : [];
      const zipName = String(args.zipName || `elis_bundle_${Date.now()}.zip`);
      const res = createZipArchive(paths, zipName);
      return {
        output: res,
        summary: `Created ${res.zipPath} (${res.added} files)`,
      };
    }
    case 'extract_zip_archive': {
      const zipRelPath = String(args.zipRelPath || '');
      const targetFolderRel = args.targetFolderRel ? String(args.targetFolderRel) : undefined;
      const res = extractZipArchive(zipRelPath, targetFolderRel);
      return {
        output: res,
        summary: `Extracted ${zipRelPath} -> ${res.extractedTo}/`,
      };
    }
    case 'backup_files': {
      let paths = Array.isArray(args.paths) ? args.paths.map(String) : [];
      if (paths.length === 0) {
        paths = listWorkspaceEntries()
          .filter((e) => !e.isDir)
          .map((e) => e.relPath);
      }
      const reason = String(args.reason || 'Agentic snapshot backup');
      const rec = createBackupSnapshot(paths, reason);
      return {
        output: { backupId: rec.id, fileCount: rec.fileCount, totalBytes: rec.totalBytes },
        summary: `Backup ${rec.id} (${rec.fileCount} files)`,
      };
    }
    case 'restore_backup': {
      const backupId = String(args.backupId || '');
      const res = restoreBackupSnapshot(backupId);
      return {
        output: { restored: res.restored, backupId },
        summary: `Restored ${res.restored} files from ${backupId}`,
      };
    }
    case 'probe_gmail_smtp': {
      const host = String(args.host || 'smtp.gmail.com');
      const ports = Array.isArray(args.ports)
        ? args.ports.map((p) => Number(p)).filter((p) => p > 0 && p < 65536)
        : [587, 465, 25];
      const results = await Promise.all(ports.map((p) => probeSmtpPort(host, p)));
      addHistoryLog({
        category: 'smtp',
        action: `Agentic SMTP Probe: ${host}`,
        detail: results.map((r) => `${r.port}:${r.reachable ? 'OPEN' : 'BLOCKED'}(${r.latencyMs}ms)`).join(' · '),
        status: results.some((r) => r.reachable) ? 'success' : 'warning',
      });
      return {
        output: { host, results },
        summary: results.map((r) => `${r.port}:${r.reachable ? 'OPEN' : 'BLOCKED'}`).join(' · '),
      };
    }
    case 'audit_smtp_csv': {
      const relPath = String(args.workspaceRelPath || 'gmail_smtp_accounts.csv');
      const full = resolveSafePath(relPath);
      if (!fs.existsSync(full)) {
        return {
          output: { error: `CSV file "${relPath}" not found in workspace.` },
          summary: `CSV not found: ${relPath}`,
        };
      }
      const raw = fs.readFileSync(full, 'utf-8');
      const audit = await auditSmtpCsv(raw, relPath);
      return {
        output: { summary: audit.summary, rows: audit.rows, reportId: audit.report.id },
        summary: `${relPath}: ${audit.summary.healthyCount}/${audit.summary.total} healthy`,
      };
    }
    case 'generate_report': {
      const reportType = String(args.reportType || 'system_health');
      if (reportType === 'smtp_health') {
        const res = await generateFullSmtpHealthReport({ host: 'smtp.gmail.com' });
        const repId = res.report.id;
        const repTitle = 'title' in res.report ? (res.report as any).title : 'SMTP Health Report';
        const repSummary = 'summary' in res.report ? (res.report as any).summary : 'Generated successfully';
        return {
          output: { reportId: repId, title: repTitle, summary: repSummary },
          summary: `Report ${repTitle}`,
        };
      }
      if (reportType === 'file_optimization') {
        const scan = scanWorkspaceOptimization();
        const markdown = [
          '# File Optimization Report',
          `Generated: ${new Date().toISOString()}`,
          `- Total Files: ${scan.totalFiles}`,
          `- Duplicate Groups: ${scan.duplicateGroups.length}`,
          `- Reclaimable: ${(scan.potentialDuplicateSavingsBytes / 1024).toFixed(1)} KB`,
          `- Temp/Log Files: ${scan.unnecessaryFiles.length}`,
        ].join('\n');
        const rep = addReport({
          type: 'file_optimization',
          title: 'File Optimization & Duplicate Audit',
          summary: `${scan.totalFiles} files · ${scan.duplicateGroups.length} duplicate group(s)`,
          metrics: [
            { label: 'Total Files', value: String(scan.totalFiles) },
            { label: 'Duplicates', value: String(scan.duplicateGroups.length) },
          ],
          markdown,
        });
        return {
          output: { reportId: rep.id, title: rep.title, summary: rep.summary },
          summary: `Report ${rep.title}`,
        };
      }
      const sys = getSystemSnapshot();
      const rep = addReport({
        type: 'system_health',
        title: `PC System Health (${sys.hostname})`,
        summary: `CPU ${sys.cpuUsageEstimatePercent}% · RAM ${sys.memory.usedPercent}% · Disk ${sys.disk.usedPercent}%`,
        metrics: [
          { label: 'CPU', value: `${sys.cpuUsageEstimatePercent}%` },
          { label: 'RAM', value: `${sys.memory.usedPercent}%` },
        ],
        markdown: `# PC System Health\nCPU: ${sys.cpuUsageEstimatePercent}%\nRAM: ${sys.memory.usedPercent}%\nDisk: ${sys.disk.usedPercent}%`,
      });
      return {
        output: { reportId: rep.id, title: rep.title, summary: rep.summary },
        summary: `Report ${rep.title}`,
      };
    }
    case 'queue_approval_action': {
      const actionType = String(args.actionType || 'app_control') as
        | 'pc_power'
        | 'app_control'
        | 'file_delete'
        | 'file_deduplicate'
        | 'file_organize'
        | 'smtp_security_nav';
      const paths = Array.isArray(args.paths) ? args.paths.map(String) : [];
      const payload: Record<string, unknown> = {};
      if (paths.length > 0) payload.paths = paths;
      if (args.target) {
        if (actionType === 'pc_power') payload.mode = String(args.target);
        else payload.target = String(args.target);
      }
      const approval = addPendingApproval({
        actionType,
        title: String(args.title || 'Pending Action'),
        titleBn: String(args.titleBn || args.title || 'অপেক্ষমাণ কাজ'),
        description: String(args.description || ''),
        descriptionBn: String(args.descriptionBn || args.description || ''),
        risk: (args.risk as 'low' | 'medium' | 'high') || 'medium',
        payload,
        backupRequired:
          actionType === 'file_delete' ||
          actionType === 'file_deduplicate' ||
          actionType === 'file_organize',
      });
      return {
        output: { queued: true, approval },
        summary: `Queued approval: ${approval.title}`,
        approvalQueued: approval,
      };
    }
    case 'resolve_pending_approval': {
      if (!hasTab('reports')) {
        return { output: { error: 'Permission denied for approvals.' }, summary: 'Permission denied' };
      }
      const state = loadState();
      const targetId =
        args.approvalId === 'latest' || !args.approvalId
          ? state.approvals.find((a) => a.status === 'pending')?.id
          : String(args.approvalId);
      if (!targetId) {
        return {
          output: { error: 'No pending approval found to resolve.' },
          summary: 'No pending approval found',
        };
      }
      const decision = args.decision === 'reject' ? 'reject' : 'approve';
      const res = await resolveApprovalDecision(targetId, decision);
      return {
        output: res,
        summary: `${decision === 'approve' ? 'Approved' : 'Rejected'}: ${res.approval.title}`,
      };
    }
    case 'remember_important_fact': {
      const note = String(args.note || '').trim();
      const notes = addAiMemoryNote(note);
      return {
        output: { saved: true, totalMemoryNotes: notes.length, note },
        summary: `Saved to permanent AI memory (${notes.length} notes)`,
      };
    }
    case 'navigate_app_tab': {
      const rawTab = String(args.tab || 'overview').trim().toLowerCase() as AppModuleTab | 'workers';
      if (!VALID_NAV_TABS.has(rawTab)) {
        return { output: { error: `Unknown tab: ${rawTab}` }, summary: `Unknown tab ${rawTab}` };
      }
      if (!hasTab(rawTab)) {
        return {
          output: { error: `Access to "${rawTab}" is not enabled for your role.` },
          summary: `Access denied: ${rawTab}`,
        };
      }
      return {
        output: { navigatedTo: rawTab },
        summary: `Opened ${rawTab} tab`,
        navigateToTab: rawTab,
      };
    }
    case 'get_accounts_excel_report': {
      if (!hasTab('accounts')) {
        return { output: { error: 'Permission denied for accounts tab.' }, summary: 'Permission denied' };
      }
      const state = loadState();
      const search = String(args.search || '').trim().toLowerCase();
      const statusFilter = String(args.statusFilter || '').trim().toUpperCase();
      const counts = new Map<string, number>();
      let goodCount = 0;
      let issueCount = 0;
      let untestedCount = 0;
      const normalized = state.accountProfiles.map((p) => {
        const label =
          p.shortStatus?.trim() ||
          (p.lastStatus === 'login_verified' || p.loginVerified
            ? p.twoFaVerified
              ? 'GOOD (2FA OK)'
              : 'GOOD (LOGIN OK)'
            : p.challengeFlag || p.lastStatus === 'challenge_required'
            ? 'CHALLENGE FLAG'
            : p.lastStatus === 'smtp_verified' || p.appPasswordVerified
            ? 'SMTP VERIFIED'
            : p.lastStatus === 'ready_for_login'
            ? 'LOGIN READY'
            : p.lastStatus === 'failed' || p.accountHealth === 'bad'
            ? 'FAILED'
            : 'UNTESTED');
        counts.set(label, (counts.get(label) || 0) + 1);
        const u = label.toUpperCase();
        if (u.startsWith('GOOD') || u.startsWith('2026') || u.includes('SMTP VERIFIED')) goodCount++;
        else if (u === 'UNTESTED' || u === 'LOGIN READY') untestedCount++;
        else issueCount++;
        return {
          email: p.email,
          recoveryEmail: p.recoveryEmail || '',
          status: label,
          notes: p.notes || p.lastDetail || '',
        };
      });
      const matching = normalized
        .filter((row) => {
          if (statusFilter && row.status.toUpperCase() !== statusFilter) return false;
          if (!search) return true;
          return (
            row.email.toLowerCase().includes(search) ||
            row.status.toLowerCase().includes(search) ||
            row.notes.toLowerCase().includes(search)
          );
        })
        .slice(0, 25);
      return {
        output: {
          total: state.accountProfiles.length,
          goodCount,
          issueCount,
          untestedCount,
          breakdown: Object.fromEntries(counts.entries()),
          matchingRows: matching,
        },
        summary: `Total ${state.accountProfiles.length} · Good ${goodCount} · Issues ${issueCount}`,
      };
    }
    case 'import_gmail_accounts_text': {
      if (!isMaster) {
        return { output: { error: 'Master Admin access required to import accounts.' }, summary: 'Master only' };
      }
      const rawText = String(args.rawText || '');
      const res = parseAndImportBulkAccountsText(rawText, 'ai_voice_import');
      return {
        output: {
          addedCount: res.addedCount,
          updatedCount: res.updatedCount,
          skippedCount: res.skippedCount,
          totalAccounts: res.profiles.length,
        },
        summary: `Imported +${res.addedCount} new, ${res.updatedCount} updated`,
        navigateToTab: 'accounts',
      };
    }
    case 'check_gmail_accounts_live': {
      if (!isMaster) {
        return { output: { error: 'Master Admin access required for live checking.' }, summary: 'Master only' };
      }
      const state = loadState();
      const requestedEmails = Array.isArray(args.emails)
        ? new Set(args.emails.map((e) => String(e).trim().toLowerCase()))
        : null;
      const limit = Math.min(10, Math.max(1, Math.floor(Number(args.limit) || 5)));
      const targets = requestedEmails && requestedEmails.size > 0
        ? state.accountProfiles.filter((p) => requestedEmails.has(p.email.toLowerCase()))
        : state.accountProfiles.filter((p) => !p.lastStatus || p.lastStatus === 'untested');
      const finalTargets = (targets.length > 0 ? targets : state.accountProfiles).slice(0, limit);
      if (finalTargets.length === 0) {
        return { output: { error: 'No accounts found in roster to check.' }, summary: 'No accounts' };
      }
      const checkRes = await runAccountVerificationPipeline({
        items: finalTargets.map((p) => ({
          id: p.id,
          smtpHost: p.smtpHost,
          smtpPort: p.smtpPort,
          challengeFlag: p.challengeFlag,
        })),
        checkMode: 'gmail_login',
        limit,
        delaySeconds: 0.2,
      });
      return {
        output: {
          checkedCount: checkRes.results.length,
          summary: checkRes.summary,
          results: checkRes.results.map((r) => ({
            email: r.email,
            stageLabel: r.stageLabel,
            detail: r.detail,
          })),
        },
        summary: `Checked ${checkRes.results.length} account(s)`,
        navigateToTab: 'accounts',
      };
    }
    case 'create_worker_sheet_link': {
      if (!isMaster) {
        return { output: { error: 'Master Admin access required to create worker sheet links.' }, summary: 'Master only' };
      }
      const title = String(args.title || 'Worker Sheet').trim();
      const password = String(args.password || '');
      const statusFilter = String(args.statusFilter || 'all').toLowerCase();
      const state = loadState();
      let source = state.accountProfiles;
      if (statusFilter === 'blank' || statusFilter === 'empty') {
        source = [];
      } else if (statusFilter === 'good') {
        source = source.filter(
          (p) => p.accountHealth === 'good' || p.lastStatus === 'login_verified' || (p.shortStatus || '').startsWith('GOOD')
        );
      } else if (statusFilter === 'bad' || statusFilter === 'issues') {
        source = source.filter((p) => p.accountHealth === 'bad' || p.lastStatus === 'failed' || Boolean(p.challengeFlag));
      } else if (statusFilter === 'untested') {
        source = source.filter((p) => !p.lastStatus || p.lastStatus === 'untested');
      }
      const sheet = createCustomSheet({
        title,
        password,
        allowEdit: args.allowEdit !== false,
        allowCheck: args.allowCheck !== false,
        createdBy: operatorAuth?.displayName || 'Master Admin',
        rows: source.map((p) => ({
          email: p.email,
          password: '',
          recoveryEmail: p.recoveryEmail || '',
          totpSecret: '',
          appPassword: '',
          status: p.shortStatus || '',
          notes: p.notes || p.lastDetail || '',
        })),
      });
      return {
        output: {
          sheetId: sheet.id,
          title: sheet.title,
          relativeShareLink: `/?sheet=${sheet.id}`,
          rowCount: sheet.rowCount,
        },
        summary: `Created Worker Sheet "${sheet.title}" (${sheet.rowCount} rows) → /?sheet=${sheet.id}`,
        navigateToTab: 'accounts',
      };
    }
    case 'get_business_hisab_report': {
      if (!hasTab('business')) {
        return { output: { error: 'Permission denied for Business Hisab.' }, summary: 'Permission denied' };
      }
      const snap = getBusinessSnapshot();
      const search = String(args.clientSearch || '').trim().toLowerCase();
      const matchingSales = (search
        ? snap.sales.filter(
            (s) =>
              s.clientName.toLowerCase().includes(search) ||
              s.itemName.toLowerCase().includes(search)
          )
        : snap.sales
      )
        .slice(0, 20)
        .map((s) => ({
          id: s.id,
          clientName: s.clientName,
          itemName: s.itemName,
          quantity: s.quantity,
          totalAmount: s.totalAmount,
          paidAmount: s.paidAmount,
          dueAmount: s.dueAmount,
          currency: s.currency,
          saleDate: s.saleDate,
        }));
      return {
        output: {
          ledgerName: snap.config.ledgerName,
          summary: snap.summary,
          recentEntries: matchingSales,
        },
        summary: `BDT Sell ${snap.summary.bdt.totalSell} · Paid ${snap.summary.bdt.totalPaid} · Due ${snap.summary.bdt.totalDue}`,
      };
    }
    case 'record_business_hisab_sale': {
      if (!hasTab('business')) {
        return { output: { error: 'Permission denied for Business Hisab.' }, summary: 'Permission denied' };
      }
      const res = addBusinessSale({
        clientName: String(args.clientName || ''),
        itemName: String(args.itemName || ''),
        quantity: args.quantity,
        unitPrice: args.unitPrice,
        totalAmount: args.totalAmount,
        paidAmount: args.paidAmount,
        currency: args.currency,
        paymentMethod: args.paymentMethod ? String(args.paymentMethod) : 'Cash',
        notes: args.notes ? String(args.notes) : undefined,
      });
      return {
        output: { sale: res.sale, summary: res.summary },
        summary: `Saved ${res.sale.clientName}: ${res.sale.currency} ${res.sale.totalAmount} (Due ${res.sale.dueAmount})`,
        navigateToTab: 'business',
      };
    }
    case 'record_business_hisab_payment': {
      if (!hasTab('business')) {
        return { output: { error: 'Permission denied for Business Hisab.' }, summary: 'Permission denied' };
      }
      const snap = getBusinessSnapshot();
      let saleId = String(args.saleId || '').trim();
      if (!saleId && args.clientName) {
        const q = String(args.clientName).trim().toLowerCase();
        const unpaid = snap.sales.find(
          (s) => s.clientName.toLowerCase().includes(q) && s.dueAmount > 0
        );
        if (unpaid) saleId = unpaid.id;
      }
      if (!saleId) {
        return {
          output: { error: 'No matching unpaid client sale found.' },
          summary: 'No matching unpaid client found',
        };
      }
      const res = recordBusinessPayment(saleId, {
        amount: args.amount,
        method: args.method ? String(args.method) : undefined,
        note: args.note ? String(args.note) : undefined,
      });
      return {
        output: { sale: res.sale, summary: res.summary },
        summary: `Payment recorded for ${res.sale.clientName} (New Due: ${res.sale.dueAmount})`,
        navigateToTab: 'business',
      };
    }
    case 'manage_worker_access': {
      if (!isMaster) {
        return {
          output: { error: 'Only Master Admin can view or control Worker accounts.' },
          summary: 'Master only',
        };
      }
      const action = String(args.action || 'list').toLowerCase();
      if (action === 'create') {
        const snap = createWorkerAccount({
          name: String(args.name || ''),
          username: String(args.username || ''),
          password: String(args.password || ''),
          permissions: {
            allowedTabs: Array.isArray(args.allowedTabs)
              ? (args.allowedTabs.map(String) as AppModuleTab[])
              : ['accounts', 'sender'],
            dailySendLimit: args.dailySendLimit !== undefined ? Number(args.dailySendLimit) : 250,
          },
        });
        return {
          output: { created: true, workerCount: snap.workers.length, workers: snap.workers },
          summary: `Created worker @${String(args.username || '').toLowerCase()}`,
          navigateToTab: 'workers',
        };
      }
      if (action === 'suspend' || action === 'enable') {
        const uname = String(args.username || '').trim().toLowerCase();
        const snap = getWorkersSnapshot();
        const target = snap.workers.find((w) => w.username.toLowerCase() === uname);
        if (!target) {
          return { output: { error: `Worker @${uname} not found.` }, summary: `Worker not found` };
        }
        const updated = updateWorkerAccount(target.id, { enabled: action === 'enable' });
        return {
          output: { updated: true, username: uname, enabled: action === 'enable', workers: updated.workers },
          summary: `${action === 'enable' ? 'Enabled' : 'Suspended'} @${uname}`,
        };
      }
      const snap = getWorkersSnapshot();
      return {
        output: { workers: snap.workers, recentActivity: snap.activity.slice(0, 10) },
        summary: `${snap.workers.length} worker account(s)`,
      };
    }
    case 'find_files': {
      if (!hasTab('files')) {
        return { output: { error: 'Permission denied for Files tab.' }, summary: 'Permission denied' };
      }
      const query = String(args.query || '').trim();
      const ext = args.ext ? String(args.ext).trim() : undefined;
      const scope = String(args.scope || 'both').toLowerCase();
      const workspaceMatches =
        scope === 'laptop' ? [] : findWorkspaceFiles(query, ext).slice(0, 30);

      let laptopMatches: unknown[] = [];
      let bridgeConnected = false;
      let bridgeNote = '';
      if (scope !== 'workspace' && isMaster) {
        const bridgeRes = await dispatchToWindowsBridge(
          { action: 'find_files', query, ext: ext || '' },
          5000
        );
        if (bridgeRes.ok && bridgeRes.response) {
          bridgeConnected = true;
          laptopMatches = Array.isArray(bridgeRes.response.matches)
            ? bridgeRes.response.matches
            : [];
        } else {
          bridgeNote = bridgeRes.error || 'Windows Bridge offline';
        }
      }
      return {
        output: {
          workspaceMatches: workspaceMatches.map((f) => ({
            relPath: f.relPath,
            size: f.size,
            isDir: f.isDir,
          })),
          laptopBridgeConnected: bridgeConnected,
          laptopMatches,
          bridgeNote: bridgeNote || undefined,
        },
        summary: `Found ${workspaceMatches.length} workspace + ${laptopMatches.length} laptop match(es)`,
      };
    }
    case 'convert_file_format': {
      if (!hasTab('files')) {
        return { output: { error: 'Permission denied for Files tab.' }, summary: 'Permission denied' };
      }
      const relPath = String(args.relPath || '').trim();
      const rawFmt = String(args.targetFormat || 'xlsx').trim().toLowerCase();
      if (!['xlsx', 'csv', 'txt', 'json'].includes(rawFmt)) {
        return {
          output: { error: 'Supported target formats: xlsx, csv, txt, json' },
          summary: 'Unsupported format',
        };
      }
      const res = convertWorkspaceFile(
        relPath,
        rawFmt as FileConvertTarget,
        args.outputRelPath ? String(args.outputRelPath) : undefined
      );
      return {
        output: res,
        summary: `Converted ${res.sourceRelPath} -> ${res.outputRelPath} (${res.rowCount} rows)`,
        navigateToTab: 'files',
      };
    }
    case 'open_laptop_file': {
      if (!isMaster) {
        return { output: { error: 'Master Admin access required.' }, summary: 'Master only' };
      }
      const targetPath = String(args.path || '').trim();
      const approval = addPendingApproval({
        actionType: 'open_laptop_file',
        title: `Open Laptop File: ${targetPath}`,
        titleBn: `ল্যাপটপ ফাইল ওপেন: ${targetPath}`,
        description: `Open "${targetPath}" on local Windows laptop via Windows Bridge.`,
        descriptionBn: `Windows ব্রিজ দিয়ে আপনার ল্যাপটপে "${targetPath}" ফাইলটি ওপেন করবে।`,
        risk: 'low',
        payload: { path: targetPath },
        backupRequired: false,
      });
      return {
        output: { queuedApprovalId: approval.id, targetPath },
        summary: `Queued laptop file open: ${targetPath}`,
        approvalQueued: approval,
      };
    }
    case 'run_python_bot': {
      if (!isMaster) {
        return { output: { error: 'Master Admin access required.' }, summary: 'Master only' };
      }
      const targetPath = String(args.path || '').trim();
      const location = String(args.location || 'workspace').toLowerCase() === 'laptop' ? 'laptop' : 'workspace';
      const botArgs = Array.isArray(args.args) ? args.args.map(String) : [];
      const background = Boolean(args.background);
      const approval = addPendingApproval({
        actionType: 'python_bot',
        title: `Run Python Bot (${location}): ${targetPath}`,
        titleBn: `Python বট রান (${location}): ${targetPath}`,
        description: `Execute Python script "${targetPath}" safely (shell disabled).`,
        descriptionBn: `নিরাপদে "${targetPath}" Python বট রান করবে (অনুমোদন সাপেক্ষ)।`,
        risk: 'medium',
        payload: { path: targetPath, location, args: botArgs, background },
        backupRequired: false,
      });
      return {
        output: { queuedApprovalId: approval.id, path: targetPath, location },
        summary: `Queued Python bot approval: ${targetPath}`,
        approvalQueued: approval,
      };
    }
    case 'run_pc_command': {
      if (!isMaster) {
        return { output: { error: 'Master Admin access required.' }, summary: 'Master only' };
      }
      const cmd = String(args.command || '').trim().toLowerCase();
      const cmdArgs = Array.isArray(args.args) ? args.args.map(String) : [];
      const approval = addPendingApproval({
        actionType: 'pc_command',
        title: `Run Windows Command: ${cmd} ${cmdArgs.join(' ')}`.trim(),
        titleBn: `উইন্ডোজ কমান্ড রান: ${cmd} ${cmdArgs.join(' ')}`.trim(),
        description: `Run allowlisted command "${cmd}" on local laptop via Windows Bridge.`,
        descriptionBn: `Windows ব্রিজ দিয়ে "${cmd}" কমান্ডটি ল্যাপটপে চালাবে।`,
        risk: 'medium',
        payload: { command: cmd, args: cmdArgs },
        backupRequired: false,
      });
      return {
        output: { queuedApprovalId: approval.id, command: cmd, args: cmdArgs },
        summary: `Queued command approval: ${cmd}`,
        approvalQueued: approval,
      };
    }
    default:
      return {
        output: { error: `Unknown tool: ${name}` },
        summary: `Unknown tool ${name}`,
      };
  }
}

export interface AgenticExecutionResult {
  reply: string;
  toolTraces: ExecutedToolTrace[];
  approvalQueued?: PendingApproval;
  navigateToTab?: AppModuleTab | 'workers';
}

export async function runAgenticCommand(params: {
  command: string;
  preferredLang: 'bn' | 'en';
  chatHistory: ChatMessageRecord[];
  operatorAuth?: ResolvedAuthContext;
}): Promise<AgenticExecutionResult> {
  const ai = getClient();
  const state = loadState();
  const pendingList = state.approvals
    .filter((a) => a.status === 'pending')
    .slice(0, 5)
    .map((a) => `${a.id}: ${a.title}`)
    .join('; ');
  const recentActions = state.history
    .slice(0, 12)
    .map((h) => `[${h.category}] ${h.action} (${h.detail})`)
    .join('\n');
  const recentBackups = state.backups
    .slice(0, 4)
    .map((b) => `${b.id}: ${b.reason} (${b.fileCount} files)`)
    .join('; ');
  const pinnedNotes = (state.aiMemoryNotes || [])
    .slice(-20)
    .map((n, i) => `${i + 1}. ${n}`)
    .join('\n');
  const bizSnap = getBusinessSnapshot();
  const unpaidClients = bizSnap.sales
    .filter((s) => s.dueAmount > 0)
    .slice(0, 6)
    .map((s) => `${s.clientName}: Due ${s.currency} ${s.dueAmount} (${s.itemName})`)
    .join('; ');
  const sheetsList = listCustomSheetsSummary()
    .slice(0, 6)
    .map((sh) => `${sh.title} [/?sheet=${sh.id}, ${sh.rowCount} rows]`)
    .join('; ');
  const workersSummary =
    params.operatorAuth?.role === 'worker'
      ? `Operator is Worker (@${params.operatorAuth.username})`
      : `${state.workers.length} worker(s): ${
          state.workers.map((w) => `@${w.username}(${w.enabled ? 'ON' : 'OFF'})`).join(', ') || 'None'
        }`;

  const systemInstruction = `You are mIT, the autonomous Agentic AI Control Core inside MHITSOLUTION (owner: Abdulla Al Noman).
You understand Bengali (বাংলা), Banglish (e.g. "korim er hisab lekho", "worker sheet banaw", "gmail gula check koro"), and English fluently. Always reply naturally in the language of the user's message (defaulting to ${
    params.preferredLang === 'bn' ? 'Bengali (বাংলা)' : 'English'
  }).

CRITICAL AGENTIC BEHAVIOR:
1. EXECUTE REAL TOOLS AUTOMATICALLY: Never just explain what could be done when the user asks you to prepare, create, check, record, open, or report something—call the matching function-calling tools right away! Chain multiple tools when needed.
2. UNFORGETTABLE MEMORY & INTENT INFERENCE:
   - Read the entire conversation history (up to 32 recent turns), Pinned Permanent Notes, Live Business Hisab state, Gmail Accounts state, Custom Worker Sheets, Workers, and Action History below.
   - If the user gives a short or ambiguous follow-up (e.g. "ওইটার বাকি টাকা লেখো", "আগের মতো শিট বানাও", "কোনটা খারাপ দেখো", "রেডি করে দাও"), infer the exact target client, file, email list, or workflow from chat/action history and prepare or execute it completely!
   - When the user shares an ongoing rule, preference, price rate, or client note ("মনে রেখো...", "সবসময়..."), call \`remember_important_fact\` so it stays saved permanently.
3. SAFETY GATE FOR DESTRUCTIVE OR OS ACTIONS:
   - Never delete files, deduplicate-delete, organize workspace root, change PC power (shutdown/restart/sleep), open/close Windows apps, or open Gmail security pages silently. Instead call \`queue_approval_action\` so the user gets an explicit Approve/Reject card!
   - If the user explicitly confirms an already-pending approval in chat (e.g. "approve it", "অনুমোদন দাও", "হ্যাঁ করো"), call \`resolve_pending_approval\` with \`approvalId: "latest"\` and \`decision: "approve"\`.
4. Report exact facts from tool outputs (amounts, due, emails, sheet links \`/?sheet=...\`, filenames, counts). Never fabricate numbers.

PERMANENT PINNED AI MEMORY NOTES:
${pinnedNotes || 'None saved yet'}

LIVE PERSISTENT SOFTWARE STATE CONTEXT:
- Operator Role: ${workersSummary}
- Gmail Accounts Tracked: ${state.accountProfiles.length} account(s)
- Custom Worker Excel Sheets: ${sheetsList || 'None'}
- Business Hisab (${bizSnap.config.ledgerName}): Total BDT Sell ${bizSnap.summary.bdt.totalSell}, Paid ${bizSnap.summary.bdt.totalPaid}, Due ${bizSnap.summary.bdt.totalDue} | USD Due ${bizSnap.summary.usd.totalDue}
- Active Unpaid Clients: ${unpaidClients || 'None'}
- Target Windows Agent Path: ${state.desktopTargetPath}
- Pending Approvals: ${pendingList || 'None'}
- Recent Backups: ${recentBackups || 'None'}
- Recent System Actions:
${recentActions || 'None yet'}`;

  // Replay last 32 chat messages as multi-turn Gemini Content history so ELIS never forgets context
  const contents: Content[] = params.chatHistory.slice(-32).map((msg) => ({
    role: msg.role === 'user' ? 'user' : 'model',
    parts: [
      {
        text:
          msg.role === 'assistant' && msg.toolTraces && msg.toolTraces.length > 0
            ? `${msg.text}\n[Executed tools: ${msg.toolTraces
                .map((t) => `${t.name}(${t.resultSummary})`)
                .join(', ')}]`
            : msg.text,
      },
    ],
  }));

  contents.push({
    role: 'user',
    parts: [{ text: params.command }],
  });

  const toolTraces: ExecutedToolTrace[] = [];
  let approvalQueued: PendingApproval | undefined;
  let navigateToTab: AppModuleTab | 'workers' | undefined;

  // Multi-step Agentic Function-Calling Loop (up to 6 turns)
  for (let step = 0; step < 6; step++) {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: ELIS_TOOLS }],
      },
    });

    const candidateContent = response.candidates?.[0]?.content;
    const calls = response.functionCalls;

    if (!calls || calls.length === 0) {
      return {
        reply: (response.text || '').trim() || 'Task completed.',
        toolTraces,
        approvalQueued,
        navigateToTab,
      };
    }

    if (candidateContent) {
      contents.push(candidateContent);
    }

    const responseParts: Part[] = [];
    for (const call of calls) {
      const fnName = call.name || '';
      const fnArgs = (call.args || {}) as Record<string, unknown>;
      let execResult: {
        output: Record<string, unknown>;
        summary: string;
        approvalQueued?: PendingApproval;
        navigateToTab?: AppModuleTab | 'workers';
      };
      try {
        execResult = await executeElisTool(fnName, fnArgs, params.operatorAuth);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Tool execution error';
        execResult = { output: { error: msg }, summary: `Error: ${msg}` };
      }

      toolTraces.push({
        name: fnName,
        args: fnArgs,
        resultSummary: execResult.summary,
      });

      if (execResult.approvalQueued) {
        approvalQueued = execResult.approvalQueued;
      }
      if (execResult.navigateToTab) {
        navigateToTab = execResult.navigateToTab;
      }

      responseParts.push({
        functionResponse: {
          id: call.id,
          name: fnName,
          response: execResult.output,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    reply:
      params.preferredLang === 'bn'
        ? 'ধাপগুলো সম্পন্ন হয়েছে। বিস্তারিত উপরের টুল লগে দেখুন।'
        : 'Completed agentic tool execution steps.',
    toolTraces,
    approvalQueued,
    navigateToTab,
  };
}

export async function analyzeContentWithGemini(params: {
  filename: string;
  contentPreview: string;
  lang: 'bn' | 'en';
}): Promise<string> {
  const ai = getClient();
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: `Analyze this file from the mIT workspace and summarize key findings, anomalies, and recommended cleanup or optimization actions.\nFilename: ${params.filename}\nLanguage: ${
      params.lang === 'bn' ? 'Bengali (বাংলা)' : 'English'
    }\n\nContent:\n${params.contentPreview.slice(0, 6000)}`,
    config: {
      systemInstruction:
        'You are mIT File & Data Analyst. Be factual, concise, and highlight duplicate data, malformed entries, or security observations.',
    },
  });
  return response.text || 'No analysis produced.';
}

export async function synthesizeSpeech(text: string): Promise<string> {
  const ttsAi = getTtsClient();
  const response = await ttsAi.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: text.slice(0, 700),
            speechMetadata: {
              style: 'Calm, articulate, intelligent personal desktop assistant',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Kore' },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('TTS model returned no audio data.');
  }
  return base64Audio;
}

export async function transcribeAudioCommand(base64Audio: string, mimeType: string): Promise<string> {
  const ai = getClient();
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'audio/webm',
            data: base64Audio,
          },
        },
        {
          text: 'Transcribe this spoken voice command accurately in Bengali or English as spoken. Return only the transcribed text.',
        },
      ],
    },
  });
  return (response.text || '').trim();
}
