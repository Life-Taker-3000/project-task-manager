@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js。开发运行需要 Node.js 22.13.0 或更高版本。
  pause
  exit /b 1
)

node "scripts\dev-start.mjs"
set "exitCode=%errorlevel%"
if not "%exitCode%"=="0" (
  echo.
  echo 开发启动失败。请查看上方日志路径。
  pause
)
exit /b %exitCode%
