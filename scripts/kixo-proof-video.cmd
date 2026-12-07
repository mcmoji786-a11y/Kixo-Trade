@echo off
rem Kixo proof video: one click makes the AI call video and picture of the biggest coin
rem Kixo AI called Danger on that then crashed, and opens the folder. See kixo-proof-video.mjs.
title Kixo Proof Video
echo Kixo Proof Video: finding a coin and recording its video (about a minute)...
node "%~dp0kixo-proof-video.mjs"
echo.
pause
