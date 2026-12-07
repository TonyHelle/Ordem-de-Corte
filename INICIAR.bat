@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"
set "PORT=4285"
set "PYTHON_EXE="

where py >nul 2>nul
if not errorlevel 1 (
  for /f "delims=" %%I in ('py -3.13 -c "import sys; print(sys.executable)" 2^>nul') do set "PYTHON_EXE=%%I"
)
if not defined PYTHON_EXE (
  where python >nul 2>nul
  if not errorlevel 1 for /f "delims=" %%I in ('python -c "import sys; print(sys.executable)" 2^>nul') do set "PYTHON_EXE=%%I"
)
if not defined PYTHON_EXE if exist "%LocalAppData%\Programs\Python\Python313\python.exe" set "PYTHON_EXE=%LocalAppData%\Programs\Python\Python313\python.exe"

if not defined PYTHON_EXE (
  echo Python nao encontrado. Execute INSTALAR_DEPENDENCIAS.bat primeiro.
  pause
  exit /b 1
)

"%PYTHON_EXE%" -c "import flask, pyodbc, openpyxl, dotenv" >nul 2>nul
if errorlevel 1 (
  echo Dependencias ausentes. Execute INSTALAR_DEPENDENCIAS.bat primeiro.
  pause
  exit /b 1
)

echo ============================================================
echo ORDENS DE CORTE - AROEIRA V48
echo ============================================================
echo Python: %PYTHON_EXE%
echo Iniciando servidor local na porta %PORT%...
start "Servidor Ordem de Corte Aroeira" /min "%PYTHON_EXE%" "%~dp0app.py"
for /L %%i in (1,1,30) do (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "try {$r=Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2; if($r.StatusCode -eq 200){exit 0}else{exit 1}}catch{exit 1}" >nul 2>nul
  if not errorlevel 1 goto :ready
  timeout /t 1 /nobreak >nul
)
echo.
echo ERRO: servidor nao respondeu em 30 segundos.
echo Confira se a porta 4285 esta livre e veja a janela do servidor.
pause
exit /b 1
:ready
start "" "http://127.0.0.1:%PORT%"
echo.
echo Painel aberto. O servidor continua minimizado.
echo Nao abra index.html diretamente.
echo Para encerrar, feche a janela Servidor Ordem de Corte Aroeira.
pause
endlocal
