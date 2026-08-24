@echo off
setlocal
cd /d "%~dp0"
title Zaeem El-Hara - Game Server

cls
echo.
echo   ================================
echo        ZAEEM EL-HARA  ^| GAME
echo   ================================
echo.

REM ---- 1. Check Node.js ----
where node >nul 2>nul
if errorlevel 1 goto NONODE

for /f "delims=" %%v in ('node -v') do set NODEV=%%v
echo   [OK] Node.js found: %NODEV%
echo.

REM ---- 2. Install dependencies if missing ----
if exist "node_modules\express\package.json" goto RUN

echo   [..] First-time setup. Installing packages...
echo   [..] This takes about 1 minute. Please wait.
echo.
call npm install --no-audit --no-fund
echo.

if not exist "node_modules\express\package.json" goto INSTALLFAIL
echo   [OK] Setup complete.
echo.

:RUN
echo   [^>] Starting server...
echo.
node server/index.js
echo.
echo   Server stopped.
pause
exit /b 0

REM ================= ERRORS =================

:NONODE
echo   [X] Node.js is NOT installed.
echo.
echo   1. Go to:  https://nodejs.org
echo   2. Click the green LTS button and install it.
echo   3. RESTART your computer.
echo   4. Run this file again.
echo.
pause
exit /b 1

:INSTALLFAIL
echo   [X] Installation failed.
echo.
echo   Common causes:
echo     - No internet connection
echo     - Antivirus blocking npm
echo.
echo   Try manually:
echo     1. Press Windows key, type: cmd
echo     2. Run these two lines:
echo.
echo        cd /d "%~dp0"
echo        npm install
echo.
pause
exit /b 1
