@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title PKM-PI Virtual Office - Setup
echo.
echo  ===============================================
echo   PKM-PI Virtual Office - first-time setup
echo  ===============================================
echo.

rem ---------- 1. Node.js ----------
where node >nul 2>nul
if errorlevel 1 (
  echo [!] Node.js is not installed. Node.js 20.9 or newer is required ^(22 LTS recommended^).
  set /p ANS=Install Node.js LTS now with winget? [y/N] 
  if /i "!ANS!"=="y" winget install -e --id OpenJS.NodeJS.LTS
  echo After installing, close this window, open a NEW one and run setup-windows.bat again.
  echo Manual download: https://nodejs.org
  pause & exit /b 1
)
for /f "tokens=1 delims=v." %%v in ('node -v') do set NODEMAJOR=%%v
if !NODEMAJOR! LSS 20 (
  echo [!] Node.js !NODEMAJOR! is too old. Install Node.js 22 LTS from https://nodejs.org
  pause & exit /b 1
)
echo [ok] Node.js found:
node -v

rem ---------- 2. Database ----------
set MODE=
docker info >nul 2>nul
if not errorlevel 1 set MODE=docker
if not defined MODE (
  echo.
  echo [!] Docker Desktop is not running or not installed.
  echo     Option A ^(recommended^): install Docker Desktop, start it, then run this script again:
  echo         winget install -e --id Docker.DockerDesktop
  echo     Option B: use an existing PostgreSQL 14+ server ^(for example the EDB installer^).
  echo         Create an empty database, then paste its URL below, e.g.
  echo         postgresql://USER:PASSWORD@localhost:5432/pkmpi
  echo.
  set /p EXTURL=PostgreSQL URL for option B ^(Enter = stop^): 
  if "!EXTURL!"=="" ( pause & exit /b 1 )
  set MODE=external
)
echo [ok] Database mode: !MODE!
del /q .dbmode-* >nul 2>nul
echo !MODE!> .dbmode-!MODE!

rem ---------- 3. Configuration ----------
if "!MODE!"=="docker" ( node scripts\make-env.mjs ) else ( node scripts\make-env.mjs "!EXTURL!" )
if errorlevel 1 ( pause & exit /b 1 )

rem ---------- 4. Dependencies ----------
echo.
echo Installing Node packages (this can take a few minutes)...
call npm ci
if errorlevel 1 ( echo [!] npm install failed. & pause & exit /b 1 )

rem ---------- 5. Start PostgreSQL and initialise ----------
if "!MODE!"=="docker" (
  echo Starting PostgreSQL in Docker...
  docker compose up -d db
  if errorlevel 1 ( echo [!] Could not start the database container. & pause & exit /b 1 )
)
call npx tsx scripts\wait-db.ts
if errorlevel 1 ( pause & exit /b 1 )
call npm run -s db:migrate
if errorlevel 1 ( pause & exit /b 1 )
call npm run -s db:seed
if errorlevel 1 ( pause & exit /b 1 )
call npm run -s check-env
if errorlevel 1 ( pause & exit /b 1 )

rem ---------- 6. Build ----------
echo.
echo Building the application...
call npm run build
if errorlevel 1 ( echo [!] Build failed. & pause & exit /b 1 )

rem ---------- 7. Free local AI (optional but recommended) ----------
echo.
where ollama >nul 2>nul
if errorlevel 1 (
  echo [i] Ollama ^(free local AI^) is not installed. The office works without it, but AI agents will wait.
  set /p OANS=Install Ollama now with winget? [y/N] 
  if /i "!OANS!"=="y" winget install -e --id Ollama.Ollama
  echo     After installing, open a new terminal and run:  ollama pull llama3.2:3b
) else (
  echo [ok] Ollama found. Installed models:
  ollama list
  echo     If the list is empty run:  ollama pull llama3.2:3b
)

echo.
echo  ===============================================
echo   Setup complete. Run start-windows.bat, then open
echo   http://localhost:3000 and create the administrator.
echo  ===============================================
pause
