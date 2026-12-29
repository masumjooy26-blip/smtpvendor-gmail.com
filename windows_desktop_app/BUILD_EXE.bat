@echo off
setlocal
title MH.it Standalone EXE Builder

cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo Creating local .venv first...
  python -m venv .venv
)

echo Installing dependencies + PyInstaller...
".venv\Scripts\pip.exe" install --upgrade pip
".venv\Scripts\pip.exe" install -r requirements.txt

echo Building standalone MH_it_Desktop.exe ...
".venv\Scripts\pyinstaller.exe" --noconfirm --onefile --windowed --name "MH_it_Desktop" mh_it_desktop.py

if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Build failed.
  pause
  exit /b 1
)

echo.
echo [SUCCESS] Built standalone EXE at: %CD%\dist\MH_it_Desktop.exe
echo Copy dist\MH_it_Desktop.exe into C:\MH_it\ and double-click to run without Python!
pause
