@echo off
rem Manage the accounts on this computer's Dragon Tablet.
rem Double-click this file. It lists every account; pick one to make it an Admin (Admins choose who can create campaigns, in the
rem app under Account settings, Admin) or to delete it. Nothing is deleted until you type DELETE.
rem It deletes at once: there is no 10-day wait like "Delete my account" in the app has.
rem Deleting an account also deletes the campaigns where it is the only DM. Its characters in other people's
rem campaigns stay with their DM.
call "%~dp0deploy\windows\get-tools.bat" uv || (pause & exit /b 1)
cd /d "%~dp0backend"
uv run python -m app.accounts
echo.
pause
