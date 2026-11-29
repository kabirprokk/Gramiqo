@echo off
setlocal EnableExtensions
title Gramiqo Helper Setup
cd /d "%~dp0"

echo.
echo  ===== Gramiqo Helper Setup =====
echo  Installs yt-dlp + EJS + curl_cffi + ffmpeg and starts the helper in the background.
echo.

rem ---- Python ----
set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY ( where python >nul 2>nul && set "PY=python" )
if not defined PY (
  echo  Python not found - installing Python 3.12 with winget...
  winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
  echo.
  echo  Python installed. Please CLOSE this window and run Setup-Gramiqo-Helper.bat again.
  pause
  exit /b 0
)

rem ---- Node.js (needed by yt-dlp EJS to solve YouTube signatures) ----
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js not found - installing Node.js LTS with winget...
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  echo.
  echo  Node.js installed. Please CLOSE this window and run Setup-Gramiqo-Helper.bat again.
  pause
  exit /b 0
)

rem ---- Python packages ----
echo  Installing / updating packages...
%PY% -m pip install -U -r requirements.txt
if errorlevel 1 (
  echo  Package install failed. Check your internet connection and try again.
  pause
  exit /b 1
)

rem ---- Stop any old helper, start new one hidden ----
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*gramiqo_helper.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>nul

set "PYW="
for /f "delims=" %%i in ('%PY% -c "import sys,os;print(os.path.join(os.path.dirname(sys.executable),'pythonw.exe'))"') do set "PYW=%%i"
if not exist "%PYW%" set "PYW="

rem ---- Auto-start at every Windows login ----
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
if defined PYW (
  powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('%STARTUP%\Gramiqo Helper.lnk'); $s.TargetPath='%PYW%'; $s.Arguments='\"%~dp0gramiqo_helper.py\"'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Save()"
  start "" /B "%PYW%" "%~dp0gramiqo_helper.py"
) else (
  start "Gramiqo Helper" /MIN %PY% "%~dp0gramiqo_helper.py"
)

echo.
echo  Done! Gramiqo Helper is running and will start automatically with Windows.
echo  Reload your YouTube / Instagram tab - downloads now use real 1080p + 320k MP3.
echo.
pause
