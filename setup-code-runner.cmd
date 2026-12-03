@echo off
REM ------------------------------------------------------------------
REM  SkillArena - ONE-TIME setup of the secure code runner (Windows)
REM  Double-click this file once. It:
REM    1. installs WSL 2 + Ubuntu 24.04 if they are missing
REM       (Windows asks for administrator permission; a restart may be needed -
REM        then just double-click this file again)
REM    2. inside Ubuntu: installs Docker + gVisor + Node, registers gVisor with
REM       Docker (no network in sandboxes), builds the sandbox image and creates
REM       the runner's secret token (runner\.runner-token - never committed)
REM  Afterwards start-local-windows.cmd starts the runner automatically and
REM  connects the website to it. Details: runner\README.md
REM ------------------------------------------------------------------
cd /d "%~dp0"
title SkillArena code runner setup
set "DISTRO=Ubuntu-24.04"
set "LOG=%~dp0setup-code-runner.log"
REM Readable (UTF-8) wsl.exe messages in the log.
set "WSL_UTF8=1"
echo SkillArena code runner setup - %date% %time% > "%LOG%"

echo [1/2] Checking WSL and %DISTRO%...
REM wsl.exe's exit code can't be trusted (it reports success even when the
REM distribution doesn't exist yet), so Ubuntu must actually answer.
call :ubuntuready && goto :haveubuntu

echo       %DISTRO% is not installed yet - installing it now.
echo       Windows will ask for administrator permission - click Yes.
echo       A second window opens for the install. If Ubuntu asks for a new UNIX
echo       username and password, choose any (they are only for Ubuntu), then
echo       type  exit  and press Enter. This window continues after that.
echo ---- wsl --install -d %DISTRO% (elevated) >> "%LOG%"
REM Installing needs administrator rights: run it elevated and wait for it.
powershell -NoProfile -Command "try { Start-Process -FilePath wsl.exe -ArgumentList '--install','-d','%DISTRO%' -Verb RunAs -Wait -ErrorAction Stop } catch { Write-Output ('elevation refused or failed: ' + $_.Exception.Message) }" >> "%LOG%" 2>&1
call :ubuntuready && goto :haveubuntu
echo ---- %DISTRO% not usable yet after install (restart pending?) >> "%LOG%"
echo.
echo  *** WSL needs a Windows restart to finish installing. ***
echo  Restart your PC, then double-click setup-code-runner.cmd again.
echo  (If it still fails after a restart: virtualization may be turned off in
echo   your PC's BIOS/UEFI settings - WSL 2 needs it.)
echo.
pause
exit /b 1

:haveubuntu
echo       %DISTRO% is ready.
echo [2/2] Installing Docker + gVisor inside Ubuntu (several minutes the first time)...
echo       Progress is written to setup-code-runner.log
wsl -d %DISTRO% -u root --cd "%~dp0." -- bash runner/setup-linux.sh >> "%LOG%" 2>&1
REM Success only if setup-linux.sh got all the way to writing the token.
if not exist "%~dp0runner\.runner-token" goto :fail
call :ubuntufile /etc/skillarena-runner/ready || goto :fail
echo SETUP OK >> "%LOG%"
echo.
echo All set. Close any running SkillArena windows and double-click
echo start-local-windows.cmd - it now starts the code runner too.
echo.
pause
exit /b 0

:ubuntuready
REM Succeeds only if a command really ran inside Ubuntu.
set "WSLOK="
for /f "delims=" %%o in ('wsl -d %DISTRO% -u root -- echo skillarena-wsl-ok 2^>nul') do set "WSLOK=%%o"
if "%WSLOK%"=="skillarena-wsl-ok" exit /b 0
exit /b 1

:ubuntufile
set "WSLOK="
for /f "delims=" %%o in ('wsl -d %DISTRO% -u root -- sh -c "test -f %1 && echo yes" 2^>nul') do set "WSLOK=%%o"
if "%WSLOK%"=="yes" exit /b 0
exit /b 1

:fail
echo SETUP FAILED >> "%LOG%"
echo.
echo *** Setup failed. Last lines of setup-code-runner.log: ***
powershell -NoProfile -Command "Get-Content -Tail 15 '%LOG%'"
echo.
pause
exit /b 1
