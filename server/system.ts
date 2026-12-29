import AdmZip from 'adm-zip';
import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface ProcessItem {
  pid: number;
  name: string;
  cpuPercent: number;
  memPercent: number;
  elapsed: string;
}

export interface SystemSnapshot {
  hostname: string;
  platform: string;
  arch: string;
  release: string;
  uptimeSeconds: number;
  cpuModel: string;
  cpuCores: number;
  loadAverage: [number, number, number];
  cpuUsageEstimatePercent: number;
  memory: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    usedPercent: number;
  };
  disk: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    usedPercent: number;
    mountPath: string;
  };
  processes: ProcessItem[];
  startupItems: Array<{
    name: string;
    target: string;
    scope: 'ELIS Agent' | 'Windows Startup Template';
    enabled: boolean;
  }>;
  capturedAt: string;
}

export function getSystemSnapshot(
  desktopTargetPath = 'C:\\windows 11\\Elis\\elis-—-personal-ai-desktop-assistant'
): SystemSnapshot {
  const cpus = os.cpus();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const load = os.loadavg() as [number, number, number];
  const coreCount = Math.max(1, cpus.length);
  let cpuUsageEstimatePercent = Math.min(
    100,
    Math.round((load[0] / coreCount) * 1000) / 10
  );
  if (os.platform() === 'win32' && cpus.length > 0) {
    let totalTick = 0;
    let idleTick = 0;
    for (const cpu of cpus) {
      totalTick += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
      idleTick += cpu.times.idle;
    }
    if (totalTick > 0) {
      cpuUsageEstimatePercent = Math.min(
        100,
        Math.max(1, Math.round(((totalTick - idleTick) / totalTick) * 1000) / 10)
      );
    }
  }

  let disk = {
    totalBytes: 0,
    freeBytes: 0,
    usedBytes: 0,
    usedPercent: 0,
    mountPath: process.cwd(),
  };

  try {
    const stat = fs.statfsSync(process.cwd());
    const total = Number(stat.blocks) * Number(stat.bsize);
    const free = Number(stat.bavail) * Number(stat.bsize);
    const used = Math.max(0, total - free);
    disk = {
      totalBytes: total,
      freeBytes: free,
      usedBytes: used,
      usedPercent: total > 0 ? Math.round((used / total) * 1000) / 10 : 0,
      mountPath: path.resolve(process.cwd()),
    };
  } catch {
    // Fallback if statfsSync is unavailable
  }

  let processes: ProcessItem[] = [];
  try {
    if (os.platform() === 'win32') {
      const tlOut = execSync('tasklist /FO CSV /NH', { encoding: 'utf-8', timeout: 2500 });
      const rows = tlOut.trim().split(/\r?\n/);
      processes = rows
        .map((line) => {
          const cols = line.split('","').map((c) => c.replace(/^"|"$/g, ''));
          if (cols.length < 5) return null;
          const memKb = Number(cols[4].replace(/[^\d]/g, '')) || 0;
          const memPercent = totalMem > 0 ? Math.round(((memKb * 1024) / totalMem) * 1000) / 10 : 0;
          return {
            pid: Number(cols[1]) || 0,
            name: cols[0],
            cpuPercent: 0,
            memPercent,
            elapsed: 'active',
          };
        })
        .filter((p): p is ProcessItem => p !== null && p.pid > 0)
        .sort((a, b) => b.memPercent - a.memPercent)
        .slice(0, 15);
    } else {
      const psOut = execSync(
        'ps -eo pid,comm,%cpu,%mem,etime --sort=-%cpu | head -n 16',
        { encoding: 'utf-8', timeout: 1500 }
      );
      const lines = psOut.trim().split('\n').slice(1);
      processes = lines
        .map((line) => {
          const parts = line.trim().split(/\s+/);
          if (parts.length < 5) return null;
          return {
            pid: Number(parts[0]) || 0,
            name: parts[1],
            cpuPercent: Number(parts[2]) || 0,
            memPercent: Number(parts[3]) || 0,
            elapsed: parts[4],
          };
        })
        .filter((p): p is ProcessItem => p !== null && p.pid > 0);
    }
  } catch {
    processes = [
      {
        pid: process.pid,
        name: 'node (ELIS Core)',
        cpuPercent: cpuUsageEstimatePercent,
        memPercent: Math.round((process.memoryUsage().rss / totalMem) * 1000) / 10,
        elapsed: `${Math.floor(process.uptime())}s`,
      },
    ];
  }

  return {
    hostname: os.hostname(),
    platform: `${os.type()} ${os.platform()}`,
    arch: os.arch(),
    release: os.release(),
    uptimeSeconds: Math.floor(os.uptime()),
    cpuModel: cpus[0]?.model || 'Server CPU',
    cpuCores: coreCount,
    loadAverage: load,
    cpuUsageEstimatePercent,
    memory: {
      totalBytes: totalMem,
      freeBytes: freeMem,
      usedBytes: usedMem,
      usedPercent: totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0,
    },
    disk,
    processes,
    startupItems: [
      {
        name: 'ELIS AI Core & Express Server',
        target: 'server.ts (Port 3000)',
        scope: 'ELIS Agent',
        enabled: true,
      },
      {
        name: `Windows Desktop Bridge (${path.win32.basename(desktopTargetPath) || 'elis-—-personal-ai-desktop-assistant'})`,
        target: `${desktopTargetPath.replace(/[\\/]+$/, '')}\\elis_windows_bridge.py`,
        scope: 'Windows Startup Template',
        enabled: true,
      },
      {
        name: 'Pre-Change Workspace Backup Watcher',
        target: 'elis_backups/',
        scope: 'ELIS Agent',
        enabled: true,
      },
    ],
    capturedAt: new Date().toISOString(),
  };
}

export function generateWindowsBridgeScript(targetDir: string): string {
  return `# -*- coding: utf-8 -*-
r"""
ELIS Windows 11 Desktop Bridge (v2)
Target Directory: ${targetDir}
Connects your local Windows 11 laptop (find files, open files, run Python bots, allowlisted commands, apps, power)
to the ELIS AI Control Center.
Run locally: python elis_windows_bridge.py
"""
import json
import os
import subprocess
import sys
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

TARGET_DIR = os.path.abspath(${JSON.stringify(targetDir)})
USER_HOME = os.path.abspath(os.path.expanduser("~"))
ALLOWED_ROOTS = [
    p for p in [
        TARGET_DIR,
        os.path.join(USER_HOME, "Desktop"),
        os.path.join(USER_HOME, "Documents"),
        os.path.join(USER_HOME, "Downloads"),
        USER_HOME,
    ] if p and os.path.exists(p)
]

ALLOWLIST_APPS = {
    "notepad": "notepad.exe",
    "calculator": "calc.exe",
    "explorer": "explorer.exe",
    "chrome": "chrome.exe",
    "vscode": "code",
    "terminal": "wt.exe",
    "excel": "excel.exe",
}

ALLOWLIST_URL_HOSTS = {
    "accounts.google.com",
    "myaccount.google.com",
}

SAFE_COMMANDS = {
    "whoami": ["whoami"],
    "ipconfig": ["ipconfig"],
    "systeminfo": ["systeminfo"],
    "tasklist": ["tasklist"],
    "where": ["where"],
    "ping": ["ping"],
    "netstat": ["netstat"],
    "python": [sys.executable],
    "pip": [sys.executable, "-m", "pip"],
    "node": ["node"],
    "git": ["git"],
}

SKIP_DIRS = {"node_modules", ".git", "__pycache__", "AppData", ".venv", "venv", "dist"}

def is_safe_user_path(raw_path):
    if not raw_path:
        return None
    resolved = os.path.abspath(os.path.expanduser(str(raw_path).strip()))
    for root in ALLOWED_ROOTS:
        root_norm = os.path.normcase(os.path.abspath(root))
        res_norm = os.path.normcase(resolved)
        if res_norm == root_norm or res_norm.startswith(root_norm + os.sep):
            return resolved
    return None

class ElisBridgeHandler(BaseHTTPRequestHandler):
    def _send(self, code, data):
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode("utf-8"))

    def do_GET(self):
        return self._send(200, {
            "status": "online",
            "port": int(os.environ.get("ELIS_BRIDGE_PORT", "8765")),
            "targetDir": TARGET_DIR,
            "allowlistApps": list(ALLOWLIST_APPS.keys()),
            "safeCommands": sorted(list(SAFE_COMMANDS.keys())),
            "allowlistUrlHosts": sorted(list(ALLOWLIST_URL_HOSTS)),
        })

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or "{}")
        action = body.get("action")
        approved = body.get("approved", False)

        if not approved:
            return self._send(403, {"error": "Explicit user approval required before local execution."})

        if action == "find_files":
            query = str(body.get("query", "")).strip().lower()
            ext_filter = str(body.get("ext", "")).strip().lower()
            if ext_filter and not ext_filter.startswith("."):
                ext_filter = "." + ext_filter
            search_roots = []
            custom_dir = is_safe_user_path(body.get("folder"))
            if custom_dir and os.path.isdir(custom_dir):
                search_roots = [custom_dir]
            else:
                search_roots = ALLOWED_ROOTS[:4]

            matches = []
            seen = set()
            for root in search_roots:
                for cur_root, dirs, files in os.walk(root):
                    dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
                    for fname in files:
                        if ext_filter and not fname.lower().endswith(ext_filter):
                            continue
                        fpath = os.path.join(cur_root, fname)
                        if query and query not in fname.lower() and query not in fpath.lower():
                            continue
                        norm = os.path.normcase(fpath)
                        if norm in seen:
                            continue
                        seen.add(norm)
                        try:
                            size = os.path.getsize(fpath)
                        except OSError:
                            size = 0
                        matches.append({"name": fname, "path": fpath, "size": size})
                        if len(matches) >= 40:
                            return self._send(200, {"status": "ok", "matches": matches, "truncated": True})
            return self._send(200, {"status": "ok", "matches": matches, "truncated": False})

        if action == "open_file":
            resolved = is_safe_user_path(body.get("path"))
            if not resolved or not os.path.exists(resolved):
                return self._send(400, {"error": "File/folder not found inside allowed user directories."})
            if sys.platform.startswith("win"):
                os.startfile(resolved)
            else:
                subprocess.Popen(["xdg-open", resolved], shell=False)
            return self._send(200, {"status": "opened_file", "path": resolved})

        if action == "run_python_bot":
            resolved = is_safe_user_path(body.get("path"))
            if not resolved or not os.path.isfile(resolved) or not resolved.lower().endswith(".py"):
                return self._send(400, {"error": "Valid .py script inside user directories required."})
            extra_args = [str(a) for a in (body.get("args") or [])][:10]
            background = bool(body.get("background", False))
            cmd = [sys.executable, resolved] + extra_args
            work_dir = os.path.dirname(resolved)
            if background:
                proc = subprocess.Popen(cmd, cwd=work_dir, shell=False)
                return self._send(200, {"status": "bot_started_background", "pid": proc.pid, "path": resolved})
            res = subprocess.run(cmd, cwd=work_dir, shell=False, capture_output=True, text=True, timeout=25)
            return self._send(200, {
                "status": "bot_completed",
                "exitCode": res.returncode,
                "stdout": (res.stdout or "")[:6000],
                "stderr": (res.stderr or "")[:3000],
                "path": resolved,
            })

        if action == "run_command":
            cmd_name = str(body.get("command", "")).strip().lower()
            work_dir = is_safe_user_path(body.get("cwd")) or (TARGET_DIR if os.path.isdir(TARGET_DIR) else USER_HOME)
            if cmd_name == "dir":
                items = []
                for entry in os.scandir(work_dir):
                    kind = "<DIR>" if entry.is_dir() else f"{entry.stat().st_size} B"
                    items.append(f"{kind:>12}  {entry.name}")
                return self._send(200, {
                    "status": "command_completed",
                    "command": "dir",
                    "exitCode": 0,
                    "stdout": "\\n".join(items[:200]),
                    "stderr": "",
                })
            base_cmd = SAFE_COMMANDS.get(cmd_name)
            if not base_cmd:
                return self._send(400, {"error": f"Command '{cmd_name}' is not in SAFE_COMMANDS allowlist."})
            extra_args = [str(a) for a in (body.get("args") or [])][:10]
            res = subprocess.run(base_cmd + extra_args, cwd=work_dir, shell=False, capture_output=True, text=True, timeout=20)
            return self._send(200, {
                "status": "command_completed",
                "command": cmd_name,
                "exitCode": res.returncode,
                "stdout": (res.stdout or "")[:6000],
                "stderr": (res.stderr or "")[:3000],
            })

        if action == "open_app":
            app_key = str(body.get("app", "")).lower()
            exe = ALLOWLIST_APPS.get(app_key)
            if not exe:
                return self._send(400, {"error": f"App '{app_key}' is not in ALLOWLIST_APPS."})
            subprocess.Popen([exe], shell=False)
            return self._send(200, {"status": "opened", "app": app_key})

        if action == "close_app":
            app_key = str(body.get("app", "")).lower()
            exe = ALLOWLIST_APPS.get(app_key)
            if not exe:
                return self._send(400, {"error": f"App '{app_key}' is not in ALLOWLIST_APPS."})
            subprocess.run(["taskkill", "/IM", exe, "/F"], check=False)
            return self._send(200, {"status": "closed", "app": app_key})

        if action == "open_url":
            url = str(body.get("url", "")).strip()
            parsed = urllib.parse.urlparse(url)
            if parsed.scheme != "https" or parsed.hostname not in ALLOWLIST_URL_HOSTS:
                return self._send(400, {"error": "URL host not in allowlisted Google domains."})
            webbrowser.open(url)
            return self._send(200, {"status": "opened_url", "url": url})

        if action == "save_report_files":
            reports_dir = os.path.join(USER_HOME, "Desktop", "mIT_Reports")
            os.makedirs(reports_dir, exist_ok=True)
            saved = []
            for item in (body.get("files") or [])[:40]:
                raw_name = os.path.basename(str(item.get("filename", "")).strip())
                safe_name = "".join(ch if (ch.isalnum() or ch in "._-") else "_" for ch in raw_name)
                if not safe_name or safe_name in (".", ".."):
                    continue
                target_file = os.path.join(reports_dir, safe_name)
                with open(target_file, "w", encoding="utf-8", newline="") as fh:
                    fh.write(str(item.get("content", "")))
                saved.append({"filename": safe_name, "path": target_file, "size": os.path.getsize(target_file)})
            return self._send(200, {"status": "saved_reports", "folder": reports_dir, "files": saved})

        if action == "list_desktop_reports":
            reports_dir = os.path.join(USER_HOME, "Desktop", "mIT_Reports")
            os.makedirs(reports_dir, exist_ok=True)
            files = []
            for entry in os.scandir(reports_dir):
                if entry.is_file():
                    st = entry.stat()
                    files.append({
                        "filename": entry.name,
                        "path": entry.path,
                        "size": st.st_size,
                        "modifiedAt": st.st_mtime,
                    })
            files.sort(key=lambda x: x["modifiedAt"], reverse=True)
            return self._send(200, {"status": "ok", "folder": reports_dir, "files": files[:100]})

        if action == "open_desktop_reports_folder":
            reports_dir = os.path.join(USER_HOME, "Desktop", "mIT_Reports")
            os.makedirs(reports_dir, exist_ok=True)
            if sys.platform.startswith("win"):
                os.startfile(reports_dir)
            else:
                subprocess.Popen(["xdg-open", reports_dir], shell=False)
            return self._send(200, {"status": "opened_folder", "folder": reports_dir})

        if action == "power":
            mode = body.get("mode")
            if mode == "shutdown":
                subprocess.run(["shutdown", "/s", "/t", "10"], check=False)
            elif mode == "restart":
                subprocess.run(["shutdown", "/r", "/t", "10"], check=False)
            elif mode == "sleep":
                subprocess.run(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"], check=False)
            else:
                return self._send(400, {"error": "Unsupported power mode."})
            return self._send(200, {"status": "scheduled", "mode": mode})

        return self._send(404, {"error": "Unknown action"})

if __name__ == "__main__":
    port = int(os.environ.get("ELIS_BRIDGE_PORT", "8765"))
    print(f"ELIS Windows Bridge listening on http://127.0.0.1:{port} (folder: {TARGET_DIR})")
    HTTPServer(("127.0.0.1", port), ElisBridgeHandler).serve_forever()
`;
}

export async function checkWindowsBridgeHealth(): Promise<{
  connected: boolean;
  url: string;
  detail: string;
}> {
  const port = Number(process.env.ELIS_BRIDGE_PORT || '8765');
  const url = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) {
      return { connected: false, url, detail: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as { status?: string };
    return {
      connected: data.status === 'online',
      url,
      detail: 'Connected to local Windows 11 Bridge',
    };
  } catch {
    return {
      connected: false,
      url,
      detail: 'Local Windows Bridge offline (run python elis_windows_bridge.py or ELIS_1CLICK_RUN.bat on PC)',
    };
  }
}

export async function dispatchToWindowsBridge(
  payload: Record<string, unknown>,
  timeoutMs = 15000
): Promise<{ ok: boolean; response?: Record<string, unknown>; error?: string }> {
  const port = Number(process.env.ELIS_BRIDGE_PORT || '8765');
  const url = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, approved: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, error: String(data.error || `Bridge HTTP ${res.status}`) };
    }
    return { ok: true, response: data };
  } catch {
    return {
      ok: false,
      error:
        'Local Windows Bridge (127.0.0.1:8765) is not running here — start ELIS on your PC via ELIS_1CLICK_RUN.bat for live desktop control.',
    };
  }
}

export function buildFullProjectZipBuffer(desktopTargetPath: string): Buffer {
  const rootDir = process.cwd();
  const zip = new AdmZip();

  const skipDirs = new Set([
    'node_modules',
    'dist',
    '.git',
    '.aistudio',
    'elis_backups',
    'elis_data',
    'elis_workspace',
    'logs',
    'rendom',
    'output',
    'tmp',
    '.next',
  ]);

  const skipFiles = new Set([
    '.env',
    '.env.local',
    '.auth_sessions.json',
    '.sheet_tokens.json',
    '.sheet_check_jobs.json',
    'state.json',
    'data_vault.json',
    'totp_projects.json',
    'elis_windows_bridge.py',
    'START_ELIS.bat',
    'README_PC_RUN.md',
  ]);

  function addDirRecursive(currentDir: string) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        addDirRecursive(path.join(currentDir, entry.name));
      } else {
        if (
          skipFiles.has(entry.name) ||
          (entry.name.startsWith('.env') && entry.name !== '.env.example') ||
          entry.name.endsWith('.zip') ||
          entry.name.endsWith('.exe') ||
          entry.name.endsWith('.log') ||
          entry.name.endsWith('.bak') ||
          entry.name.endsWith('.tmp')
        ) {
          continue;
        }
        const fullPath = path.join(currentDir, entry.name);
        const relFilePath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        zip.addFile(relFilePath, fs.readFileSync(fullPath));
      }
    }
  }

  addDirRecursive(rootDir);

  // Add Windows Desktop Bridge script
  zip.addFile(
    'elis_windows_bridge.py',
    Buffer.from(generateWindowsBridgeScript(desktopTargetPath), 'utf-8')
  );

  // Add 1-click Windows 11 launcher script (UTF-8 + non-blocking + Edge App Window)
  const startBat = `@echo off
chcp 65001 >nul
cd /d "%~dp0"
title ELIS Personal AI Desktop Assistant
echo ==================================================
echo   ELIS - Personal AI Desktop Assistant (Windows)
echo   Folder: %CD%
echo ==================================================
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Node.js not found. Please install Node.js 20+ from https://nodejs.org/
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)
if not exist ".env" (
  if exist ".env.example" (
    copy ".env.example" ".env" >nul
    echo [INFO] Created .env from .env.example ^(edit .env anytime to add GEMINI_API_KEY^).
  )
)
if not exist "node_modules\\.bin\\tsx.cmd" (
  echo [INFO] Installing npm dependencies...
  call npm install
  if %ERRORLEVEL% NEQ 0 (
    echo [WARN] Standard npm install encountered a peer mismatch, retrying with --legacy-peer-deps...
    call npm install --legacy-peer-deps
  )
)
if not exist "node_modules\\.bin\\tsx.cmd" (
  echo [ERROR] Dependency installation failed! Please check your internet connection or npm log above.
  pause
  exit /b 1
)
where python >nul 2>nul
if %ERRORLEVEL% EQU 0 (
  echo [INFO] Starting ELIS Windows Desktop Bridge in background...
  start "ELIS Windows Bridge" /min python elis_windows_bridge.py
) else (
  echo [NOTE] Python not found. Local Windows Bridge skipped ^(Web Control Center will still run^).
)
echo [INFO] Starting ELIS Control Center on http://localhost:3000 ...
start "" cmd /c "timeout /t 3 /nobreak >nul && (start msedge --app=http://localhost:3000 || start http://localhost:3000)"
call npm run dev
pause
`;
  zip.addFile('START_ELIS.bat', Buffer.from(startBat, 'utf-8'));

  const runMhItBat = `@echo off
chcp 65001 >nul
cd /d "%~dp0"
title MH.it — Bulk SMTP Checker & IMAP Contact Extractor
where python >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Python 3 not found. Please install Python 3 from https://www.python.org/
  pause
  exit /b 1
)
python mh_it_suite.py
pause
`;
  zip.addFile('run_mh_it.bat', Buffer.from(runMhItBat, 'utf-8'));
  const suiteScriptPath = path.join(rootDir, 'scripts', 'mh_it_suite.py');
  if (fs.existsSync(suiteScriptPath)) {
    zip.addFile('mh_it_suite.py', fs.readFileSync(suiteScriptPath));
  }

  const buildAndroidBat = `@echo off
chcp 65001 >nul
cd /d "%~dp0"
title mIT - Android APK / Play Store AAB Builder
echo ============================================================
echo   mIT - Capacitor Android APK / AAB Builder
echo   App ID: com.mit.assistant
echo ============================================================
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Node.js not found. Install Node.js 20+ from https://nodejs.org/
  pause
  exit /b 1
)
echo [1/5] Installing Node dependencies...
call npm install
if %ERRORLEVEL% NEQ 0 (
  call npm install --legacy-peer-deps
)
echo [2/5] Building production web bundle into dist/...
call npm run build
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Vite build failed!
  pause
  exit /b 1
)
echo [3/5] Installing Capacitor Android packages...
call npm install @capacitor/core @capacitor/cli @capacitor/android
if not exist "android" (
  echo [4/5] Adding Android native project...
  call npx cap add android
) else (
  echo [4/5] Existing android/ folder found, syncing...
)
call npx cap sync
echo [5/5] Opening Android Studio...
echo In Android Studio: Build - Build Bundle(s) / APK(s) - Build APK(s) or Build App Bundle (.aab)
call npx cap open android
pause
`;
  zip.addFile('BUILD_ANDROID_APK.bat', Buffer.from(buildAndroidBat, 'utf-8'));

  // Add PC run instructions (Bengali + English)
  const readme = `# mIT (MHITSOLUTION) — PC & Android APK Build Guide

## ১. Windows 11 PC-তে সরাসরি চালানো:
1. Extract করা ফোল্ডারে (যেমন: \`${desktopTargetPath}\`) গিয়ে **\`START_ELIS.bat\`** ডাবল-ক্লিক করুন।
2. প্রথমবার \`.env\` ও প্যাকেজ সেটআপ হয়ে \`http://localhost:3000\`-এ mIT অ্যাপ চালু হবে।
3. AI চ্যাট চালাতে চাইলে \`.env\` ফাইলে আপনার \`GEMINI_API_KEY\` বসিয়ে Save করুন।

## ২. Android ফোনের .apk / Play Store .aab তৈরি (Capacitor):
1. Extract করা ফোল্ডারে **\`BUILD_ANDROID_APK.bat\`** ডাবল-ক্লিক করুন (অথবা PowerShell-এ চালান)।
2. Android Studio ওপেন হলে উপরের মেনু থেকে **Build > Build Bundle(s) / APK(s) > Build APK(s)** (ফোনে সরাসরি ইনস্টল) অথবা **Build App Bundle (.aab)** (Google Play Store) সিলেক্ট করুন।
`;
  zip.addFile('README_PC_RUN.md', Buffer.from(readme, 'utf-8'));

  return zip.toBuffer();
}

export interface SheetWorkspaceSourceFile {
  path: string;
  label: string;
  content: string;
}

const SHEET_WORKSPACE_FILE_SPECS: Array<{ path: string; label: string }> = [
  {
    path: 'src/components/SharedExcelSheetPage.tsx',
    label: 'SharedExcelSheetPage.tsx (Excel Worksheet + MH.it Tools Portal)',
  },
  {
    path: 'src/components/MhItSuitePanel.tsx',
    label: 'MhItSuitePanel.tsx (Bulk SMTP Checker · IMAP Extractor · Desktop Reports)',
  },
  {
    path: 'src/types.ts',
    label: 'src/types.ts (Worksheet & Suite TypeScript Interfaces)',
  },
  {
    path: 'src/utils/desktopReportSave.ts',
    label: 'src/utils/desktopReportSave.ts (Browser/Desktop Download & Folder Helper)',
  },
  {
    path: 'src/utils/totp.ts',
    label: 'src/utils/totp.ts (Live 2FA TOTP Code Generator)',
  },
  {
    path: 'src/utils/branding.ts',
    label: 'src/utils/branding.ts (Theme & Branding Helpers)',
  },
  {
    path: 'server/sheets.ts',
    label: 'server/sheets.ts (Sheet Access Tokens, Storage & Real Gmail Check)',
  },
  {
    path: 'server/mhItSuite.ts',
    label: 'server/mhItSuite.ts (Real SMTP Checker, IMAP & Text Extractor)',
  },
  {
    path: 'server/dataVault.ts',
    label: 'server/dataVault.ts (Persistent Vault & Resume Checkpoints)',
  },
];

export function getSheetWorkspaceSourceFiles(): SheetWorkspaceSourceFile[] {
  const rootDir = process.cwd();
  const out: SheetWorkspaceSourceFile[] = [];
  for (const spec of SHEET_WORKSPACE_FILE_SPECS) {
    const absPath = path.resolve(rootDir, spec.path);
    if (!fs.existsSync(absPath)) continue;
    try {
      const content = fs.readFileSync(absPath, 'utf-8');
      out.push({
        path: spec.path,
        label: spec.label,
        content,
      });
    } catch {
      // skip unreadable file
    }
  }
  return out;
}

export function buildSheetWorkspaceCodeZipBuffer(): Buffer {
  const zip = new AdmZip();
  const files = getSheetWorkspaceSourceFiles();
  for (const f of files) {
    zip.addFile(f.path, Buffer.from(f.content, 'utf-8'));
  }

  const readme = [
    '# MHITSOLUTION — Excel Worksheet + MH.it Tools Source Bundle',
    '',
    'Included source files for the Shared Excel Worksheet & MH.it Suite workspace:',
    ...files.map((f) => `- \`${f.path}\` — ${f.label}`),
    '',
    '## Features Included',
    '1. **Excel Worksheet (`SharedExcelSheetPage.tsx`)**: Password-protected shared worker sheet + embedded Master Admin workspace mode, inline editing, Paste Excel / CSV import, Live 2FA TOTP codes, and real browser auto-check.',
    '2. **MH.it Tools (`MhItSuitePanel.tsx` + `server/mhItSuite.ts`)**: Bulk SMTP Checker, IMAP Contact Extractor (with All Data Vault CRM + Checkpoint Resume), Text/File Contact Extractor, and Desktop Reports export.',
    '',
  ].join('\n');
  zip.addFile('README_SHEET_WORKSPACE.md', Buffer.from(readme, 'utf-8'));
  return zip.toBuffer();
}

export function buildWindowsDesktopAppZipBuffer(): Buffer {
  const zip = new AdmZip();
  const baseDir = path.resolve(process.cwd(), 'windows_desktop_app');
  const fileNames = [
    'mh_it_desktop.py',
    'watchdog_supervisor.py',
    'START_WITH_WATCHDOG.bat',
    'INSTALL_WINDOWS_STARTUP.bat',
    'requirements.txt',
    'START_MH_IT.bat',
    'BUILD_EXE.bat',
    'README_WINDOWS_PC.md',
  ];

  for (const name of fileNames) {
    const absPath = path.join(baseDir, name);
    if (fs.existsSync(absPath)) {
      zip.addFile(`MH_it_Windows_Desktop/${name}`, fs.readFileSync(absPath));
    }
  }

  // Create clean placeholder directories inside zip so C:\MH_it\ extracts ready-to-run
  zip.addFile('MH_it_Windows_Desktop/input/README_DROP_FILES_HERE.txt', Buffer.from(
    'Drop .txt or .csv account files here and click "Scan input/" in MH.it Desktop or Web Dashboard.\n',
    'utf-8'
  ));
  zip.addFile('MH_it_Windows_Desktop/state/.keep', Buffer.from('', 'utf-8'));
  zip.addFile('MH_it_Windows_Desktop/output/ALL_DATA/.keep', Buffer.from('', 'utf-8'));
  zip.addFile('MH_it_Windows_Desktop/sessions/.keep', Buffer.from('', 'utf-8'));

  return zip.toBuffer();
}

