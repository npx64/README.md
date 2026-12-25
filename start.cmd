@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed. Get it from https://nodejs.org and try again.& pause & exit /b 1)
if not exist "node_modules\.package-lock.json" (echo Installing. This only happens once and can take a minute.& call npm ci || (echo The install didn't finish. The message above says why.& pause & exit /b 1))
echo Building the page...
call npm run build -- --logLevel error || (echo The build didn't finish. The message above says why.& pause & exit /b 1)
start "" http://localhost:4173
node server/index.js
pause
