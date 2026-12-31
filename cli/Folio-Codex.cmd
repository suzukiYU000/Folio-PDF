@echo off
cd /d "%~dp0"
node Folio-Codex.mjs
if errorlevel 1 pause
