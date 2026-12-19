@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title PKM-PI Virtual Office - Stop
echo Stopping the application server...
powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue; if ($c) { $c | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; 'Server stopped.' } else { 'Server was not running.' }"
if exist .dbmode-docker (
  echo Stopping PostgreSQL container ^(data is kept^)...
  docker compose stop db
)
echo Done.
timeout /t 3 >nul
