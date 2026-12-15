@echo off
rem Delete accounts on this computer's Dungeon Tablet (for example ones made with a mistyped email).
rem Double-click this file. It lists every account and asks which to delete; nothing is deleted until you type DELETE.
rem It deletes at once: there is no 10-day wait like "Delete my account" in the app has.
rem Deleting an account also deletes the campaigns where it is the only DM. Its characters in other people's
rem campaigns stay with their DM.
cd /d "%~dp0backend"
where uv >nul 2>nul || (echo uv is not installed. Run: winget install astral-sh.uv & pause & exit /b 1)
uv run python -m app.accounts
echo.
pause
