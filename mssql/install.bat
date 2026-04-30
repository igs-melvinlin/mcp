@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo [1/2] Installing dependencies...
call npm install
if %errorlevel% neq 0 (
    echo ERROR: npm install failed.
    pause
    exit /b 1
)

echo.
echo [2/2] Building TypeScript...
call npm run build
if %errorlevel% neq 0 (
    echo ERROR: npm run build failed.
    pause
    exit /b 1
)

echo.
echo Done. Output is in dist/index.js
pause
