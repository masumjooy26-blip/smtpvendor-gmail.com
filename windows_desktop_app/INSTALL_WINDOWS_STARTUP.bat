@echo off
setlocal enabledelayedexpansion
title MH.it — Windows Startup Auto-Resume Installer
cd /d "%~dp0"

echo ==================================================================
echo   MH.it — Register Watchdog for Windows Startup Auto-Resume
echo ==================================================================

set "TARGET_BAT=%~dp0START_WITH_WATCHDOG.bat"
set "REG_KEY=HKCU\Software\Microsoft\Windows\CurrentVersion\Run"
set "VAL_NAME=MH_it_Autonomous_Watchdog"

reg add "%REG_KEY%" /v "%VAL_NAME%" /t REG_SZ /d "\"%TARGET_BAT%\"" /f >nul
if %ERRORLEVEL% EQU 0 (
  echo [OK] Registered in Windows Startup (%REG_KEY%\%VAL_NAME%).
  echo After any Windows restart, MH.it Watchdog will start and auto-resume from last checkpoint.
) else (
  echo [ERROR] Could not write Startup registry entry. Run as Administrator or add a shortcut to shell:startup manually.
)
pause
