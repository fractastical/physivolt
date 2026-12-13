@echo off
python -u "%~dp0serve_quest.py" "%~dp0index.html"
if errorlevel 1 pause
