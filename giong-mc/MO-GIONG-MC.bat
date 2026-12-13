@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Giong MC VieNeu
set HF_HOME=%~dp0mo-hinh
set HF_HUB_OFFLINE=1
"%~dp0python\python.exe" server.py
echo.
echo Giong MC da tat. Bam phim bat ky de dong cua so.
pause >nul
