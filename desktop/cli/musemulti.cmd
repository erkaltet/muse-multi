@echo off
rem musemulti for Windows: runs musemulti.mjs (beside this file) with the app's own runtime when this file sits inside an
rem installed MuseMulti (<app>\resources\cli), else with Node.js from PATH. Arguments and the exit code pass through.
setlocal
set "M4_CLI=%~dp0musemulti.mjs"
set "M4_APP=%~dp0..\..\MuseMulti.exe"
if exist "%M4_APP%" goto app
where node >nul 2>nul
if errorlevel 1 goto nonode
node "%M4_CLI%" %*
exit /b %ERRORLEVEL%

:app
set ELECTRON_RUN_AS_NODE=1
"%M4_APP%" "%M4_CLI%" %*
exit /b %ERRORLEVEL%

:nonode
echo musemulti: Node.js 20 or newer is needed ^(https://nodejs.org^) - or use the musemulti that comes with the MuseMulti app. 1>&2
exit /b 1
