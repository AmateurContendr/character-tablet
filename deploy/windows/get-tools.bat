@echo off
rem Makes sure the tools Dragon Tablet needs are on this PC, and installs the missing ones with winget
rem (Windows' own app installer). start-app.bat and manage-accounts.bat run this; you don't need to open it.
rem Usage: call get-tools.bat uv npm
rem No setlocal here on purpose: the script that calls this one needs the updated PATH.

:next
if "%~1"=="" exit /b 0
if "%~1"=="uv" call :need uv astral-sh.uv "uv" https://docs.astral.sh/uv/getting-started/installation/ || exit /b 1
if "%~1"=="npm" call :need npm OpenJS.NodeJS.LTS "Node.js" https://nodejs.org/en/download || exit /b 1
shift
goto next

rem :need <command> <winget id> <name> <download page>
:need
where %1 >nul 2>nul && exit /b 0
call :refresh_path
where %1 >nul 2>nul && exit /b 0
where winget >nul 2>nul || goto no_winget

echo.
echo Installing %~3, which Dragon Tablet needs. This happens only once.
echo If Windows asks for permission, choose Yes.
winget install --id %2 --exact --source winget --silent --accept-package-agreements --accept-source-agreements

rem winget also reports an error for "already installed", so look for the tool itself instead.
call :refresh_path
where %1 >nul 2>nul || goto failed
set "TOOLS_JUST_INSTALLED=1"
exit /b 0

:no_winget
echo.
echo %~3 is missing, and this PC doesn't have winget to install it with.
goto by_hand

:failed
echo.
echo %~3 could not be installed. Check your internet connection and try again.
:by_hand
echo You can also install it yourself from %4 and then open this file again.
exit /b 1

rem A window keeps the PATH (the list of folders Windows looks for programs in) it was opened with.
rem Read the current one, so a tool that was just installed is found without restarting anything.
:refresh_path
if not defined TOOLS_OLD_PATH set "TOOLS_OLD_PATH=%PATH%"
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%TOOLS_OLD_PATH%;%%P"
exit /b 0
