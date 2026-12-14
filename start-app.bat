@echo off
rem Starts Character Tablet on Windows: back end and front end in two windows, then opens the browser.
rem Double-click this file, or make a desktop shortcut to it. Close the two windows to stop the app.
cd /d "%~dp0"

where uv >nul 2>nul || (echo uv is not installed. Run: winget install astral-sh.uv & pause & exit /b 1)
where npm >nul 2>nul || (echo Node.js is not installed. Run: winget install OpenJS.NodeJS.LTS & pause & exit /b 1)

start "Character Tablet - back end" /d "%~dp0backend" cmd /k "uv run python -m app.seed && uv run uvicorn app.main:app --reload"
start "Character Tablet - front end" /d "%~dp0frontend" cmd /k "(if not exist node_modules npm ci) && npm run dev"

rem Give both servers a few seconds to start, then open the app.
timeout /t 8 /nobreak >nul
start "" http://localhost:5173
