@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title StockMind AI Launcher

echo ==================================================
echo   StockMind AI - Lightweight Launcher
echo ==================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js was not found. Install Node.js 20+ and try again.
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm was not found. Reinstall Node.js and try again.
  pause
  exit /b 1
)

for /f "tokens=1 delims=v." %%V in ('node --version') do set "NODE_MAJOR=%%V"
if not defined NODE_MAJOR (
  echo [ERROR] Could not verify the Node.js version.
  pause
  exit /b 1
)

set /a NODE_MAJOR=%NODE_MAJOR% 2>nul
if %NODE_MAJOR% LSS 20 (
  echo [ERROR] Node.js 20 or newer is required.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/4] Installing dependencies...
  if exist "package-lock.json" (
    call npm ci
  ) else (
    call npm install
  )
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
) else (
  if not exist ".next\BUILD_ID" (
    if not exist "node_modules\typescript" (
      echo [1/4] Restoring build dependencies...
      call npm ci
      if errorlevel 1 (
        echo [ERROR] npm dependency restore failed.
        pause
        exit /b 1
      )
    ) else (
      echo [1/4] Dependencies verified.
    )
  ) else (
    echo [1/4] Production dependencies verified.
  )
)

if not exist ".env.local" (
  if exist ".env.example" (
    echo [2/4] Creating .env.local from .env.example...
    copy /Y ".env.example" ".env.local" >nul
  )
) else (
  echo [2/4] Environment file .env.local verified.
)

if not exist "storage\originals" mkdir "storage\originals" >nul 2>&1
if not exist "storage\previews" mkdir "storage\previews" >nul 2>&1
if not exist "storage\derivatives" mkdir "storage\derivatives" >nul 2>&1

powershell -NoProfile -Command "try { $c = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 3000); $c.Close(); exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  echo [3/4] StockMind AI is already running on http://localhost:3000.
) else (
  if not exist "public\vectorcraft\index.html" (
    echo [3/4] Building VectorCraft editor first ^(one-time^)...
    call npm run build:vectorcraft
    if errorlevel 1 (
      echo [ERROR] VectorCraft build failed.
      pause
      exit /b 1
    )
  )

  if not exist ".next\BUILD_ID" (
    echo [3/4] Building StockMind production bundle ^(one-time^)...
    call npx next build
    if errorlevel 1 (
      echo [WARN] Production build failed; starting development server instead...
      start "StockMind AI Server" cmd /c "cd /d ""%~dp0"" && npm run dev"
      goto wait_ready
    )
    echo [3/4] Removing development-only dependencies...
    call npm prune --omit=dev
  )

  echo [4/4] Starting StockMind AI Server...
  start "StockMind AI Server" cmd /c "cd /d ""%~dp0"" && npm run start"
)

:wait_ready
echo.
echo Waiting for StockMind AI Server to become ready...
powershell -NoProfile -Command "$ready = $false; for ($i = 0; $i -lt 45; $i++) { try { $r = Invoke-WebRequest -Uri 'http://localhost:3000' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -ge 200) { $ready = $true; break } } catch {}; Start-Sleep -Seconds 1 }; if ($ready) { Write-Host '[OK] Server is ready! Opening browser...' } else { Write-Host '[WARN] Server is still warming up; opening browser anyway...' }"

start "" "http://localhost:3000"
echo.
echo StockMind AI is running! You can close this launcher window.
ping -n 3 127.0.0.1 >nul
exit /b 0
