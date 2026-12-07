@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"
set "REQ=%~dp0requirements.txt"
set "PYTHON_EXE="
set "PY_INSTALLER=%TEMP%\python-3.13.17-amd64.exe"

echo ============================================================
echo INSTALADOR - ORDENS DE CORTE AROEIRA V48
echo ============================================================
echo Pasta do projeto: %~dp0
echo.

REM 1) Tenta localizar Python 3.13 pelo launcher oficial.
where py >nul 2>nul
if not errorlevel 1 (
  for /f "delims=" %%I in ('py -3.13 -c "import sys; print(sys.executable)" 2^>nul') do set "PYTHON_EXE=%%I"
)

REM 2) Se nao encontrou, tenta um Python funcional pelo comando python.
if not defined PYTHON_EXE (
  where python >nul 2>nul
  if not errorlevel 1 (
    for /f "delims=" %%I in ('python -c "import sys; print(sys.executable)" 2^>nul') do set "PYTHON_EXE=%%I"
  )
)

REM 3) Se ainda nao encontrou, tenta o local padrao de instalacao por usuario.
if not defined PYTHON_EXE if exist "%LocalAppData%\Programs\Python\Python313\python.exe" set "PYTHON_EXE=%LocalAppData%\Programs\Python\Python313\python.exe"

REM 4) Se nao existe Python, baixa o instalador oficial do python.org e instala so para este usuario.
if not defined PYTHON_EXE (
  echo Python nao encontrado. Vou baixar e instalar o Python 3.13.17 automaticamente.
  echo O download e feito diretamente do site oficial python.org.
  echo.
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-amd64.exe' -OutFile '%PY_INSTALLER%' -UseBasicParsing"
  if errorlevel 1 (
    echo.
    echo ERRO: nao consegui baixar o Python. Verifique a internet ou bloqueios da empresa.
    echo Tambem e possivel instalar pelo site https://www.python.org/downloads/windows/
    pause
    exit /b 1
  )
  echo Instalando Python para o usuario atual. Pode levar alguns minutos...
  start /wait "" "%PY_INSTALLER%" /quiet InstallAllUsers=0 PrependPath=1 Include_pip=1 Include_launcher=1 Include_test=0 Shortcuts=0
  if errorlevel 1 (
    echo O instalador silencioso nao concluiu. Vou abrir o instalador para finalizar manualmente.
    start /wait "" "%PY_INSTALLER%"
  )
  if exist "%LocalAppData%\Programs\Python\Python313\python.exe" set "PYTHON_EXE=%LocalAppData%\Programs\Python\Python313\python.exe"
)

if not defined PYTHON_EXE (
  echo.
  echo ERRO: Python ainda nao foi localizado depois da instalacao.
  echo Reinicie esta janela ou instale o Python 3.13 pelo site oficial.
  pause
  exit /b 1
)

echo Python encontrado:
echo %PYTHON_EXE%
"%PYTHON_EXE%" --version
if errorlevel 1 (
  echo ERRO: o Python localizado nao conseguiu iniciar.
  pause
  exit /b 1
)

REM Garante que o pip exista.
"%PYTHON_EXE%" -m pip --version >nul 2>nul
if errorlevel 1 (
  echo Preparando o pip...
  "%PYTHON_EXE%" -m ensurepip --upgrade
  if errorlevel 1 (
    echo ERRO: nao foi possivel preparar o pip.
    pause
    exit /b 1
  )
)

if not exist "%REQ%" (
  echo ERRO: requirements.txt nao esta na pasta do projeto:
  echo %REQ%
  pause
  exit /b 1
)

echo.
echo Instalando Flask, pyodbc e openpyxl (exportacao Excel)...
"%PYTHON_EXE%" -m pip install --upgrade pip
if errorlevel 1 echo Aviso: nao foi possivel atualizar o pip; vou continuar.
"%PYTHON_EXE%" -m pip install -r "%REQ%"
if errorlevel 1 (
  echo.
  echo ERRO: falha ao instalar as dependencias.
  echo Verifique a internet, o proxy ou as politicas de TI.
  pause
  exit /b 1
)

echo.
echo ============================================================
echo INSTALACAO CONCLUIDA!
echo Agora execute INICIAR.bat.
echo ============================================================
pause
endlocal
