@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node.js 22 or newer and try again.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm is required. Install Node.js 22 or newer and try again.
  pause
  exit /b 1
)

if not exist "node_modules\.bin\electron-forge.cmd" (
  echo Installing dependencies...
  call npm ci
  if errorlevel 1 (
    echo Dependency installation failed.
    pause
    exit /b 1
  )
)

echo Starting Project Task Manager...
call npm start
if errorlevel 1 (
  echo The application failed to start.
  pause
  exit /b 1
)

pause
