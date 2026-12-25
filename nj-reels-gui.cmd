@echo off
setlocal
title nj-reels GUI
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js was not found on PATH.
    echo Install Node.js 20 or newer, then try again.
    pause
    exit /b 1
)

if not exist "dist\cli\main.js" (
    echo Building nj-reels...
    call npm run build
    if errorlevel 1 (
        echo The build failed. See the error above.
        pause
        exit /b 1
    )
)

echo Starting nj-reels local GUI...
node "dist\cli\main.js" gui --port 0 --open
if errorlevel 1 (
    echo.
    echo nj-reels stopped with an error.
    pause
    exit /b 1
)
