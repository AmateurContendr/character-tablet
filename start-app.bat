@echo off
rem Starts Dragon Tablet on Windows, then opens the browser. The first time, it also installs the tools it needs.
rem With Windows Terminal installed (standard on Windows 11), the back end and front end run as two tabs in
rem one window; otherwise they open as two separate windows. Close the window (or tabs) to stop the app.
rem Double-click this file, or make a desktop shortcut to it.
cd /d "%~dp0"

if not exist "%~dp0deploy\windows\get-tools.bat" (echo Extract the whole ZIP first, then open start-app.bat in the extracted folder. & pause & exit /b 1)
call "%~dp0deploy\windows\get-tools.bat" uv npm || (pause & exit /b 1)

set "BACKEND_CMD=uv run python -m app.seed && uv run uvicorn app.main:app --reload"
rem npm install picks up packages added since the last pull (it's quick when nothing changed).
set "FRONTEND_CMD=npm install --no-audit --no-fund && npm run dev"

rem A Windows Terminal that is already open may not know tools installed a moment ago, so use plain windows then.
set "USE_TABS="
where wt >nul 2>nul && set "USE_TABS=1"
if defined TOOLS_JUST_INSTALLED set "USE_TABS="
if defined USE_TABS (
  wt -w new new-tab --title "Back end" --suppressApplicationTitle -d "%~dp0backend" cmd /k "%BACKEND_CMD%" ; new-tab --title "Front end" --suppressApplicationTitle -d "%~dp0frontend" cmd /k "%FRONTEND_CMD%"
) else (
  start "Dragon Tablet - back end" /d "%~dp0backend" cmd /k "%BACKEND_CMD%"
  start "Dragon Tablet - front end" /d "%~dp0frontend" cmd /k "%FRONTEND_CMD%"
)

rem Open the app once both servers answer. The first start downloads Python and packages, so it can take minutes.
echo Starting Dragon Tablet. The first start can take a few minutes. Your browser opens when it's ready.
set /a TRIES=0
:wait
curl -s -o nul http://127.0.0.1:8000/ && curl -s -o nul http://localhost:5173/ && goto ready
set /a TRIES+=1
if %TRIES% geq 300 (echo Dragon Tablet hasn't started. Look for an error in the back end and front end windows. & pause & exit /b 1)
ping -n 3 127.0.0.1 >nul
goto wait
:ready
start "" http://localhost:5173
