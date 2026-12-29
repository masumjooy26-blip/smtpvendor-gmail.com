# MH.it — Windows Desktop Automation & Local Dashboard

## 1. Recommended Local Folder Structure (Non-OneDrive)
Extract or copy this folder directly to a local SSD path such as **`C:\MH_it\`** (never inside Desktop/OneDrive):

```text
C:\MH_it\
├── START_MH_IT.bat        <-- 1-Click Launcher (starts GUI + System Tray + Web UI)
├── BUILD_EXE.bat          <-- Optional: builds standalone dist\MH_it_Desktop.exe
├── mh_it_desktop.py       <-- Full engine (bounded threads, atomic writes, auto-resume)
├── requirements.txt
├── input\                 <-- Drop .txt / .csv files here for "Scan input/"
├── state\                 <-- Crash-safe JSON checkpoints (atomic os.fsync + os.replace)
├── sessions\              <-- Redacted daily session logs (passwords masked as ***)
└── output\
    ├── working_smtp_full.txt
    ├── working_user_pass.txt
    ├── invalid_smtp.txt
    ├── marketplace_smtp.csv
    ├── working_imap_accounts.txt
    └── ALL_DATA\
        ├── all_extracted_emails.txt
        └── all_extracted_contacts.csv
```

## 2. How to Run
1. Double-click **`START_MH_IT.bat`**.
2. Desktop window opens alongside the local dashboard at **`http://127.0.0.1:8787`**.
3. Closing (`X`) or clicking **Minimize to Tray** keeps workers running smoothly in the Windows system tray while you work in other apps.

## 3. Clean Stop & Network Drop Recovery Test
- **Clean Stop**: Click **Stop Cleanly** (or Tray **Clean Exit**). All in-flight pending items and valid results flush atomically to `state/` and `output/`. Reopen anytime and click **Resume Checkpoint**.
- **Network Drop Test ("Net back asle auto run")**: Disconnect Wi-Fi/Ethernet mid-run. The app pauses safely (`OFFLINE — Auto-resume check in Xs`), re-queues interrupted items back to pending without marking them invalid, and automatically resumes once internet connectivity returns.
