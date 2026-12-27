@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch-discrete-gpu.ps1" %*
if errorlevel 1 (
  echo.
  echo [Error] Failed to launch ShanghaiTech Campus 3D with discrete GPU flags.
  pause
  exit /b 1
)
