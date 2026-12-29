#!/usr/bin/env python3
"""
MH.it — Crash-Resilient Windows Desktop Automation & Local Dashboard
Bulk SMTP Checker | IMAP Contact Extractor | CSV/TXT Folder Scanner
Zero-Data-Loss Atomic Checkpoints · Bounded Workers · Tray Mode · Offline Auto-Resume
"""

from __future__ import annotations

import concurrent.futures
import csv
import email
from email.header import decode_header
from email.message import EmailMessage
from email.utils import getaddresses
import http.server
import imaplib
import json
import os
import re
import signal
import socket
import ssl
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

try:
    import tkinter as tk
    from tkinter import filedialog, messagebox, scrolledtext, ttk
    HAS_TK = True
except Exception:
    HAS_TK = False

try:
    import pystray
    from PIL import Image, ImageDraw
    HAS_TRAY = True
except Exception:
    HAS_TRAY = False


# ==============================================================================
# Paths & Directory Layout (Non-OneDrive recommended: C:\MH_it or C:\bots\MH_it)
# ==============================================================================

def resolve_app_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


APP_ROOT = resolve_app_root()
INPUT_DIR = APP_ROOT / "input"
STATE_DIR = APP_ROOT / "state"
OUTPUT_DIR = APP_ROOT / "output"
ALL_DATA_DIR = OUTPUT_DIR / "ALL_DATA"
SESSIONS_DIR = APP_ROOT / "sessions"

SMTP_CHECKPOINT_FILE = STATE_DIR / "smtp_checkpoint.json"
IMAP_CHECKPOINT_FILE = STATE_DIR / "imap_checkpoint.json"
DASHBOARD_PORT = 8787


def ensure_directories() -> None:
    for d in (INPUT_DIR, STATE_DIR, OUTPUT_DIR, ALL_DATA_DIR, SESSIONS_DIR):
        d.mkdir(parents=True, exist_ok=True)


def is_onedrive_path(path_obj: Path) -> bool:
    return "onedrive" in str(path_obj).lower()


# ==============================================================================
# Atomic Disk Persistence & Secret Redaction
# ==============================================================================

def atomic_write_text(target: Path, content: str, encoding: str = "utf-8") -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_path_str = tempfile.mkstemp(prefix=".tmp_", suffix=".part", dir=str(target.parent))
    tmp_path = Path(tmp_path_str)
    try:
        with os.fdopen(fd, "w", encoding=encoding, newline="\n") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(str(tmp_path), str(target))
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def atomic_write_json(target: Path, payload: Any) -> None:
    atomic_write_text(target, json.dumps(payload, indent=2, ensure_ascii=False))


def redact_line(raw: str) -> str:
    parts = [p.strip() for p in raw.split("|")]
    if len(parts) >= 3:
        if "." in parts[0] and "@" not in parts[0]:
            return f"{parts[0]}|{parts[1]}|***"
        return f"{parts[0]}|***|{parts[2] if len(parts) > 2 else ''}".rstrip("|")
    if len(parts) == 2:
        return f"{parts[0]}|***"
    return "***"


def csv_safe(val: str) -> str:
    s = str(val or "")
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        s = "'" + s
    return s


# ==============================================================================
# Network Drop Detection & Connectivity Probes
# ==============================================================================

NETWORK_DROP_MARKERS = (
    "getaddrinfo failed",
    "temporary failure in name resolution",
    "name or service not known",
    "enotfound",
    "eai_again",
    "network is unreachable",
    "no route to host",
    "enetunreach",
    "ehostunreach",
    "connection aborted",
    "software caused connection abort",
    "10051",
    "10054",
    "10060",
    "10061",
    "10065",
    "11001",
    "timed out",
    "timeout",
    "econnaborted",
)


def is_network_drop_message(msg: str) -> bool:
    low = (msg or "").lower()
    if any(auth_word in low for auth_word in ("535", "534", "authentication failed", "invalid credentials", "username and password not accepted")):
        return False
    return any(marker in low for marker in NETWORK_DROP_MARKERS)


def probe_internet(timeout: float = 2.5) -> bool:
    for host, port in (("1.1.1.1", 443), ("8.8.8.8", 53)):
        sock: Optional[socket.socket] = None
        try:
            sock = socket.create_connection((host, port), timeout=timeout)
            return True
        except OSError:
            pass
        finally:
            if sock is not None:
                try:
                    sock.close()
                except OSError:
                    pass
    try:
        socket.getaddrinfo("gmail.com", 443)
        return True
    except OSError:
        return False


# ==============================================================================
# Parsers & Real SMTP / IMAP Network Checkers
# ==============================================================================

def resolve_smtp_host_from_email(user_email: str) -> str:
    dom = user_email.split("@")[-1].lower().strip()
    mapping = {
        "gmail.com": "smtp.gmail.com",
        "googlemail.com": "smtp.gmail.com",
        "outlook.com": "smtp.office365.com",
        "hotmail.com": "smtp.office365.com",
        "live.com": "smtp.office365.com",
        "yahoo.com": "smtp.mail.yahoo.com",
        "ymail.com": "smtp.mail.yahoo.com",
        "icloud.com": "smtp.mail.me.com",
        "zoho.com": "smtp.zoho.com",
    }
    return mapping.get(dom, f"smtp.{dom}" if dom else "")


def resolve_imap_host_from_email(user_email: str) -> str:
    dom = user_email.split("@")[-1].lower().strip()
    mapping = {
        "gmail.com": "imap.gmail.com",
        "googlemail.com": "imap.gmail.com",
        "outlook.com": "outlook.office365.com",
        "hotmail.com": "outlook.office365.com",
        "live.com": "outlook.office365.com",
        "yahoo.com": "imap.mail.yahoo.com",
        "ymail.com": "imap.mail.yahoo.com",
        "icloud.com": "imap.mail.me.com",
        "zoho.com": "imap.zoho.com",
    }
    return mapping.get(dom, f"imap.{dom}" if dom else "")


def parse_smtp_line(raw: str) -> Optional[Dict[str, Any]]:
    line = raw.strip()
    if not line or line.startswith("#"):
        return None
    parts = [p.strip() for p in line.split("|")]
    while parts and parts[-1] == "":
        parts.pop()
    if len(parts) < 2:
        return None

    # Format 2: username|password| or user|pass|port
    if "@" in parts[0]:
        username = parts[0]
        password = parts[1]
        if not username or not password:
            return None
        explicit_port = None
        if len(parts) >= 3 and parts[2].isdigit():
            explicit_port = int(parts[2])
        host = resolve_smtp_host_from_email(username)
        if not host:
            return None
        return {
            "host": host,
            "username": username,
            "password": password,
            "port": explicit_port,
            "mail_from": username,
        }

    # Format 1: host|username|password[|port|from]
    if len(parts) >= 3:
        host, username, password = parts[0], parts[1], parts[2]
        if not host or not username or not password:
            return None
        explicit_port = int(parts[3]) if len(parts) >= 4 and parts[3].isdigit() else None
        mail_from = parts[4] if len(parts) >= 5 and "@" in parts[4] else username
        return {
            "host": host,
            "username": username,
            "password": password,
            "port": explicit_port,
            "mail_from": mail_from,
        }
    return None


def parse_imap_line(raw: str) -> Optional[Dict[str, str]]:
    line = raw.strip()
    if not line or line.startswith("#"):
        return None
    parts = [p.strip() for p in line.split("|")]
    while parts and parts[-1] == "":
        parts.pop()
    if len(parts) < 2:
        return None

    if "@" in parts[0]:
        user_email, password = parts[0], parts[1]
        if not user_email or not password:
            return None
        return {
            "host": resolve_imap_host_from_email(user_email),
            "email": user_email,
            "password": password,
        }

    if len(parts) >= 3:
        host, user_email, password = parts[0], parts[1], parts[2]
        if not host or not user_email or not password:
            return None
        if host.startswith("smtp."):
            host = "imap." + host[5:]
        return {"host": host, "email": user_email, "password": password}

    return None


def test_single_smtp(
    entry: Dict[str, Any],
    mail_to: str,
    timeout_sec: int,
    dry_run: bool,
) -> Tuple[bool, Optional[int], str]:
    import smtplib

    ports = [entry["port"]] if entry["port"] else [587, 465, 2525]
    last_err = "Connection failed"
    ctx = ssl.create_default_context()

    for port in ports:
        server = None
        try:
            if port == 465:
                server = smtplib.SMTP_SSL(entry["host"], port, timeout=timeout_sec, context=ctx)
                server.ehlo()
            else:
                server = smtplib.SMTP(entry["host"], port, timeout=timeout_sec)
                server.ehlo()
                try:
                    server.starttls(context=ctx)
                    server.ehlo()
                except smtplib.SMTPNotSupportedError:
                    pass

            server.login(entry["username"], entry["password"])

            if not dry_run and mail_to and "@" in mail_to:
                msg = EmailMessage()
                msg["Subject"] = f"MH.it SMTP Check ({entry['username']})"
                msg["From"] = entry["mail_from"]
                msg["To"] = mail_to
                msg.set_content(f"Verified SMTP delivery from {entry['host']}:{port} at {datetime.now(timezone.utc).isoformat()}")
                server.send_message(msg)

            try:
                server.quit()
            except Exception:
                pass
            return True, port, "Auth OK (Dry-Run)" if dry_run else "Test Mail Sent"

        except smtplib.SMTPAuthenticationError as exc:
            return False, port, f"Auth failed: {exc.smtp_code} {exc.smtp_error.decode(errors='ignore') if isinstance(exc.smtp_error, bytes) else exc.smtp_error}"
        except Exception as exc:
            last_err = f"{type(exc).__name__}: {exc}"
            if server is not None:
                try:
                    server.close()
                except Exception:
                    pass
            # If internet died completely, surface immediately
            if is_network_drop_message(last_err):
                break

    return False, entry["port"], last_err


def decode_mime_str(val: Optional[str]) -> str:
    if not val:
        return ""
    parts = decode_header(val)
    out: List[str] = []
    for chunk, charset in parts:
        if isinstance(chunk, bytes):
            out.append(chunk.decode(charset or "utf-8", errors="ignore"))
        else:
            out.append(str(chunk))
    return "".join(out).strip()


EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")


def extract_imap_account(
    entry: Dict[str, str],
    folder_mode: str,
    max_msgs: int,
    domain_filter: str,
    lowercase_emails: bool,
    timeout_sec: int = 20,
) -> Tuple[bool, str, List[Tuple[str, str, str]], str]:
    host = entry["host"]
    user_email = entry["email"]
    password = entry["password"]
    ctx = ssl.create_default_context()
    mail: Optional[imaplib.IMAP4_SSL] = None
    found: Dict[str, Tuple[str, str]] = {}

    try:
        mail = imaplib.IMAP4_SSL(host, 993, ssl_context=ctx, timeout=timeout_sec)
        mail.login(user_email, password)

        # Discover folders to scan
        targets: List[str] = []
        if folder_mode in ("BOTH", "INBOX"):
            targets.append("INBOX")

        if folder_mode in ("BOTH", "SENT"):
            typ, listed = mail.list()
            sent_candidates = []
            if typ == "OK" and listed:
                for raw_item in listed:
                    text_item = raw_item.decode("utf-8", errors="ignore") if isinstance(raw_item, bytes) else str(raw_item)
                    if "\\Sent" in text_item or "sent" in text_item.lower():
                        m = re.search(r'"([^"]+)"\s*$', text_item)
                        folder_name = m.group(1) if m else text_item.split()[-1].strip('"')
                        if folder_name not in sent_candidates:
                            sent_candidates.append(folder_name)
            for fallback in ("[Gmail]/Sent Mail", "Sent", "Sent Items", "Sent Messages", "INBOX.Sent"):
                if fallback not in sent_candidates:
                    sent_candidates.append(fallback)
            targets.extend(sent_candidates[:3])

        dom_filter_clean = domain_filter.strip().lower()
        scanned_any = False

        for folder in targets:
            try:
                typ, _ = mail.select(f'"{folder}"', readonly=True)
                if typ != "OK":
                    typ, _ = mail.select(folder, readonly=True)
                if typ != "OK":
                    continue
                scanned_any = True
                typ_search, msg_data = mail.search(None, "ALL")
                if typ_search != "OK" or not msg_data or not msg_data[0]:
                    continue
                uids = msg_data[0].split()
                if max_msgs > 0 and len(uids) > max_msgs:
                    uids = uids[-max_msgs:]

                # Fetch headers in clean batches of 150
                batch_size = 150
                for start in range(0, len(uids), batch_size):
                    batch = uids[start : start + batch_size]
                    id_range = b",".join(batch)
                    f_typ, f_data = mail.fetch(id_range, "(BODY.PEEK[HEADER.FIELDS (FROM TO CC REPLY-TO)])")
                    if f_typ != "OK" or not f_data:
                        continue
                    for item in f_data:
                        if not isinstance(item, tuple) or len(item) < 2:
                            continue
                        raw_hdr = item[1]
                        if not isinstance(raw_hdr, bytes):
                            continue
                        msg = email.message_from_bytes(raw_hdr)
                        header_vals = [
                            decode_mime_str(msg.get("From")),
                            decode_mime_str(msg.get("To")),
                            decode_mime_str(msg.get("Cc")),
                            decode_mime_str(msg.get("Reply-To")),
                        ]
                        for name_part, addr in getaddresses(header_vals):
                            addr_clean = addr.strip()
                            if lowercase_emails:
                                addr_clean = addr_clean.lower()
                            if not EMAIL_REGEX.fullmatch(addr_clean):
                                continue
                            if dom_filter_clean and dom_filter_clean not in addr_clean.lower():
                                continue
                            domain_part = addr_clean.split("@")[-1].lower()
                            key = addr_clean.lower()
                            if key not in found or (not found[key][0] and name_part):
                                found[key] = (name_part.strip() or "-", domain_part)
            except Exception:
                continue

        if not scanned_any and not found:
            return True, host, [], "Logged in (0 selectable folders)"

        pairs = [(email_k, name_dom[0], name_dom[1]) for email_k, name_dom in found.items()]
        return True, host, pairs, f"Extracted {len(pairs)} unique contact(s)"

    except imaplib.IMAP4.error as exc:
        return False, host, [], f"IMAP Auth/Protocol Error: {exc}"
    except Exception as exc:
        return False, host, [], f"{type(exc).__name__}: {exc}"
    finally:
        if mail is not None:
            try:
                mail.logout()
            except Exception:
                pass


# ==============================================================================
# Folder Scanner & Deduplication
# ==============================================================================

def scan_input_folder(folder_path: Optional[Path] = None) -> Dict[str, Any]:
    target = (folder_path or INPUT_DIR).resolve()
    target.mkdir(parents=True, exist_ok=True)
    seen = set()
    lines: List[str] = []
    files_scanned = 0
    for root_str, _, filenames in os.walk(target):
        for fname in sorted(filenames):
            ext = Path(fname).suffix.lower()
            if ext not in (".txt", ".csv", ".tsv", ".log"):
                continue
            files_scanned += 1
            fpath = Path(root_str) / fname
            try:
                content = fpath.read_text(encoding="utf-8", errors="ignore")
                for raw in content.splitlines():
                    line = raw.strip()
                    if not line or line.startswith("#"):
                        continue
                    if line not in seen:
                        seen.add(line)
                        lines.append(line)
            except OSError:
                continue
    return {
        "folder": str(target),
        "files_scanned": files_scanned,
        "total_unique_lines": len(lines),
        "lines": lines,
    }


# ==============================================================================
# Persistent Thread-Safe Runner Controller
# ==============================================================================

class MhItEngine:
    def __init__(self) -> None:
        ensure_directories()
        self.lock = threading.RLock()
        self.shutdown_event = threading.Event()
        self.session_log_file = SESSIONS_DIR / f"mh_it_session_{datetime.now().strftime('%Y%m%d')}.log"
        self.latest_log_file = SESSIONS_DIR / "mh_it_session_latest.log"

        self.smtp_state: Dict[str, Any] = self._load_checkpoint(
            SMTP_CHECKPOINT_FILE,
            {
                "state": "IDLE",
                "network_online": True,
                "retry_in_sec": 0,
                "status_message": "IDLE (Ready)",
                "total": 0,
                "done": 0,
                "ok": 0,
                "fail": 0,
                "pending": 0,
                "workers": 6,
                "timeout_sec": 12,
                "rate_per_sec": 0,
                "dry_run": True,
                "mail_to": "yourmail@mail.com",
                "raw_lines": [],
                "completed_indices": [],
                "valid_full": [],
                "valid_user_pass": [],
                "invalid_lines": [],
                "marketplace_rows": [],
                "recent_rows": [],
                "session_logs": [],
            },
        )
        self.imap_state: Dict[str, Any] = self._load_checkpoint(
            IMAP_CHECKPOINT_FILE,
            {
                "state": "IDLE",
                "network_online": True,
                "retry_in_sec": 0,
                "status_message": "IDLE (Ready)",
                "total": 0,
                "done": 0,
                "ok": 0,
                "fail": 0,
                "pending": 0,
                "workers": 6,
                "folder_mode": "BOTH",
                "max_msgs": 5000,
                "domain_filter": "",
                "lowercase_emails": True,
                "raw_accounts": [],
                "completed_indices": [],
                "valid_accounts": [],
                "contacts": [],  # list of [email, name, domain]
                "recent_logs": [],
                "session_logs": [],
            },
        )

        self.smtp_run_token = 0
        self.imap_run_token = 0
        self.smtp_thread: Optional[threading.Thread] = None
        self.imap_thread: Optional[threading.Thread] = None
        self.log("INFO", "MH.it Engine initialized cleanly (atomic disk persistence enabled).")

    def _load_checkpoint(self, path: Path, default_data: Dict[str, Any]) -> Dict[str, Any]:
        if path.exists():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                merged = {**default_data, **loaded}
                if merged.get("state") in ("RUNNING", "PAUSED_OFFLINE"):
                    merged["state"] = "STOPPED"
                    merged["status_message"] = f"RECOVERED CHECKPOINT ({merged.get('done', 0)}/{merged.get('total', 0)})"
                return merged
            except Exception:
                pass
        return dict(default_data)

    def log(self, level: str, msg: str, target_job: str = "both") -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        line = f"[{ts}] [{level}] {msg}"
        with self.lock:
            if target_job in ("both", "smtp"):
                self.smtp_state["session_logs"] = ([line] + self.smtp_state.get("session_logs", []))[:150]
            if target_job in ("both", "imap"):
                self.imap_state["session_logs"] = ([line] + self.imap_state.get("session_logs", []))[:150]
            try:
                with open(self.session_log_file, "a", encoding="utf-8") as fh:
                    fh.write(line + "\n")
                latest = "\n".join(self.smtp_state["session_logs"][:80] + self.imap_state["session_logs"][:80]) + "\n"
                atomic_write_text(self.latest_log_file, latest)
            except OSError:
                pass

    def flush_smtp_outputs_and_state(self, with_outputs: bool = True) -> None:
        with self.lock:
            st = self.smtp_state
            st["pending"] = max(0, st["total"] - len(st["completed_indices"]))
            if with_outputs:
                valid_full = list(dict.fromkeys(st["valid_full"]))
                valid_up = list(dict.fromkeys(st["valid_user_pass"]))
                inv = list(dict.fromkeys(st["invalid_lines"]))
                atomic_write_text(OUTPUT_DIR / "working_smtp_full.txt", ("\n".join(valid_full) + "\n") if valid_full else "")
                atomic_write_text(OUTPUT_DIR / "working_user_pass.txt", ("\n".join(valid_up) + "\n") if valid_up else "")
                atomic_write_text(OUTPUT_DIR / "invalid_smtp.txt", ("\n".join(inv) + "\n") if inv else "")

                csv_buf = ["host,username,port,status,tested_at"]
                seen_csv = set()
                for row in st["marketplace_rows"]:
                    key = f"{row['host']}|{row['username']}|{row['port']}|{row['status']}".lower()
                    if key in seen_csv:
                        continue
                    seen_csv.add(key)
                    vals = [csv_safe(row["host"]), csv_safe(row["username"]), csv_safe(str(row["port"])), csv_safe(row["status"]), csv_safe(row["tested_at"])]
                    csv_buf.append(",".join('"' + v.replace('"', '""') + '"' for v in vals))
                atomic_write_text(OUTPUT_DIR / "marketplace_smtp.csv", "\n".join(csv_buf) + "\n")

            checkpoint_copy = dict(st)
            checkpoint_copy["recent_rows"] = st["recent_rows"][:250]
            atomic_write_json(SMTP_CHECKPOINT_FILE, checkpoint_copy)

    def flush_imap_outputs_and_state(self, with_outputs: bool = True) -> None:
        with self.lock:
            st = self.imap_state
            st["pending"] = max(0, st["total"] - len(st["completed_indices"]))
            if with_outputs:
                contacts = st["contacts"]
                emails_only = list(dict.fromkeys(c[0] for c in contacts))
                atomic_write_text(ALL_DATA_DIR / "all_extracted_emails.txt", ("\n".join(emails_only) + "\n") if emails_only else "")

                csv_buf = ["email,name,domain"]
                for em, nm, dom in contacts:
                    vals = [csv_safe(em), csv_safe(nm), csv_safe(dom)]
                    csv_buf.append(",".join('"' + v.replace('"', '""') + '"' for v in vals))
                atomic_write_text(ALL_DATA_DIR / "all_extracted_contacts.csv", "\n".join(csv_buf) + "\n")

                valid_acc = list(dict.fromkeys(st["valid_accounts"]))
                atomic_write_text(OUTPUT_DIR / "working_imap_accounts.txt", ("\n".join(valid_acc) + "\n") if valid_acc else "")

            checkpoint_copy = dict(st)
            checkpoint_copy["recent_logs"] = st["recent_logs"][:250]
            atomic_write_json(IMAP_CHECKPOINT_FILE, checkpoint_copy)

    def get_snapshot(self) -> Dict[str, Any]:
        with self.lock:
            return {
                "app_root": str(APP_ROOT),
                "onedrive_warning": is_onedrive_path(APP_ROOT),
                "smtp": {
                    **self.smtp_state,
                    "recent_rows": self.smtp_state["recent_rows"][:200],
                    "raw_lines_count": len(self.smtp_state["raw_lines"]),
                },
                "imap": {
                    **self.imap_state,
                    "recent_logs": self.imap_state["recent_logs"][:200],
                    "contacts_count": len(self.imap_state["contacts"]),
                    "contacts_preview": self.imap_state["contacts"][:250],
                },
            }

    # ----------------- SMTP Background Runner -----------------

    def start_smtp(
        self,
        raw_lines: List[str],
        workers: int = 6,
        timeout_sec: int = 12,
        rate_per_sec: float = 0.0,
        dry_run: bool = True,
        mail_to: str = "yourmail@mail.com",
        resume: bool = False,
    ) -> Dict[str, Any]:
        clean = list(dict.fromkeys(l.strip() for l in raw_lines if l.strip() and not l.strip().startswith("#")))
        if not clean:
            raise ValueError("No valid SMTP input lines provided.")

        with self.lock:
            self.smtp_run_token += 1
            my_token = self.smtp_run_token
            workers = max(1, min(20, int(workers)))
            timeout_sec = max(3, min(60, int(timeout_sec)))

            can_resume = (
                resume
                and len(self.smtp_state["raw_lines"]) == len(clean)
                and len(self.smtp_state["completed_indices"]) < len(clean)
            )
            if not can_resume:
                self.smtp_state.update(
                    {
                        "state": "RUNNING",
                        "network_online": True,
                        "retry_in_sec": 0,
                        "status_message": f"RUNNING ({workers} workers · 0/{len(clean)})",
                        "total": len(clean),
                        "done": 0,
                        "ok": 0,
                        "fail": 0,
                        "pending": len(clean),
                        "workers": workers,
                        "timeout_sec": timeout_sec,
                        "rate_per_sec": rate_per_sec,
                        "dry_run": dry_run,
                        "mail_to": mail_to,
                        "raw_lines": clean,
                        "completed_indices": [],
                        "valid_full": [],
                        "valid_user_pass": [],
                        "invalid_lines": [],
                        "marketplace_rows": [],
                        "recent_rows": [],
                    }
                )
            else:
                self.smtp_state.update(
                    {
                        "state": "RUNNING",
                        "network_online": True,
                        "retry_in_sec": 0,
                        "workers": workers,
                        "timeout_sec": timeout_sec,
                        "rate_per_sec": rate_per_sec,
                        "dry_run": dry_run,
                        "mail_to": mail_to,
                        "status_message": f"RESUMED ({self.smtp_state['done']}/{len(clean)})",
                    }
                )

        self.log("INFO", f"{'Resumed' if can_resume else 'Started'} SMTP batch: {self.smtp_state['done']}/{len(clean)}, workers={workers}", "smtp")
        self.flush_smtp_outputs_and_state(True)

        t = threading.Thread(target=self._run_smtp_loop, args=(my_token,), daemon=True)
        self.smtp_thread = t
        t.start()
        return self.get_snapshot()["smtp"]

    def _run_smtp_loop(self, my_token: int) -> None:
        with self.lock:
            done_set = set(self.smtp_state["completed_indices"])
            queue: List[int] = [i for i in range(len(self.smtp_state["raw_lines"])) if i not in done_set]
            workers = self.smtp_state["workers"]
            timeout_sec = self.smtp_state["timeout_sec"]
            rate_per_sec = float(self.smtp_state["rate_per_sec"] or 0.0)
            dry_run = bool(self.smtp_state["dry_run"])
            mail_to = str(self.smtp_state["mail_to"] or "")

        q_lock = threading.Lock()
        net_lock = threading.Lock()
        flush_counter = [0]
        last_dispatch = [0.0]

        def ensure_online_or_pause() -> bool:
            with net_lock:
                if self.smtp_run_token != my_token or self.shutdown_event.is_set():
                    return False
                if probe_internet():
                    return True
                backoff = 5
                self.log("WARN", "Internet/DNS drop detected! Pausing SMTP workers safely without losing pending items.", "smtp")
                with self.lock:
                    self.smtp_state["state"] = "PAUSED_OFFLINE"
                    self.smtp_state["network_online"] = False
                self.flush_smtp_outputs_and_state(True)

                while self.smtp_run_token == my_token and not self.shutdown_event.is_set():
                    for rem in range(backoff, 0, -1):
                        if self.smtp_run_token != my_token or self.shutdown_event.is_set():
                            return False
                        with self.lock:
                            self.smtp_state["retry_in_sec"] = rem
                            self.smtp_state["status_message"] = f"OFFLINE — Auto-resume check in {rem}s (Pending: {self.smtp_state['pending']})"
                        time.sleep(1.0)
                    if probe_internet():
                        with self.lock:
                            self.smtp_state["state"] = "RUNNING"
                            self.smtp_state["network_online"] = True
                            self.smtp_state["retry_in_sec"] = 0
                            self.smtp_state["status_message"] = f"RUNNING ({self.smtp_state['done']}/{self.smtp_state['total']})"
                        self.log("INFO", "Internet restored! Auto-resuming pending SMTP checks.", "smtp")
                        self.flush_smtp_outputs_and_state(False)
                        return True
                    backoff = min(20, backoff + 5)
                return False

        def worker_fn() -> None:
            while self.smtp_run_token == my_token and not self.shutdown_event.is_set():
                with self.lock:
                    if self.smtp_state["state"] == "PAUSED_OFFLINE":
                        paused = True
                    else:
                        paused = False
                if paused:
                    time.sleep(0.35)
                    continue

                with q_lock:
                    if not queue:
                        return
                    idx = queue.pop(0)
                    if rate_per_sec > 0:
                        min_gap = 1.0 / rate_per_sec
                        elapsed = time.monotonic() - last_dispatch[0]
                        if elapsed < min_gap:
                            time.sleep(min_gap - elapsed)
                        last_dispatch[0] = time.monotonic()

                with self.lock:
                    raw_line = self.smtp_state["raw_lines"][idx]

                try:
                    parsed = parse_smtp_line(raw_line)
                    if not parsed:
                        with self.lock:
                            self.smtp_state["completed_indices"].append(idx)
                            self.smtp_state["done"] += 1
                            self.smtp_state["fail"] += 1
                            self.smtp_state["invalid_lines"].append(f"{redact_line(raw_line)} # Invalid format")
                            self.smtp_state["recent_rows"].insert(0, {"status": "FAIL", "host": "-", "username": redact_line(raw_line), "port": "-", "detail": "Invalid format"})
                    else:
                        ok, used_port, detail = test_single_smtp(parsed, mail_to, timeout_sec, dry_run)
                        if self.smtp_run_token != my_token or self.shutdown_event.is_set():
                            with q_lock:
                                queue.insert(0, idx)
                            return

                        if not ok and is_network_drop_message(detail):
                            if ensure_online_or_pause():
                                with q_lock:
                                    queue.insert(0, idx)
                                continue
                            with q_lock:
                                queue.insert(0, idx)
                            return

                        now_iso = datetime.now(timezone.utc).isoformat()
                        with self.lock:
                            st = self.smtp_state
                            st["completed_indices"].append(idx)
                            st["done"] += 1
                            if ok:
                                st["ok"] += 1
                                st["valid_full"].append(f"{parsed['host']}|{parsed['username']}|{parsed['password']}")
                                st["valid_user_pass"].append(f"{parsed['username']}|{parsed['password']}")
                                st["marketplace_rows"].append({"host": parsed["host"], "username": parsed["username"], "port": used_port or 587, "status": "WORKING", "tested_at": now_iso})
                                st["recent_rows"].insert(0, {"status": "VALID", "host": parsed["host"], "username": parsed["username"], "port": used_port or "-", "detail": detail})
                                self.log("INFO", f"VALID {parsed['username']} via {parsed['host']}:{used_port}", "smtp")
                            else:
                                st["fail"] += 1
                                st["invalid_lines"].append(f"{redact_line(raw_line)} # {detail}")
                                st["marketplace_rows"].append({"host": parsed["host"], "username": parsed["username"], "port": used_port or "-", "status": "INVALID", "tested_at": now_iso})
                                st["recent_rows"].insert(0, {"status": "FAIL", "host": parsed["host"], "username": parsed["username"], "port": used_port or "-", "detail": detail})
                                self.log("WARN", f"FAIL {parsed['username']} ({detail[:80]})", "smtp")
                except Exception as exc:
                    err_txt = str(exc)
                    if is_network_drop_message(err_txt):
                        if ensure_online_or_pause():
                            with q_lock:
                                queue.insert(0, idx)
                            continue
                        with q_lock:
                            queue.insert(0, idx)
                        return
                    with self.lock:
                        self.smtp_state["completed_indices"].append(idx)
                        self.smtp_state["done"] += 1
                        self.smtp_state["fail"] += 1
                        self.smtp_state["invalid_lines"].append(f"{redact_line(raw_line)} # {err_txt}")
                    self.log("ERROR", f"Item exception on {redact_line(raw_line)}: {err_txt}", "smtp")

                with self.lock:
                    self.smtp_state["recent_rows"] = self.smtp_state["recent_rows"][:300]
                    self.smtp_state["pending"] = max(0, self.smtp_state["total"] - len(self.smtp_state["completed_indices"]))
                    if self.smtp_state["state"] == "RUNNING":
                        self.smtp_state["status_message"] = f"RUNNING ({self.smtp_state['done']}/{self.smtp_state['total']})"
                    flush_counter[0] += 1
                    should_flush = flush_counter[0] >= 3
                    if should_flush:
                        flush_counter[0] = 0
                if should_flush:
                    self.flush_smtp_outputs_and_state(True)

        actual_workers = min(workers, max(1, len(queue)))
        with concurrent.futures.ThreadPoolExecutor(max_workers=actual_workers, thread_name_prefix="smtp_w") as pool:
            futures = [pool.submit(worker_fn) for _ in range(actual_workers)]
            concurrent.futures.wait(futures)

        with self.lock:
            if self.smtp_run_token == my_token:
                if len(self.smtp_state["completed_indices"]) >= self.smtp_state["total"] and self.smtp_state["total"] > 0:
                    self.smtp_state["state"] = "COMPLETED"
                    self.smtp_state["status_message"] = f"COMPLETED ({self.smtp_state['ok']} Valid · {self.smtp_state['fail']} Failed)"
                    self.log("INFO", f"SMTP run completed cleanly ({self.smtp_state['ok']}/{self.smtp_state['total']} valid).", "smtp")
                elif self.smtp_state["state"] in ("RUNNING", "PAUSED_OFFLINE"):
                    self.smtp_state["state"] = "STOPPED"
                    self.smtp_state["status_message"] = f"STOPPED (Checkpoint: {self.smtp_state['done']}/{self.smtp_state['total']})"
        self.flush_smtp_outputs_and_state(True)

    def stop_smtp(self) -> Dict[str, Any]:
        with self.lock:
            self.smtp_run_token += 1
            if self.smtp_state["state"] in ("RUNNING", "PAUSED_OFFLINE"):
                self.smtp_state["state"] = "STOPPED"
                self.smtp_state["network_online"] = True
                self.smtp_state["retry_in_sec"] = 0
                self.smtp_state["status_message"] = f"STOPPED (Checkpoint: {self.smtp_state['done']}/{self.smtp_state['total']})"
        self.log("WARN", "SMTP run stopped cleanly by operator (checkpoint saved).", "smtp")
        self.flush_smtp_outputs_and_state(True)
        return self.get_snapshot()["smtp"]

    # ----------------- IMAP Background Runner -----------------

    def start_imap(
        self,
        raw_accounts: List[str],
        workers: int = 6,
        folder_mode: str = "BOTH",
        max_msgs: int = 5000,
        domain_filter: str = "",
        lowercase_emails: bool = True,
        resume: bool = False,
    ) -> Dict[str, Any]:
        clean = list(dict.fromkeys(l.strip() for l in raw_accounts if l.strip() and not l.strip().startswith("#")))
        if not clean:
            raise ValueError("No valid IMAP account lines provided.")

        with self.lock:
            self.imap_run_token += 1
            my_token = self.imap_run_token
            workers = max(1, min(15, int(workers)))
            max_msgs = max(50, min(100000, int(max_msgs)))

            can_resume = (
                resume
                and len(self.imap_state["raw_accounts"]) == len(clean)
                and len(self.imap_state["completed_indices"]) < len(clean)
            )
            if not can_resume:
                self.imap_state.update(
                    {
                        "state": "RUNNING",
                        "network_online": True,
                        "retry_in_sec": 0,
                        "status_message": f"RUNNING ({workers} workers · 0/{len(clean)})",
                        "total": len(clean),
                        "done": 0,
                        "ok": 0,
                        "fail": 0,
                        "pending": len(clean),
                        "workers": workers,
                        "folder_mode": folder_mode,
                        "max_msgs": max_msgs,
                        "domain_filter": domain_filter,
                        "lowercase_emails": lowercase_emails,
                        "raw_accounts": clean,
                        "completed_indices": [],
                        "valid_accounts": [],
                        "contacts": [],
                        "recent_logs": [],
                    }
                )
            else:
                self.imap_state.update(
                    {
                        "state": "RUNNING",
                        "network_online": True,
                        "retry_in_sec": 0,
                        "workers": workers,
                        "folder_mode": folder_mode,
                        "max_msgs": max_msgs,
                        "domain_filter": domain_filter,
                        "lowercase_emails": lowercase_emails,
                        "status_message": f"RESUMED ({self.imap_state['done']}/{len(clean)})",
                    }
                )

        self.log("INFO", f"{'Resumed' if can_resume else 'Started'} IMAP extraction: {self.imap_state['done']}/{len(clean)}, workers={workers}", "imap")
        self.flush_imap_outputs_and_state(True)

        t = threading.Thread(target=self._run_imap_loop, args=(my_token,), daemon=True)
        self.imap_thread = t
        t.start()
        return self.get_snapshot()["imap"]

    def _run_imap_loop(self, my_token: int) -> None:
        with self.lock:
            done_set = set(self.imap_state["completed_indices"])
            queue: List[int] = [i for i in range(len(self.imap_state["raw_accounts"])) if i not in done_set]
            workers = self.imap_state["workers"]
            folder_mode = self.imap_state["folder_mode"]
            max_msgs = self.imap_state["max_msgs"]
            domain_filter = self.imap_state["domain_filter"]
            lowercase_emails = bool(self.imap_state["lowercase_emails"])
            seen_emails = set(c[0].lower() for c in self.imap_state["contacts"])

        q_lock = threading.Lock()
        net_lock = threading.Lock()
        flush_counter = [0]

        def ensure_online_or_pause() -> bool:
            with net_lock:
                if self.imap_run_token != my_token or self.shutdown_event.is_set():
                    return False
                if probe_internet():
                    return True
                backoff = 5
                self.log("WARN", "Internet/DNS drop detected during IMAP extraction! Pausing safely.", "imap")
                with self.lock:
                    self.imap_state["state"] = "PAUSED_OFFLINE"
                    self.imap_state["network_online"] = False
                self.flush_imap_outputs_and_state(True)

                while self.imap_run_token == my_token and not self.shutdown_event.is_set():
                    for rem in range(backoff, 0, -1):
                        if self.imap_run_token != my_token or self.shutdown_event.is_set():
                            return False
                        with self.lock:
                            self.imap_state["retry_in_sec"] = rem
                            self.imap_state["status_message"] = f"OFFLINE — Auto-resume check in {rem}s (Pending: {self.imap_state['pending']})"
                        time.sleep(1.0)
                    if probe_internet():
                        with self.lock:
                            self.imap_state["state"] = "RUNNING"
                            self.imap_state["network_online"] = True
                            self.imap_state["retry_in_sec"] = 0
                            self.imap_state["status_message"] = f"RUNNING ({self.imap_state['done']}/{self.imap_state['total']})"
                        self.log("INFO", "Internet restored! Auto-resuming pending IMAP extraction.", "imap")
                        self.flush_imap_outputs_and_state(False)
                        return True
                    backoff = min(20, backoff + 5)
                return False

        def worker_fn() -> None:
            while self.imap_run_token == my_token and not self.shutdown_event.is_set():
                with self.lock:
                    paused = self.imap_state["state"] == "PAUSED_OFFLINE"
                if paused:
                    time.sleep(0.35)
                    continue

                with q_lock:
                    if not queue:
                        return
                    idx = queue.pop(0)

                with self.lock:
                    raw_acc = self.imap_state["raw_accounts"][idx]

                try:
                    parsed = parse_imap_line(raw_acc)
                    if not parsed:
                        with self.lock:
                            self.imap_state["completed_indices"].append(idx)
                            self.imap_state["done"] += 1
                            self.imap_state["fail"] += 1
                            self.imap_state["recent_logs"].insert(0, {"status": "FAIL", "account": redact_line(raw_acc), "found": 0, "detail": "Invalid format"})
                    else:
                        ok, host_used, pairs, detail = extract_imap_account(parsed, folder_mode, max_msgs, domain_filter, lowercase_emails)
                        if self.imap_run_token != my_token or self.shutdown_event.is_set():
                            with q_lock:
                                queue.insert(0, idx)
                            return

                        if not ok and is_network_drop_message(detail):
                            if ensure_online_or_pause():
                                with q_lock:
                                    queue.insert(0, idx)
                                continue
                            with q_lock:
                                queue.insert(0, idx)
                            return

                        with self.lock:
                            st = self.imap_state
                            st["completed_indices"].append(idx)
                            st["done"] += 1
                            if ok:
                                st["ok"] += 1
                                st["valid_accounts"].append(raw_acc)
                                for em, nm, dom in pairs:
                                    key = em.lower()
                                    if key not in seen_emails:
                                        seen_emails.add(key)
                                        st["contacts"].append([em, nm, dom])
                                st["recent_logs"].insert(0, {"status": "OK", "account": parsed["email"], "found": len(pairs), "detail": f"{host_used}: {detail}"})
                                self.log("INFO", f"IMAP OK {parsed['email']} -> {len(pairs)} contacts", "imap")
                            else:
                                st["fail"] += 1
                                st["recent_logs"].insert(0, {"status": "FAIL", "account": parsed["email"], "found": 0, "detail": detail})
                                self.log("WARN", f"IMAP FAIL {parsed['email']}: {detail[:80]}", "imap")
                except Exception as exc:
                    err_txt = str(exc)
                    if is_network_drop_message(err_txt):
                        if ensure_online_or_pause():
                            with q_lock:
                                queue.insert(0, idx)
                            continue
                        with q_lock:
                            queue.insert(0, idx)
                        return
                    with self.lock:
                        self.imap_state["completed_indices"].append(idx)
                        self.imap_state["done"] += 1
                        self.imap_state["fail"] += 1
                    self.log("ERROR", f"IMAP exception on {redact_line(raw_acc)}: {err_txt}", "imap")

                with self.lock:
                    self.imap_state["recent_logs"] = self.imap_state["recent_logs"][:300]
                    self.imap_state["pending"] = max(0, self.imap_state["total"] - len(self.imap_state["completed_indices"]))
                    if self.imap_state["state"] == "RUNNING":
                        self.imap_state["status_message"] = f"RUNNING ({self.imap_state['done']}/{self.imap_state['total']} · {len(self.imap_state['contacts'])} contacts)"
                    flush_counter[0] += 1
                    should_flush = flush_counter[0] >= 2
                    if should_flush:
                        flush_counter[0] = 0
                if should_flush:
                    self.flush_imap_outputs_and_state(True)

        actual_workers = min(workers, max(1, len(queue)))
        with concurrent.futures.ThreadPoolExecutor(max_workers=actual_workers, thread_name_prefix="imap_w") as pool:
            futures = [pool.submit(worker_fn) for _ in range(actual_workers)]
            concurrent.futures.wait(futures)

        with self.lock:
            if self.imap_run_token == my_token:
                if len(self.imap_state["completed_indices"]) >= self.imap_state["total"] and self.imap_state["total"] > 0:
                    self.imap_state["state"] = "COMPLETED"
                    self.imap_state["status_message"] = f"COMPLETED ({self.imap_state['ok']}/{self.imap_state['total']} OK · {len(self.imap_state['contacts'])} contacts)"
                    self.log("INFO", f"IMAP extraction complete: {len(self.imap_state['contacts'])} unique contacts saved.", "imap")
                elif self.imap_state["state"] in ("RUNNING", "PAUSED_OFFLINE"):
                    self.imap_state["state"] = "STOPPED"
                    self.imap_state["status_message"] = f"STOPPED (Checkpoint: {self.imap_state['done']}/{self.imap_state['total']})"
        self.flush_imap_outputs_and_state(True)

    def stop_imap(self) -> Dict[str, Any]:
        with self.lock:
            self.imap_run_token += 1
            if self.imap_state["state"] in ("RUNNING", "PAUSED_OFFLINE"):
                self.imap_state["state"] = "STOPPED"
                self.imap_state["network_online"] = True
                self.imap_state["retry_in_sec"] = 0
                self.imap_state["status_message"] = f"STOPPED (Checkpoint: {self.imap_state['done']}/{self.imap_state['total']})"
        self.log("WARN", "IMAP run stopped cleanly by operator (checkpoint saved).", "imap")
        self.flush_imap_outputs_and_state(True)
        return self.get_snapshot()["imap"]

    def shutdown_gracefully(self) -> None:
        self.shutdown_event.set()
        with self.lock:
            self.smtp_run_token += 1
            self.imap_run_token += 1
            if self.smtp_state["state"] in ("RUNNING", "PAUSED_OFFLINE"):
                self.smtp_state["state"] = "STOPPED"
                self.smtp_state["status_message"] = f"STOPPED ON EXIT ({self.smtp_state['done']}/{self.smtp_state['total']})"
            if self.imap_state["state"] in ("RUNNING", "PAUSED_OFFLINE"):
                self.imap_state["state"] = "STOPPED"
                self.imap_state["status_message"] = f"STOPPED ON EXIT ({self.imap_state['done']}/{self.imap_state['total']})"
        for t in (self.smtp_thread, self.imap_thread):
            if t and t.is_alive():
                t.join(timeout=2.5)
        self.flush_smtp_outputs_and_state(True)
        self.flush_imap_outputs_and_state(True)
        self.log("INFO", "Graceful shutdown flushed all checkpoints & output files cleanly.")


# ==============================================================================
# Decoupled Local Web Dashboard (http://127.0.0.1:8787)
# ==============================================================================

DASHBOARD_HTML = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>MH.it Desktop Automation Dashboard</title>
  <style>
    :root { color-scheme: dark; --bg: #0b1120; --card: #111a2e; --border: #1e293b; --text: #e2e8f0; --muted: #94a3b8; --green: #10b981; --blue: #0ea5e9; --amber: #f59e0b; --red: #ef4444; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; background: var(--bg); color: var(--text); padding: 20px; }
    .wrap { max-width: 1200px; margin: 0 auto; display: grid; gap: 16px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
    .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
    .stat { background: #0f172a; border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
    .stat label { display: block; font-size: 11px; color: var(--muted); text-transform: uppercase; }
    .stat b { font-size: 22px; display: block; margin-top: 4px; }
    textarea, input, select { width: 100%; background: #090e1a; color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 10px; font-family: ui-monospace, monospace; font-size: 12px; }
    button { border: none; border-radius: 8px; padding: 9px 14px; font-weight: 600; font-size: 12px; cursor: pointer; color: #fff; }
    .btn-green { background: var(--green); } .btn-blue { background: var(--blue); } .btn-amber { background: var(--amber); color: #0b1120; } .btn-red { background: var(--red); } .btn-muted { background: #334155; }
    .pill-ok { color: #34d399; font-weight: 700; } .pill-off { color: #fbbf24; font-weight: 700; }
    pre { background: #070b14; border: 1px solid var(--border); border-radius: 8px; padding: 10px; max-height: 220px; overflow: auto; font-size: 11px; font-family: ui-monospace, monospace; margin: 0; }
    .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; }
    .banner { background: rgba(245,158,11,.15); border: 1px solid rgba(245,158,11,.4); color: #fde68a; padding: 10px 14px; border-radius: 10px; font-size: 12px; display:none; }
  </style>
</head>
<body>
<div class="wrap">
  <div id="odWarn" class="banner">Warning: Running inside OneDrive! Move this folder to a local non-OneDrive path like <b>C:\\MH_it\\</b> to prevent file locking errors.</div>
  <div class="card row">
    <div>
      <h2 style="margin:0;font-size:18px;">MH.it — Windows Desktop Automation & Local Dashboard</h2>
      <div style="font-size:12px;color:var(--muted);margin-top:4px;">Decoupled persistent engine · Navigating away or closing browser never interrupts background workers · Root: <span id="appRoot">-</span></div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn-muted" onclick="scanInputFolder()">Scan input/ Folder</button>
      <a href="/api/download?file=working_smtp_full.txt" style="text-decoration:none;"><button class="btn-muted">working_smtp_full.txt</button></a>
      <a href="/api/download?file=working_user_pass.txt" style="text-decoration:none;"><button class="btn-muted">working_user_pass.txt</button></a>
      <a href="/api/download?file=all_extracted_emails.txt" style="text-decoration:none;"><button class="btn-muted">all_extracted_emails.txt</button></a>
      <a href="/api/download?file=all_extracted_contacts.csv" style="text-decoration:none;"><button class="btn-muted">all_extracted_contacts.csv</button></a>
    </div>
  </div>

  <div class="grid2">
    <div class="card" style="display:grid;gap:12px;">
      <div class="row"><strong>Bulk SMTP Checker</strong><span id="smtpStatus" style="font-size:12px;font-family:monospace;">IDLE</span></div>
      <div class="stats">
        <div class="stat"><label>Total</label><b id="sTotal">0</b></div>
        <div class="stat"><label>Working</label><b id="sOk" style="color:var(--green)">0</b></div>
        <div class="stat"><label>Invalid</label><b id="sFail" style="color:var(--red)">0</b></div>
        <div class="stat"><label>Pending</label><b id="sPending" style="color:var(--amber)">0</b></div>
        <div class="stat"><label>Network</label><b id="sNet" class="pill-ok">ONLINE</b></div>
      </div>
      <textarea id="smtpInput" rows="6" placeholder="smtp.gmail.com|user@gmail.com|app_pass&#10;user@gmail.com|app_pass|"></textarea>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
        <div><label style="font-size:11px;color:var(--muted);">Workers (1-20)</label><input id="sWorkers" type="number" min="1" max="20" value="6" /></div>
        <div><label style="font-size:11px;color:var(--muted);">Timeout (sec)</label><input id="sTimeout" type="number" min="3" max="60" value="12" /></div>
        <div><label style="font-size:11px;color:var(--muted);">Mode</label><select id="sDryRun"><option value="true">Dry-Run (Auth Only)</option><option value="false">Live Send Test</option></select></div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn-green" onclick="startSmtp(false)">Start SMTP</button>
        <button class="btn-amber" onclick="startSmtp(true)">Resume Checkpoint</button>
        <button class="btn-red" onclick="stopJob('smtp')">Stop Cleanly</button>
      </div>
      <pre id="smtpLogs"></pre>
    </div>

    <div class="card" style="display:grid;gap:12px;">
      <div class="row"><strong>IMAP Contact Extractor (ALL DATA)</strong><span id="imapStatus" style="font-size:12px;font-family:monospace;">IDLE</span></div>
      <div class="stats">
        <div class="stat"><label>Accounts</label><b id="iTotal">0</b></div>
        <div class="stat"><label>OK / Contacts</label><b id="iOk" style="color:var(--blue)">0 / 0</b></div>
        <div class="stat"><label>Failed</label><b id="iFail" style="color:var(--red)">0</b></div>
        <div class="stat"><label>Pending</label><b id="iPending" style="color:var(--amber)">0</b></div>
        <div class="stat"><label>Network</label><b id="iNet" class="pill-ok">ONLINE</b></div>
      </div>
      <textarea id="imapInput" rows="6" placeholder="user@gmail.com|app_pass|&#10;imap.domain.com|user@domain.com|pass"></textarea>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
        <div><label style="font-size:11px;color:var(--muted);">Workers (1-15)</label><input id="iWorkers" type="number" min="1" max="15" value="6" /></div>
        <div><label style="font-size:11px;color:var(--muted);">Folders</label><select id="iFolder"><option value="BOTH">BOTH (Inbox+Sent)</option><option value="INBOX">INBOX</option><option value="SENT">SENT</option></select></div>
        <div><label style="font-size:11px;color:var(--muted);">Max Msgs</label><input id="iMaxMsgs" type="number" min="50" max="100000" value="5000" /></div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn-blue" onclick="startImap(false)">Start IMAP</button>
        <button class="btn-amber" onclick="startImap(true)">Resume Checkpoint</button>
        <button class="btn-red" onclick="stopJob('imap')">Stop Cleanly</button>
      </div>
      <pre id="imapLogs"></pre>
    </div>
  </div>
</div>
<script>
async function api(url, opts) {
  const res = await fetch(url, opts);
  return await res.json();
}
async function poll() {
  try {
    const d = await api('/api/status');
    document.getElementById('appRoot').textContent = d.app_root;
    document.getElementById('odWarn').style.display = d.onedrive_warning ? 'block' : 'none';
    const s = d.smtp;
    document.getElementById('smtpStatus').textContent = s.status_message;
    document.getElementById('sTotal').textContent = s.total;
    document.getElementById('sOk').textContent = s.ok;
    document.getElementById('sFail').textContent = s.fail;
    document.getElementById('sPending').textContent = s.pending;
    document.getElementById('sNet').textContent = s.network_online ? 'ONLINE' : 'OFFLINE (' + s.retry_in_sec + 's)';
    document.getElementById('sNet').className = s.network_online ? 'pill-ok' : 'pill-off';
    document.getElementById('smtpLogs').textContent = (s.session_logs || []).slice(0, 30).join('\\n');

    const i = d.imap;
    document.getElementById('imapStatus').textContent = i.status_message;
    document.getElementById('iTotal').textContent = i.total;
    document.getElementById('iOk').textContent = i.ok + ' / ' + (i.contacts_count || 0);
    document.getElementById('iFail').textContent = i.fail;
    document.getElementById('iPending').textContent = i.pending;
    document.getElementById('iNet').textContent = i.network_online ? 'ONLINE' : 'OFFLINE (' + i.retry_in_sec + 's)';
    document.getElementById('iNet').className = i.network_online ? 'pill-ok' : 'pill-off';
    document.getElementById('imapLogs').textContent = (i.session_logs || []).slice(0, 30).join('\\n');
  } catch (e) {}
}
async function startSmtp(resume) {
  const raw = document.getElementById('smtpInput').value.split(/\\r?\\n/);
  await api('/api/smtp/start', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      lines: raw, workers: Number(document.getElementById('sWorkers').value),
      timeout_sec: Number(document.getElementById('sTimeout').value),
      dry_run: document.getElementById('sDryRun').value === 'true', resume
    })
  });
  poll();
}
async function startImap(resume) {
  const raw = document.getElementById('imapInput').value.split(/\\r?\\n/);
  await api('/api/imap/start', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      accounts: raw, workers: Number(document.getElementById('iWorkers').value),
      folder_mode: document.getElementById('iFolder').value,
      max_msgs: Number(document.getElementById('iMaxMsgs').value), resume
    })
  });
  poll();
}
async function stopJob(kind) {
  await api('/api/stop/' + kind, { method: 'POST' });
  poll();
}
async function scanInputFolder() {
  const r = await api('/api/scan-input', { method: 'POST' });
  if (r.lines && r.lines.length) {
    document.getElementById('smtpInput').value = r.lines.join('\\n');
    document.getElementById('imapInput').value = r.lines.join('\\n');
  }
}
poll();
setInterval(poll, 1200);
</script>
</body>
</html>
"""


def start_web_server(engine: MhItEngine, port: int = DASHBOARD_PORT) -> Optional[http.server.ThreadingHTTPServer]:
    DOWNLOAD_MAP = {
        "working_smtp_full.txt": OUTPUT_DIR / "working_smtp_full.txt",
        "working_user_pass.txt": OUTPUT_DIR / "working_user_pass.txt",
        "invalid_smtp.txt": OUTPUT_DIR / "invalid_smtp.txt",
        "marketplace_smtp.csv": OUTPUT_DIR / "marketplace_smtp.csv",
        "working_imap_accounts.txt": OUTPUT_DIR / "working_imap_accounts.txt",
        "all_extracted_emails.txt": ALL_DATA_DIR / "all_extracted_emails.txt",
        "all_extracted_contacts.csv": ALL_DATA_DIR / "all_extracted_contacts.csv",
    }

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, obj: Any, status: int = 200) -> None:
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8") or "{}")

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == "/" or parsed.path == "/index.html":
                raw = DASHBOARD_HTML.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return
            if parsed.path == "/api/status":
                self._send_json(engine.get_snapshot())
                return
            if parsed.path == "/api/download":
                qs = urllib.parse.parse_qs(parsed.query)
                fname = (qs.get("file") or [""])[0]
                target = DOWNLOAD_MAP.get(fname)
                if not target or not target.exists():
                    self._send_json({"error": "File not found yet"}, 404)
                    return
                data = target.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            self._send_json({"error": "Not found"}, 404)

        def do_POST(self) -> None:
            try:
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path == "/api/smtp/start":
                    body = self._read_json()
                    res = engine.start_smtp(
                        raw_lines=body.get("lines") or [],
                        workers=int(body.get("workers") or 6),
                        timeout_sec=int(body.get("timeout_sec") or 12),
                        rate_per_sec=float(body.get("rate_per_sec") or 0),
                        dry_run=bool(body.get("dry_run", True)),
                        mail_to=str(body.get("mail_to") or "yourmail@mail.com"),
                        resume=bool(body.get("resume", False)),
                    )
                    self._send_json({"ok": True, "smtp": res})
                    return
                if parsed.path == "/api/imap/start":
                    body = self._read_json()
                    res = engine.start_imap(
                        raw_accounts=body.get("accounts") or [],
                        workers=int(body.get("workers") or 6),
                        folder_mode=str(body.get("folder_mode") or "BOTH"),
                        max_msgs=int(body.get("max_msgs") or 5000),
                        domain_filter=str(body.get("domain_filter") or ""),
                        lowercase_emails=bool(body.get("lowercase_emails", True)),
                        resume=bool(body.get("resume", False)),
                    )
                    self._send_json({"ok": True, "imap": res})
                    return
                if parsed.path == "/api/stop/smtp":
                    self._send_json({"ok": True, "smtp": engine.stop_smtp()})
                    return
                if parsed.path == "/api/stop/imap":
                    self._send_json({"ok": True, "imap": engine.stop_imap()})
                    return
                if parsed.path == "/api/scan-input":
                    self._send_json(scan_input_folder())
                    return
                self._send_json({"error": "Unknown route"}, 404)
            except Exception as exc:
                self._send_json({"error": str(exc)}, 400)

    try:
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        return srv
    except OSError as exc:
        engine.log("WARN", f"Local dashboard server could not bind port {port}: {exc}")
        return None


# ==============================================================================
# Windows Tkinter GUI + System Tray Support
# ==============================================================================

def create_tray_icon_image() -> Any:
    img = Image.new("RGB", (64, 64), (11, 17, 32))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((6, 6, 58, 58), radius=12, fill=(16, 185, 129))
    draw.text((16, 20), "MH", fill=(11, 17, 32))
    return img


class MhItDesktopGUI:
    def __init__(self, engine: MhItEngine, web_srv: Optional[http.server.ThreadingHTTPServer]) -> None:
        self.engine = engine
        self.web_srv = web_srv
        self.root = tk.Tk()
        self.root.title("MH.it Desktop Automation Suite (Zero-Data-Loss Edition)")
        self.root.geometry("1120x740")
        self.root.configure(bg="#0b1120")
        self.tray_icon: Any = None
        self.exiting = False

        self.root.protocol("WM_DELETE_WINDOW", self.on_window_close)
        self._build_ui()
        if HAS_TRAY:
            self._start_tray()
        self.root.after(700, self._refresh_loop)

    def _build_ui(self) -> None:
        if is_onedrive_path(APP_ROOT):
            warn = tk.Label(
                self.root,
                text=f"WARNING: Running inside OneDrive ({APP_ROOT}). Move folder to C:\\MH_it\\ for maximum stability.",
                bg="#78350f",
                fg="#fef3c7",
                font=("Segoe UI", 9, "bold"),
                pady=6,
            )
            warn.pack(fill="x")

        header = tk.Frame(self.root, bg="#111a2e", pady=10, padx=14)
        header.pack(fill="x")
        tk.Label(header, text="MH.it — Bulk SMTP Checker & IMAP Contact Extractor", bg="#111a2e", fg="#f8fafc", font=("Segoe UI", 13, "bold")).pack(side="left")

        btn_frame = tk.Frame(header, bg="#111a2e")
        btn_frame.pack(side="right")
        tk.Button(btn_frame, text="Open Web Dashboard", bg="#0284c7", fg="white", relief="flat", padx=10, pady=4, command=lambda: webbrowser.open(f"http://127.0.0.1:{DASHBOARD_PORT}")).pack(side="left", padx=4)
        if HAS_TRAY:
            tk.Button(btn_frame, text="Minimize to Tray", bg="#334155", fg="white", relief="flat", padx=10, pady=4, command=self.hide_to_tray).pack(side="left", padx=4)
        tk.Button(btn_frame, text="Clean Exit", bg="#dc2626", fg="white", relief="flat", padx=10, pady=4, command=self.full_exit).pack(side="left", padx=4)

        notebook = ttk.Notebook(self.root)
        notebook.pack(fill="both", expand=True, padx=10, pady=10)

        # ---- SMTP Tab ----
        smtp_tab = tk.Frame(notebook, bg="#0b1120")
        notebook.add(smtp_tab, text="  Bulk SMTP Checker  ")

        self.smtp_stats_lbl = tk.Label(smtp_tab, text="IDLE", bg="#111a2e", fg="#34d399", font=("Consolas", 10, "bold"), anchor="w", padx=10, pady=8)
        self.smtp_stats_lbl.pack(fill="x", padx=6, pady=(6, 4))

        self.smtp_input = scrolledtext.ScrolledText(smtp_tab, height=10, bg="#090e1a", fg="#e2e8f0", insertbackground="white", font=("Consolas", 10))
        self.smtp_input.pack(fill="x", padx=6, pady=4)

        s_ctrl = tk.Frame(smtp_tab, bg="#0b1120")
        s_ctrl.pack(fill="x", padx=6, pady=6)
        tk.Label(s_ctrl, text="Workers:", bg="#0b1120", fg="#cbd5e1").pack(side="left")
        self.s_workers = tk.Entry(s_ctrl, width=5, bg="#111a2e", fg="white")
        self.s_workers.insert(0, str(self.engine.smtp_state.get("workers", 6)))
        self.s_workers.pack(side="left", padx=6)

        self.s_dry = tk.BooleanVar(value=bool(self.engine.smtp_state.get("dry_run", True)))
        tk.Checkbutton(s_ctrl, text="Dry-Run Auth Only", variable=self.s_dry, bg="#0b1120", fg="#cbd5e1", selectcolor="#111a2e").pack(side="left", padx=8)

        tk.Button(s_ctrl, text="Load File", bg="#334155", fg="white", relief="flat", padx=10, command=self._load_smtp_file).pack(side="left", padx=4)
        tk.Button(s_ctrl, text="Scan input/", bg="#475569", fg="white", relief="flat", padx=10, command=self._scan_into_inputs).pack(side="left", padx=4)
        tk.Button(s_ctrl, text="Start Fresh", bg="#10b981", fg="#052e16", relief="flat", padx=12, command=lambda: self._start_smtp(False)).pack(side="left", padx=4)
        tk.Button(s_ctrl, text="Resume Checkpoint", bg="#f59e0b", fg="#0b1120", relief="flat", padx=12, command=lambda: self._start_smtp(True)).pack(side="left", padx=4)
        tk.Button(s_ctrl, text="Stop Cleanly", bg="#ef4444", fg="white", relief="flat", padx=12, command=self.engine.stop_smtp).pack(side="left", padx=4)

        self.smtp_log_box = scrolledtext.ScrolledText(smtp_tab, height=13, bg="#070b14", fg="#cbd5e1", font=("Consolas", 9))
        self.smtp_log_box.pack(fill="both", expand=True, padx=6, pady=4)

        # ---- IMAP Tab ----
        imap_tab = tk.Frame(notebook, bg="#0b1120")
        notebook.add(imap_tab, text="  IMAP Contact Extractor (ALL DATA)  ")

        self.imap_stats_lbl = tk.Label(imap_tab, text="IDLE", bg="#111a2e", fg="#38bdf8", font=("Consolas", 10, "bold"), anchor="w", padx=10, pady=8)
        self.imap_stats_lbl.pack(fill="x", padx=6, pady=(6, 4))

        self.imap_input = scrolledtext.ScrolledText(imap_tab, height=10, bg="#090e1a", fg="#e2e8f0", insertbackground="white", font=("Consolas", 10))
        self.imap_input.pack(fill="x", padx=6, pady=4)

        i_ctrl = tk.Frame(imap_tab, bg="#0b1120")
        i_ctrl.pack(fill="x", padx=6, pady=6)
        tk.Label(i_ctrl, text="Workers:", bg="#0b1120", fg="#cbd5e1").pack(side="left")
        self.i_workers = tk.Entry(i_ctrl, width=5, bg="#111a2e", fg="white")
        self.i_workers.insert(0, str(self.engine.imap_state.get("workers", 6)))
        self.i_workers.pack(side="left", padx=6)

        tk.Label(i_ctrl, text="Folders:", bg="#0b1120", fg="#cbd5e1").pack(side="left")
        self.i_folder = ttk.Combobox(i_ctrl, values=["BOTH", "INBOX", "SENT"], width=8, state="readonly")
        self.i_folder.set(self.engine.imap_state.get("folder_mode", "BOTH"))
        self.i_folder.pack(side="left", padx=6)

        tk.Button(i_ctrl, text="Load File", bg="#334155", fg="white", relief="flat", padx=10, command=self._load_imap_file).pack(side="left", padx=4)
        tk.Button(i_ctrl, text="Start IMAP", bg="#0ea5e9", fg="white", relief="flat", padx=12, command=lambda: self._start_imap(False)).pack(side="left", padx=4)
        tk.Button(i_ctrl, text="Resume Checkpoint", bg="#f59e0b", fg="#0b1120", relief="flat", padx=12, command=lambda: self._start_imap(True)).pack(side="left", padx=4)
        tk.Button(i_ctrl, text="Stop Cleanly", bg="#ef4444", fg="white", relief="flat", padx=12, command=self.engine.stop_imap).pack(side="left", padx=4)

        self.imap_log_box = scrolledtext.ScrolledText(imap_tab, height=13, bg="#070b14", fg="#cbd5e1", font=("Consolas", 9))
        self.imap_log_box.pack(fill="both", expand=True, padx=6, pady=4)

        # Pre-populate any saved checkpoint lines so user can immediately click Resume
        if self.engine.smtp_state.get("raw_lines"):
            self.smtp_input.insert("1.0", "\n".join(self.engine.smtp_state["raw_lines"]))
        if self.engine.imap_state.get("raw_accounts"):
            self.imap_input.insert("1.0", "\n".join(self.engine.imap_state["raw_accounts"]))

    def _load_smtp_file(self) -> None:
        fpath = filedialog.askopenfilename(filetypes=[("Text/CSV", "*.txt *.csv *.log"), ("All", "*.*")])
        if fpath:
            self.smtp_input.delete("1.0", "end")
            self.smtp_input.insert("1.0", Path(fpath).read_text(encoding="utf-8", errors="ignore"))

    def _load_imap_file(self) -> None:
        fpath = filedialog.askopenfilename(filetypes=[("Text/CSV", "*.txt *.csv *.log"), ("All", "*.*")])
        if fpath:
            self.imap_input.delete("1.0", "end")
            self.imap_input.insert("1.0", Path(fpath).read_text(encoding="utf-8", errors="ignore"))

    def _scan_into_inputs(self) -> None:
        res = scan_input_folder()
        if res["lines"]:
            txt = "\n".join(res["lines"])
            self.smtp_input.delete("1.0", "end")
            self.smtp_input.insert("1.0", txt)
            self.imap_input.delete("1.0", "end")
            self.imap_input.insert("1.0", txt)
            messagebox.showinfo("Folder Scan", f"Loaded {res['total_unique_lines']} deduplicated lines from {res['files_scanned']} file(s) in input/.")
        else:
            messagebox.showinfo("Folder Scan", f"No .txt/.csv files found in:\n{res['folder']}")

    def _start_smtp(self, resume: bool) -> None:
        lines = self.smtp_input.get("1.0", "end").splitlines()
        try:
            workers = int(self.s_workers.get() or 6)
            self.engine.start_smtp(lines, workers=workers, dry_run=bool(self.s_dry.get()), resume=resume)
        except Exception as exc:
            messagebox.showerror("SMTP Error", str(exc))

    def _start_imap(self, resume: bool) -> None:
        lines = self.imap_input.get("1.0", "end").splitlines()
        try:
            workers = int(self.i_workers.get() or 6)
            self.engine.start_imap(lines, workers=workers, folder_mode=self.i_folder.get(), resume=resume)
        except Exception as exc:
            messagebox.showerror("IMAP Error", str(exc))

    def _refresh_loop(self) -> None:
        if self.exiting:
            return
        snap = self.engine.get_snapshot()
        s = snap["smtp"]
        net_s = "ONLINE" if s["network_online"] else f"OFFLINE (Retry {s['retry_in_sec']}s)"
        self.smtp_stats_lbl.config(
            text=f"Status: {s['status_message']}  |  Total: {s['total']}  Working: {s['ok']}  Invalid: {s['fail']}  Pending: {s['pending']}  Net: {net_s}"
        )
        self.smtp_log_box.delete("1.0", "end")
        self.smtp_log_box.insert("1.0", "\n".join(s.get("session_logs", [])[:60]))

        i = snap["imap"]
        net_i = "ONLINE" if i["network_online"] else f"OFFLINE (Retry {i['retry_in_sec']}s)"
        self.imap_stats_lbl.config(
            text=f"Status: {i['status_message']}  |  Total: {i['total']}  OK: {i['ok']}  Contacts: {i['contacts_count']}  Pending: {i['pending']}  Net: {net_i}"
        )
        self.imap_log_box.delete("1.0", "end")
        self.imap_log_box.insert("1.0", "\n".join(i.get("session_logs", [])[:60]))

        self.root.after(900, self._refresh_loop)

    def _start_tray(self) -> None:
        def on_show(icon: Any, item: Any) -> None:
            self.root.after(0, self.show_from_tray)

        def on_exit(icon: Any, item: Any) -> None:
            self.root.after(0, self.full_exit)

        menu = pystray.Menu(
            pystray.MenuItem("Show MH.it Window", on_show, default=True),
            pystray.MenuItem("Open Web Dashboard", lambda: webbrowser.open(f"http://127.0.0.1:{DASHBOARD_PORT}")),
            pystray.MenuItem("Clean Exit", on_exit),
        )
        self.tray_icon = pystray.Icon("MH_it", create_tray_icon_image(), "MH.it Automation Running", menu)
        threading.Thread(target=self.tray_icon.run, daemon=True).start()

    def hide_to_tray(self) -> None:
        self.root.withdraw()

    def show_from_tray(self) -> None:
        self.root.deiconify()
        self.root.lift()

    def on_window_close(self) -> None:
        if HAS_TRAY and self.tray_icon is not None:
            self.hide_to_tray()
        else:
            self.full_exit()

    def full_exit(self) -> None:
        self.exiting = True
        self.engine.shutdown_gracefully()
        if self.web_srv is not None:
            try:
                self.web_srv.shutdown()
            except Exception:
                pass
        if self.tray_icon is not None:
            try:
                self.tray_icon.stop()
            except Exception:
                pass
        self.root.quit()
        self.root.destroy()

    def run(self) -> None:
        self.root.mainloop()


# ==============================================================================
# Entrypoint & Signal Handling
# ==============================================================================

def main() -> None:
    ensure_directories()
    engine = MhItEngine()
    web_srv = start_web_server(engine, DASHBOARD_PORT)

    def handle_sig(signum: int, frame: Any) -> None:
        engine.shutdown_gracefully()
        if web_srv is not None:
            try:
                web_srv.shutdown()
            except Exception:
                pass
        sys.exit(0)

    signal.signal(signal.SIGINT, handle_sig)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, handle_sig)

    if "--headless" in sys.argv or not HAS_TK:
        print(f"MH.it running headless. Open http://127.0.0.1:{DASHBOARD_PORT} (Ctrl+C to stop cleanly)")
        try:
            while not engine.shutdown_event.is_set():
                time.sleep(1.0)
        except KeyboardInterrupt:
            engine.shutdown_gracefully()
    else:
        gui = MhItDesktopGUI(engine, web_srv)
        gui.run()


if __name__ == "__main__":
    main()
