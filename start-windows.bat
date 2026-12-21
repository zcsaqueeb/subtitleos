@echo off
setlocal EnableExtensions
title SubtitleOS
cd /d "%~dp0"

set "PORT=8080"
set "URL=http://localhost:%PORT%"

echo(
echo  ============================================================
echo    SubtitleOS  -  one-click launcher (Windows)
echo    Local-first: no signup, no login, no cloud storage.
echo  ============================================================
echo(

REM -------------------------------------------------------------
REM 1. Node.js  (auto-install via winget when missing)
REM -------------------------------------------------------------
where node >nul 2>nul
if not errorlevel 1 goto have_node

echo [1/4] Node.js not found - installing Node.js LTS via winget ...
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
set "PATH=%PATH%;%ProgramFiles%\nodejs;%APPDATA%\npm"
where node >nul 2>nul
if not errorlevel 1 goto have_node

echo(
echo  ERROR: could not install Node.js automatically.
echo  Please download the LTS installer from https://nodejs.org ,
echo  install it with the default options, then run this file again.
echo(
pause
exit /b 1

:have_node
for /f "delims=" %%v in ('node -v') do set "NODE_VERSION=%%v"
set "NODE_MAJOR="
for /f "tokens=1 delims=v." %%a in ("%NODE_VERSION%") do set "NODE_MAJOR=%%a"
if %NODE_MAJOR% LSS 20 (
  echo(
  echo  ERROR: SubtitleOS needs Node.js 20 or newer, found %NODE_VERSION%.
  echo  Please update Node.js from https://nodejs.org and run this file again.
  echo(
  pause
  exit /b 1
)
echo [1/4] Node.js %NODE_VERSION% found.

REM -------------------------------------------------------------
REM 2. Project dependencies  (auto-install on first run)
REM -------------------------------------------------------------
if exist "node_modules\" (
  echo [2/4] Dependencies already installed - skipping npm install.
  goto deps_done
)
echo [2/4] Installing dependencies - first run only, this can take a few minutes ...
call npm install --no-audit --no-fund --loglevel=error
if errorlevel 1 (
  echo(
  echo  ERROR: npm install failed. Check your internet connection
  echo  and run this file again.
  echo(
  pause
  exit /b 1
)

:deps_done
REM -------------------------------------------------------------
REM 3. Already running?  Just open the browser.
REM -------------------------------------------------------------
powershell -NoProfile -Command "try{ $c=New-Object Net.Sockets.TcpClient; $c.Connect('localhost',%PORT%); $c.Close(); exit 0 }catch{ exit 1 }"
if errorlevel 1 goto not_running
echo [3/4] SubtitleOS is already running on %URL% - opening your browser.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-and-open.ps1" -Url "%URL%" -TimeoutSeconds 15
exit /b 0

:not_running
REM -------------------------------------------------------------
REM 4. Start the app and open Chrome automatically.
REM    Usage: start-windows.bat      -> dev mode (hot reload)
REM           start-windows.bat prod -> production mode (build + serve)
REM -------------------------------------------------------------
if /i "%~1"=="prod" goto prod

echo [4/4] Starting SubtitleOS (dev mode) on %URL% ...
echo       Your browser will open automatically.
echo       Keep this window open. Press Ctrl+C here to stop the app.
echo(
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-and-open.ps1" -Url "%URL%" -TimeoutSeconds 600
call npx vite dev --port %PORT% --strictPort
echo(
echo  SubtitleOS stopped.
pause
exit /b 0

:prod
echo [4/4] Building the production bundle - this can take a few minutes ...
call npm run build
if errorlevel 1 (
  echo(
  echo  ERROR: production build failed.
  echo(
  pause
  exit /b 1
)
echo(
echo       Starting SubtitleOS (production mode) on %URL% ...
echo       Your browser will open automatically.
echo       Keep this window open. Press Ctrl+C here to stop the app.
echo(
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\wait-and-open.ps1" -Url "%URL%" -TimeoutSeconds 600
set "PORT=%PORT%"
call node .output/server/index.mjs
echo(
echo  SubtitleOS stopped.
pause
exit /b 0
