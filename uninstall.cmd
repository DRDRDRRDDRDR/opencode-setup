@echo off
rem Double-click entry point for uninstall.ps1.
rem Keeps the console open at the end so the result is readable.
setlocal

set "HERE=%~dp0"
if "%HERE:~-1%"=="\" set "HERE=%HERE:~0,-1%"

powershell -NoProfile -NoLogo -ExecutionPolicy Bypass -File "%HERE%\uninstall.ps1" %*
set "RC=%ERRORLEVEL%"

echo.
if not "%RC%"=="0" (
  echo Uninstaller exited with code %RC%.
) else (
  echo Finished.
)
echo.
pause
exit /b %RC%
