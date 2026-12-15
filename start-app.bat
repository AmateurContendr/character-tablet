@echo off
rem Starts Character Tablet on Windows, then opens the browser.
rem With Windows Terminal installed (standard on Windows 11), the back end and front end run as two tabs in
rem one window; otherwise they open as two separate windows. Close the window (or tabs) to stop the app.
rem Double-click this file, or make a desktop shortcut to it.
cd /d "%~dp0"

where uv >nul 2>nul || (echo uv is not installed. Run: winget install astral-sh.uv & pause & exit /b 1)
where npm >nul 2>nul || (echo Node.js is not installed. Run: winget install OpenJS.NodeJS.LTS & pause & exit /b 1)

set "BACKEND_CMD=uv run python -m app.seed && uv run uvicorn app.main:app --reload"
rem npm install picks up packages added since the last pull (it's quick when nothing changed).
set "FRONTEND_CMD=npm install --no-audit --no-fund && npm run dev"

where wt >nul 2>nul
if %errorlevel%==0 (
  wt -w new new-tab --title "Back end" --suppressApplicationTitle -d "%~dp0backend" cmd /k "%BACKEND_CMD%" ; new-tab --title "Front end" --suppressApplicationTitle -d "%~dp0frontend" cmd /k "%FRONTEND_CMD%"
) else (
  start "Character Tablet - back end" /d "%~dp0backend" cmd /k "%BACKEND_CMD%"
  start "Character Tablet - front end" /d "%~dp0frontend" cmd /k "%FRONTEND_CMD%"
)

rem Give both servers a few seconds to start, then open the app.
timeout /t 8 /nobreak >nul
start "" http://localhost:5173
