@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title PKM-PI Virtual Office - Start
if not exist .env ( echo [!] Not set up yet. Run setup-windows.bat first. & pause & exit /b 1 )

call npm run -s check-env
if errorlevel 1 ( pause & exit /b 1 )

if exist .dbmode-docker (
  docker info >nul 2>nul
  if errorlevel 1 ( echo [!] Start Docker Desktop first, then run this again. & pause & exit /b 1 )
  docker compose up -d db >nul
)
call npx tsx scripts\wait-db.ts
if errorlevel 1 ( pause & exit /b 1 )
call npm run -s db:migrate
if errorlevel 1 ( pause & exit /b 1 )
if not exist .next\BUILD_ID (
  echo Building the application...
  call npm run build
  if errorlevel 1 ( pause & exit /b 1 )
)

powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { exit 1 }"
if errorlevel 1 (
  echo [i] The application is already running.
) else (
  if not exist logs mkdir logs
  start "PKM-PI Virtual Office server" /min cmd /c "npm run start > logs\app.log 2>&1"
  echo Starting the server...
  powershell -NoProfile -Command "for($i=0;$i -lt 40;$i++){ try { Invoke-WebRequest -UseBasicParsing http://localhost:3000/login -TimeoutSec 2 | Out-Null; exit 0 } catch { Start-Sleep -Milliseconds 750 } }; exit 1"
  if errorlevel 1 ( echo [!] The server did not start. See logs\app.log & pause & exit /b 1 )
)
echo.
echo  PKM-PI Virtual Office is running:
echo     This computer:  http://localhost:3000
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 -PrefixOrigin Dhcp -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress"`) do set LANIP=%%i
if defined LANIP echo     Same Wi-Fi:     http://!LANIP!:3000   ^(set APP_URL in .env to this for invitation links^)
echo  Stop it with stop-windows.bat.
start "" http://localhost:3000
timeout /t 4 >nul
