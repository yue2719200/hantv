@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 24 and try again.
  pause
  exit /b 1
)
if not exist node_modules\bonjour-service\package.json call npm ci
node src\server.mjs
pause
