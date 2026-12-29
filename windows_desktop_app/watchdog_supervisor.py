#!/usr/bin/env python3
"""
MH.it Autonomous Watchdog & Auto-Restart Supervisor
Monitors Web Server & Desktop Automation Health (Port 3000 / Port 8787)
Auto-Restarts on Crash / Unexpected Exit · Crash-Loop Protection · Auto-Resume
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

# Paths
APP_ROOT = Path(__file__).resolve().parent
PROJECT_ROOT = APP_ROOT.parent
LOGS_DIR = APP_ROOT / "sessions"
LOGS_DIR.mkdir(parents=True, exist_ok=True)
WATCHDOG_LOG = LOGS_DIR / "watchdog.log"

# Config
TARGET_PORT = int(os.environ.get("MHIT_PORT", "3000"))
HEALTH_URL = f"http://127.0.0.1:{TARGET_PORT}/api/reliability/health"
FALLBACK_HEALTH_URL = "http://127.0.0.1:8787/api/status"

HEARTBEAT_INTERVAL_SEC = 4
MAX_UNRESPONSIVE_SEC = 25
MAX_RESTARTS_IN_WINDOW = 5
WINDOW_SECONDS = 600  # 10 minutes
COOLDOWN_SEC = 30

restart_timestamps: list[float] = []
running = True
current_process: subprocess.Popen | None = None


def log(msg: str) -> None:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    formatted = f"[{now_str}] [WATCHDOG] {msg}"
    print(formatted, flush=True)
    try:
        with open(WATCHDOG_LOG, "a", encoding="utf-8") as f:
            f.write(formatted + "\n")
    except Exception:
        pass


def signal_handler(signum, frame):
    global running, current_process
    log(f"Received stop signal ({signum}). Shutting down supervisor cleanly...")
    running = False
    if current_process and current_process.poll() is None:
        try:
            current_process.terminate()
            current_process.wait(timeout=5)
        except Exception:
            current_process.kill()
    sys.exit(0)


signal.signal(signal.SIGINT, signal_handler)
signal.signal(signal.SIGTERM, signal_handler)


def check_health(url: str, timeout_sec: float = 3.5) -> bool:
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "MHIT-Watchdog-Supervisor/2.0"},
        )
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            return resp.status == 200
    except Exception:
        return False


def start_target_app() -> subprocess.Popen:
    env = os.environ.copy()
    env["AUTO_RESUME_AFTER_CRASH"] = "1"
    env["MHIT_WATCHDOG_ACTIVE"] = "1"

    # Check whether we are starting the Node.js full-stack server or Python desktop bot
    node_server_path = PROJECT_ROOT / "server.ts"
    if node_server_path.exists() and (PROJECT_ROOT / "package.json").exists():
        log(f"Spawning target: Node.js server (server.ts) from {PROJECT_ROOT}")
        # Use npm run dev or npx tsx server.ts
        cmd = ["npm", "run", "dev"] if os.name != "nt" else ["cmd.exe", "/c", "npm run dev"]
        return subprocess.Popen(cmd, cwd=str(PROJECT_ROOT), env=env)
    else:
        python_script = APP_ROOT / "mh_it_desktop.py"
        log(f"Spawning target: Python Desktop Automation from {python_script}")
        cmd = [sys.executable, str(python_script)]
        return subprocess.Popen(cmd, cwd=str(APP_ROOT), env=env)


def is_crash_looping() -> bool:
    now = time.time()
    # Filter timestamps within the 10-minute window
    global restart_timestamps
    restart_timestamps = [t for t in restart_timestamps if now - t <= WINDOW_SECONDS]
    return len(restart_timestamps) >= MAX_RESTARTS_IN_WINDOW


def main():
    global current_process, restart_timestamps
    log("==================================================================")
    log("  MH.it Autonomous Watchdog & Auto-Restart Supervisor Active")
    log(f"  Target Health Check: {HEALTH_URL}")
    log("==================================================================")

    current_process = start_target_app()
    last_healthy_time = time.time()
    time.sleep(4)  # Initial grace period for startup

    while running:
        # 1. Check if process terminated on its own
        exit_code = current_process.poll()
        if exit_code is not None:
            now = time.time()
            restart_timestamps.append(now)
            log(f"CRASH DETECTED: Main process exited unexpectedly with code {exit_code}!")

            if is_crash_looping():
                log(f"CRASH LOOP WARNING: {len(restart_timestamps)} restarts in 10 minutes. Cooling down for {COOLDOWN_SEC}s...")
                time.sleep(COOLDOWN_SEC)

            log("Auto-Resuming main software from last saved checkpoint...")
            current_process = start_target_app()
            last_healthy_time = time.time()
            time.sleep(4)
            continue

        # 2. Check health endpoint responsiveness
        healthy = check_health(HEALTH_URL) or check_health(FALLBACK_HEALTH_URL)
        if healthy:
            last_healthy_time = time.time()
        else:
            unresponsive_sec = time.time() - last_healthy_time
            if unresponsive_sec > MAX_UNRESPONSIVE_SEC:
                log(f"FREEZE DETECTED: Application unresponsive for {unresponsive_sec:.1f}s (> {MAX_UNRESPONSIVE_SEC}s threshold). Killing & auto-restarting...")
                try:
                    current_process.terminate()
                    current_process.wait(timeout=4)
                except Exception:
                    try:
                        current_process.kill()
                    except Exception:
                        pass

                restart_timestamps.append(time.time())
                if is_crash_looping():
                    log(f"CRASH LOOP WARNING: Cooling down for {COOLDOWN_SEC}s...")
                    time.sleep(COOLDOWN_SEC)

                log("Auto-restarting application with AUTO_RESUME_AFTER_CRASH=1...")
                current_process = start_target_app()
                last_healthy_time = time.time()
                time.sleep(4)
                continue

        time.sleep(HEARTBEAT_INTERVAL_SEC)


if __name__ == "__main__":
    main()
