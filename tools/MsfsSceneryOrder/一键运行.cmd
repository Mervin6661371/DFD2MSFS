@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0"

set "PS_EXE=powershell.exe"
where pwsh.exe >nul 2>nul
if not errorlevel 1 set "PS_EXE=pwsh.exe"

"%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Fix-Msfs2024SceneryOrder.ps1" %*
set "RESULT=%ERRORLEVEL%"

popd
if /i not "%NO_PAUSE%"=="1" pause
exit /b %RESULT%
