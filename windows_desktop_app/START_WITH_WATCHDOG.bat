@echo off
setlocal enabledelayedexpansion
title MH.it Desktop App with Watchdog Supervisor
cd /d "%~dp0"

echo ==================================================================
echo   MH.it — Windows Desktop App with Autonomous Watchdog
echo ==================================================================

where python >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Python 3 not found in PATH.
  pause
  exit /b 1
)

python watchdog_supervisor.py

if %ERRORLEVEL% NEQ 0 (
  echo [INFO] Watchdog stopped.
  pause
)
