@echo off
setlocal
title LUMINA - Build portable LUMINA.exe
echo ============================================================
echo   LUMINA - Build portable Windows LUMINA.exe
echo ============================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\build-windows-portable.ps1"
set "RESULT=%ERRORLEVEL%"
echo.
if not "%RESULT%"=="0" (
  echo Build did NOT finish. Read the messages above for what is missing or failed.
) else (
  echo Done. Your portable app is at: "%~dp0release\LUMINA.exe"
)
echo.
pause
exit /b %RESULT%
