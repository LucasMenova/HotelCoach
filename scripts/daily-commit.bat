@echo off
REM ============================================================
REM Domus - daily snapshot commit
REM
REM Registra TODAS as mudanças do working tree num commit e dá push.
REM Idempotente: se nao houver mudancas, sai limpo (sem commit vazio).
REM
REM Agendado via Windows Task Scheduler pra rodar todo dia as 14h.
REM ============================================================

cd /d "C:\Users\lucas\Desktop\Menova\Hotel Coach\hotel-coach"

REM Log simples (append) pra auditar em caso de falha
set "LOG=%~dp0daily-commit.log"
echo. >> "%LOG%"
echo [%date% %time%] === Daily commit start === >> "%LOG%"

REM Data YYYY-MM-DD pra compor a mensagem (evita dependencia de locale)
for /f "tokens=2 delims==" %%a in ('wmic OS Get localdatetime /value 2^>nul') do set "DT=%%a"
set "TODAY=%DT:~0,4%-%DT:~4,2%-%DT:~6,2%"

REM Estaging de tudo (respeita .gitignore — .env.local, .next, node_modules ficam de fora)
git add . >> "%LOG%" 2>&1

REM Sai zero se nada foi staged (working tree limpo)
git diff --cached --quiet
if %ERRORLEVEL% EQU 0 (
    echo [%date% %time%] Nada pra commitar, working tree limpo. >> "%LOG%"
    exit /b 0
)

REM Commit + push
git commit -m "auto: daily snapshot %TODAY%" >> "%LOG%" 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo [%date% %time%] FALHA no commit. >> "%LOG%"
    exit /b 1
)

git push >> "%LOG%" 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo [%date% %time%] FALHA no push. >> "%LOG%"
    exit /b 1
)

echo [%date% %time%] OK — snapshot %TODAY% no remoto. >> "%LOG%"
exit /b 0
