@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Luna AI - TikFinity
set KMP_DUPLICATE_LIB_OK=TRUE
"%~dp0python\python.exe" khoi-dong.py
echo.
echo Luna AI da tat. Bam phim bat ky de dong cua so.
pause >nul
