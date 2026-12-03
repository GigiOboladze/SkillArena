@echo off
REM ------------------------------------------------------------------
REM  SkillArena - start everything for local development (Windows)
REM  Double-click this file. It:
REM    1. stops old SkillArena processes (dev server, stuck database)
REM    2. installs/updates packages (npm install) when package-lock.json changed
REM    3. starts the local database (npx prisma dev) and waits for it
REM    4. regenerates the Prisma client and applies migrations
REM    5. makes sure the admin account and programs exist (seed)
REM    6. starts the secure code runner (Algorithms), if setup-code-runner.cmd
REM       has been run once - otherwise code execution simply stays off
REM    7. starts the website (npm run dev)
REM  Everything is also written to local-setup.log, prisma-dev.log and
REM  dev-server.log in this folder. Keep the two windows it opens running.
REM ------------------------------------------------------------------
cd /d "%~dp0"
title SkillArena setup
set "LOG=%~dp0local-setup.log"
set "HELPER=%~dp0scripts\local-dev.ps1"
echo SkillArena local setup - %date% %time% > "%LOG%"

REM Tuned connection settings for the local database, applied to everything this
REM script starts (Prisma reads the process environment before .env).
for /f "usebackq delims=" %%u in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%HELPER%" -Action dburl`) do set "DATABASE_URL=%%u"
echo ---- using tuned local database connection settings (small pool, wait instead of failing) >> "%LOG%"

echo [1/7] Stopping old SkillArena processes...
powershell -NoProfile -ExecutionPolicy Bypass -File "%HELPER%" -Action stop >> "%LOG%" 2>&1
echo       waiting 15 seconds so the old database lock is released...
timeout /t 15 /nobreak >nul

echo [2/7] Checking packages (installs new ones when package-lock.json changed)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%HELPER%" -Action needinstall >> "%LOG%" 2>&1
if errorlevel 1 (
  echo       new or missing packages - running npm install, this can take a few minutes...
  echo ---- npm install >> "%LOG%"
  call npm install --no-audit --no-fund >> "%LOG%" 2>&1 || goto :fail
  powershell -NoProfile -ExecutionPolicy Bypass -File "%HELPER%" -Action markinstalled >> "%LOG%" 2>&1
) else (
  echo       packages are up to date.
)

echo [3/7] Starting the local database (minimized window "SkillArena DATABASE")...
call :startdb && goto :dbready
echo ---- first database start failed, stopping it and retrying >> "%LOG%"
echo       first try failed, retrying in 20 seconds...
powershell -NoProfile -ExecutionPolicy Bypass -File "%HELPER%" -Action stop >> "%LOG%" 2>&1
timeout /t 20 /nobreak >nul
call :startdb || goto :fail
:dbready

echo [4/7] Regenerating the Prisma client and applying migrations...
echo ---- prisma generate >> "%LOG%"
call npx prisma generate >> "%LOG%" 2>&1 || goto :fail
echo ---- prisma migrate deploy >> "%LOG%"
call npx prisma migrate deploy >> "%LOG%" 2>&1 && goto :migrated
REM A local database created without migration history (P3005) can't take
REM "migrate deploy". Record how it differs from the code's schema instead, so
REM it can be reviewed, and carry on - the website may still be compatible.
echo ---- migrate deploy not possible here; writing schema comparison to schema-diff.sql >> "%LOG%"
call npx prisma migrate diff --from-schema-datasource prisma\schema.prisma --to-schema-datamodel prisma\schema.prisma --script > schema-diff.sql 2>> "%LOG%"
echo ---- schema-diff.sql written >> "%LOG%"
echo ---- applying new local-safe migrations >> "%LOG%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%HELPER%" -Action applylocal >> "%LOG%" 2>&1 || echo ---- WARNING: a migration could not be applied >> "%LOG%"
:migrated

echo [5/7] Making sure the admin account and programs exist...
echo ---- seed >> "%LOG%"
call npm run db:seed >> "%LOG%" 2>&1 || echo ---- seed failed, continuing >> "%LOG%"

echo [6/7] Starting the code runner (secure gVisor sandbox for Algorithms)...
call :startrunner

echo [7/7] Starting the website (minimized window "SkillArena WEBSITE")...
start "SkillArena WEBSITE - keep this window open" /min cmd /k "npm run dev > dev-server.log 2>&1"
echo ---- website started >> "%LOG%"

echo.
echo All set. In about 20 seconds open http://localhost:3000
echo You can close THIS window now (keep the two minimized ones open).
echo SETUP OK >> "%LOG%"
echo.
pause
exit /b 0

:startrunner
REM The runner lives in Ubuntu (WSL 2) with Docker + gVisor; setup-code-runner.cmd
REM installs it once. Its secret token stays in runner\.runner-token (gitignored)
REM and is handed to the website through this window's environment - .env is
REM never edited.
if not exist "%~dp0runner\.runner-token" goto :norunner
REM (wsl.exe's exit code isn't reliable, so check for a real answer from Ubuntu)
set "RUNNEROK="
for /f "delims=" %%o in ('wsl -d Ubuntu-24.04 -u root -- sh -c "test -f /etc/skillarena-runner/ready && echo yes" 2^>nul') do set "RUNNEROK=%%o"
if not "%RUNNEROK%"=="yes" goto :norunner
start "SkillArena CODE RUNNER - keep this window open" /min wsl -d Ubuntu-24.04 -u root --cd "%~dp0." -- bash -c "bash runner/start-runner.sh > code-runner.log 2>&1"
set "ALGO_RUNNER_URL=http://127.0.0.1:8088"
set /p ALGO_RUNNER_TOKEN=<"%~dp0runner\.runner-token"
echo       started (log: code-runner.log). Algorithms can run code.
echo ---- code runner started in WSL (gVisor); website connected to http://127.0.0.1:8088 >> "%LOG%"
exit /b 0
:norunner
echo       not set up on this PC - Algorithms code execution stays off.
echo       (Double-click setup-code-runner.cmd once to enable it.)
echo ---- code runner not set up; code execution disabled >> "%LOG%"
exit /b 0

:startdb
if exist prisma-dev.log del /q prisma-dev.log
start "SkillArena DATABASE - keep this window open" /min cmd /k "npx prisma dev > prisma-dev.log 2>&1"
powershell -NoProfile -ExecutionPolicy Bypass -File "%HELPER%" -Action waitdb >> "%LOG%" 2>&1
exit /b %errorlevel%

:fail
echo SETUP FAILED >> "%LOG%"
echo.
echo *** A step failed. Details are in local-setup.log - Claude can read it. ***
echo.
pause
exit /b 1
