@echo off
cd /d "%~dp0site" || (echo Gere os dados no painel primeiro. & pause & exit /b 1)
if not exist .git (git init & git branch -M main)
git add -A
git commit -m "Atualiza painel %date% %time%"
git push -u origin main
pause
