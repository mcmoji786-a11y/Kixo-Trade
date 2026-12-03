@echo off
rem Makes today's Kixo AI report now (it is also made by itself every night after training):
rem copies the server's live records to this PC and writes E:\Kixo AI Results\<date>\report.html.
set PY=E:\KixoAI\venv\Scripts\python.exe
"%PY%" "E:\Moxnexa Trade\ai\daily_report.py"
start "" "E:\Kixo AI Results\index.html"
