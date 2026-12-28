@echo off
rem `conn` in Conn's own terminal on Windows, which cannot run the script beside this.
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\..\conn.exe" "%~dp0..\cli\conn.js" %*
exit /b %errorlevel%
