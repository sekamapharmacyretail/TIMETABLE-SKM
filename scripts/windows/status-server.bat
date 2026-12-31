@echo off
title TIMETABLE-SKM Server Status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0status-server.ps1"
echo.
pause
