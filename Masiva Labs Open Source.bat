@echo off
title Masiva Labs Open Source
cd /d "%~dp0"
node dist\cli\index.js ui
if errorlevel 1 pause
