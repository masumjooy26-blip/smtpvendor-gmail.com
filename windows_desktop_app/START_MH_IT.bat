@echo off
setlocal enabledelayedexpansion
title MH.it Desktop Automation Launcher

cd /d "%~dp0"

echo ============================================================
echo   MH.it — Windows Desktop Automation & Zero-Data-Loss Suite
echo ============================================================
echo Working Folder: %CD%

:: Warn if running inside OneDrive sync folder
echo "%CD%" | findstr /I "OneDrive" >nul
if %ERRORLEVEL%==0 (
  echo.
  echo [WARNING] You are inside a OneDrive synced folder!
  echo For multi-hour crash-free runs, move this folder to C:\MH_it\
  echo.
)

:: Ensure clean folder structure
if not exist "input" mkdir "input"
if not exist "state" mkdir "state"
if not exist "output" mkdir "output"
if not exist "output\ALL_DATA" mkdir "output\ALL_DATA"
if not exist "sessions" mkdir "sessions"

:: Check Python 3
where python >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Python 3 not found in PATH.
  echo Install Python 3.10+ from https://www.python.org/downloads/ and check "Add Python to PATH".
  pause
  exit /b 1
)

:: Create isolated local virtual environment on first run
if not exist ".venv\Scripts\python.exe" (
  echo [1/3] Creating local Python environment in .venv ...
  python -m venv .venv
  if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Failed to create .venv
    pause
    exit /b 1
  )
)

echo [2/3] Checking Tray UI dependencies (pystray, pillow)...
".venv\Scripts\python.exe" -c "import pystray, PIL" >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  ".venv\Scripts\pip.exe" install --quiet pystray pillow
)

echo [3/3] Starting MH.it Desktop App & Local Dashboard (http://127.0.0.1:8787)...
echo Close/minimize goes to System Tray; use Tray -> Clean Exit or Ctrl+C to flush & exit.
".venv\Scripts\python.exe" mh_it_desktop.py

if %ERRORLEVEL% NEQ 0 (
  echo.
  echo [INFO] Application exited with code %ERRORLEVEL%.
  pause
)
