@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmm"') do set TS=%%t
if not exist backups mkdir backups
if exist .dbmode-docker (
  docker compose exec -T db pg_dump -U pkm -d pkmpi -Fc > backups\pkmpi-!TS!.dump
) else (
  for /f "usebackq tokens=1,* delims==" %%a in (".env") do if "%%a"=="DATABASE_URL" set DBURL=%%b
  pg_dump -Fc -d "!DBURL!" -f backups\pkmpi-!TS!.dump
)
if errorlevel 1 ( echo [!] Database backup failed. & pause & exit /b 1 )
powershell -NoProfile -Command "Compress-Archive -Force -Path storage\uploads\* -DestinationPath backups\uploads-!TS!.zip" 2>nul
echo Backup written to backups\pkmpi-!TS!.dump (and uploads-!TS!.zip if there were uploads).
pause
