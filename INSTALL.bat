@echo off
setlocal
cd /d "%~dp0"
title Zaeem El-Hara - Install

cls
echo.
echo   Installing packages for Zaeem El-Hara...
echo   Folder: %CD%
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [X] Node.js not found. Install it from https://nodejs.org
  echo       then RESTART your computer.
  echo.
  pause
  exit /b 1
)

call npm install --no-audit --no-fund

echo.
if exist "node_modules\express\package.json" (
  echo   [OK] Done. You can now run START-GAME.bat
) else (
  echo   [X] Failed. Check your internet connection or antivirus.
)
echo.
pause
