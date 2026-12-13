@echo off
chcp 65001 >nul
title Giong MC VieNeu
cd /d "%~dp0"
rem Tat ban Giong MC cu dang chay ngam (neu co) roi bat lai
powershell -NoProfile -Command "Get-Process python -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '%~dp0*' } | Stop-Process -Force" >nul 2>&1
timeout /t 2 /nobreak >nul
set HF_HOME=%~dp0mo-hinh
set HF_HUB_OFFLINE=1
set PYTHONIOENCODING=utf-8
"%~dp0python\python.exe" server.py
echo.
echo Giong MC da tat. Bam phim bat ky de dong cua so.
pause >nul
