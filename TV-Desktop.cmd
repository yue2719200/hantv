@echo off
cd /d "%~dp0"
echo Loading channels. Keep this window open while watching.
node scripts\desktop.mjs
if errorlevel 1 pause
