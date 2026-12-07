from __future__ import annotations

import csv
import io
import gzip
import base64
import json
import urllib.request
import urllib.error
import os
import re
import hmac
import hashlib
import secrets
import time
import unicodedata
from functools import wraps
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

from flask import Flask, jsonify, request, send_from_directory, Response, session
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

try:
    import pyodbc
except ImportError:
    pyodbc = None

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent / ".env")
except ImportError:
    # O instalador instala python-dotenv; sem ele, ainda é possível usar
    # variáveis de ambiente definidas diretamente no Windows.
    pass

BASE_DIR = Path(__file__).resolve().parent
DSN = os.environ.get("ORACLE_DSN", "controle_agr").strip()
DB_USER = os.environ.get("ORACLE_USER", "").strip()
DB_PASSWORD = os.environ.get("ORACLE_PASSWORD", "")
PORT = int(os.environ.get("ORDENS_PORT", "4285"))
SEASON_START = date(2026, 3, 1)
MAX_DAYS = 550
MAX_ROWS = 500_000

app = Flask(__name__, static_folder=None)
app.secret_key = os.environ.get("ORDENS_SESSION_SECRET") or secrets.token_hex(32)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=False,  # O painel local usa HTTP em localhost.
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
)

# Contas habilitadas para o acesso ao painel. O login aceita nome completo ou primeiro.ultimo.
USERS = {
    "tonyhelle": "Tony Helle",
    "dimensonlima": "Dimenson Lima",
    "biancafaria": "Bianca Faria",
    "jacksonsantos": "Jackson Santos",
    "christiansilva": "Christian Silva",
    "lucasmelo": "Lucas Melo",
    "talamanteneto": "Talamante Neto",
    "tamiresdias": "Tamires Dias",
    "vitoriomarques": "Vitorio Marques",
    "arthurcosta": "Arthur Costa",
}
# Senha padrão definida na implantação, armazenada somente como hash PBKDF2-SHA256.
DEFAULT_PASSWORD_HASH = os.environ.get("ORDENS_LOGIN_PASSWORD_HASH", "").strip()
LOGIN_ATTEMPTS: dict[str, list[float]] = {}
LAST_DASHBOARD_DATA: dict[str, Any] | None = None
LAST_OS_DATA: dict[str, Any] | None = None


def normalize_username(value: str) -> str:
    value = (value or "").strip().lower()
    # Se for informado um e-mail, usa somente o identificador antes do @.
    if "@" in value:
        value = value.split("@", 1)[0]
    value = unicodedata.normalize("NFKD", value)
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]", "", value)


def verify_default_password(password: str) -> bool:
    try:
        algorithm, rounds, salt_hex, expected_hex = DEFAULT_PASSWORD_HASH.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(rounds))
        return hmac.compare_digest(derived.hex(), expected_hex)
    except (ValueError, TypeError):
        return False


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if session.get("user_id") not in USERS:
            return jsonify({"ok": False, "erro": "Acesso não autenticado. Entre novamente."}), 401
        return view(*args, **kwargs)
    return wrapped

SQL_BASE = """
SELECT
    HE.CD_SIST_COLH,
    HE.CD_FREN_TRAN,
    HE.DT_QUEIMA,
    HE.FG_SITUACAO,
    HE.DT_FECHAMENTO,
    HE.NO_QUEIMA,
    DE.CD_UPNIVEL1,
    DE.CD_UPNIVEL2,
    DE.CD_UPNIVEL3,
    DE.QT_ESTIM,
    DE.QT_AREA,
    DE.FG_PARC_TOT,
    DE.QT_TCH
FROM PIMSCS.QUEIMA_HE HE
INNER JOIN PIMSCS.QUEIMA_DE DE
    ON HE.NO_QUEIMA = DE.NO_QUEIMA
WHERE HE.DT_QUEIMA >= TO_DATE(?, 'YYYY-MM-DD')
  AND HE.DT_QUEIMA < TO_DATE(?, 'YYYY-MM-DD') + 1
ORDER BY HE.DT_QUEIMA DESC, HE.NO_QUEIMA DESC
"""

# Realizado: consolida as movimentações da APT_CARGAS por OC antes de relacionar
# com a área e a estimativa de QUEIMA_DE. Isso evita multiplicar toneladas quando
# uma mesma OC possui vários talhões no detalhe da ordem.
SQL_REALIZADO = """
WITH CARGAS AS (
    SELECT
        AC.NO_QUEIMA,
        SUM(NVL(AC.QT_LIQUIDO, 0)) / 1000 AS QT_REALIZADO, -- converte QT_LIQUIDO para toneladas
        CASE
            WHEN SUM(NVL(AC.QT_LIQUIDO, 0)) > 0 THEN
                SUM(NVL(AC.QT_DISTANCIA, 0) * NVL(AC.QT_LIQUIDO, 0))
                / SUM(NVL(AC.QT_LIQUIDO, 0))
            ELSE NULL
        END AS QT_DISTANCIA_MEDIA,
        MIN(AC.DT_MOVIMENTO) AS DT_PRIMEIRO_MOVIMENTO,
        MAX(AC.DT_MOVIMENTO) AS DT_MOVIMENTO
    FROM PIMSCS.APT_CARGAS AC
    WHERE AC.DT_MOVIMENTO >= TO_DATE(?, 'YYYY-MM-DD')
      AND AC.DT_MOVIMENTO < TO_DATE(?, 'YYYY-MM-DD') + 1
    GROUP BY AC.NO_QUEIMA
),
CABECALHO AS (
    SELECT
        HE.NO_QUEIMA,
        MAX(HE.CD_FREN_TRAN) AS CD_FREN_TRAN,
        MAX(HE.DT_QUEIMA) AS DT_QUEIMA,
        MAX(HE.DT_FECHAMENTO) AS DT_FECHAMENTO
    FROM PIMSCS.QUEIMA_HE HE
    INNER JOIN CARGAS C ON C.NO_QUEIMA = HE.NO_QUEIMA
    GROUP BY HE.NO_QUEIMA
),
DETALHE AS (
    SELECT
        DE.NO_QUEIMA,
        SUM(NVL(DE.QT_AREA, 0)) AS QT_AREA,
        SUM(NVL(DE.QT_ESTIM, 0)) AS QT_ESTIM
    FROM PIMSCS.QUEIMA_DE DE
    INNER JOIN CARGAS C ON C.NO_QUEIMA = DE.NO_QUEIMA
    GROUP BY DE.NO_QUEIMA
)
SELECT
    C.NO_QUEIMA,
    C.QT_REALIZADO,
    C.QT_DISTANCIA_MEDIA,
    C.DT_MOVIMENTO,
    C.DT_PRIMEIRO_MOVIMENTO,
    H.CD_FREN_TRAN,
    H.DT_QUEIMA,
    H.DT_FECHAMENTO,
    NVL(D.QT_AREA, 0) AS QT_AREA,
    NVL(D.QT_ESTIM, 0) AS QT_ESTIM
FROM CARGAS C
LEFT JOIN CABECALHO H ON H.NO_QUEIMA = C.NO_QUEIMA
LEFT JOIN DETALHE D ON D.NO_QUEIMA = C.NO_QUEIMA
ORDER BY C.DT_MOVIMENTO DESC, C.NO_QUEIMA DESC
"""

# Acompanhamento operacional: considera apenas OCs abertas cuja data de abertura
# esteja no período selecionado, mas soma TODAS as movimentações até a data final.
# Assim o percentual de conclusão não zera quando o usuário escolhe um período curto.
SQL_ACOMPANHAMENTO_OCS = """
WITH OCS_ABERTAS AS (
    SELECT
        HE.NO_QUEIMA,
        MAX(HE.CD_FREN_TRAN) AS CD_FREN_TRAN,
        MIN(HE.DT_QUEIMA) AS DT_ABERTURA
    FROM PIMSCS.QUEIMA_HE HE
    WHERE HE.DT_QUEIMA >= TO_DATE(?, 'YYYY-MM-DD')
      AND HE.DT_QUEIMA < TO_DATE(?, 'YYYY-MM-DD') + 1
    GROUP BY HE.NO_QUEIMA
    HAVING MAX(HE.DT_FECHAMENTO) IS NULL
),
ESTIMATIVA AS (
    SELECT
        DE.NO_QUEIMA,
        SUM(NVL(DE.QT_ESTIM, 0)) AS QT_ESTIM,
        SUM(NVL(DE.QT_AREA, 0)) AS QT_AREA
    FROM PIMSCS.QUEIMA_DE DE
    INNER JOIN OCS_ABERTAS O ON O.NO_QUEIMA = DE.NO_QUEIMA
    GROUP BY DE.NO_QUEIMA
),
MOVIMENTOS AS (
    SELECT
        AC.NO_QUEIMA,
        SUM(NVL(AC.QT_LIQUIDO, 0)) / 1000 AS QT_REALIZADO,
        MAX(AC.DT_MOVIMENTO) AS DT_ULTIMO_MOVIMENTO
    FROM PIMSCS.APT_CARGAS AC
    INNER JOIN OCS_ABERTAS O ON O.NO_QUEIMA = AC.NO_QUEIMA
    WHERE AC.DT_MOVIMENTO < TO_DATE(?, 'YYYY-MM-DD') + 1
    GROUP BY AC.NO_QUEIMA
)
SELECT
    O.NO_QUEIMA,
    O.CD_FREN_TRAN,
    O.DT_ABERTURA,
    NVL(E.QT_ESTIM, 0) AS QT_ESTIM,
    NVL(E.QT_AREA, 0) AS QT_AREA,
    NVL(M.QT_REALIZADO, 0) AS QT_REALIZADO,
    M.DT_ULTIMO_MOVIMENTO
FROM OCS_ABERTAS O
LEFT JOIN ESTIMATIVA E ON E.NO_QUEIMA = O.NO_QUEIMA
LEFT JOIN MOVIMENTOS M ON M.NO_QUEIMA = O.NO_QUEIMA
ORDER BY O.DT_ABERTURA, O.NO_QUEIMA
"""


# Consulta de conferência das Ordens de Serviço enviada pelo usuário.
SQL_OS_CONFERENCIA = r"""
-- CONFERENCIA DE ORDENS DE SERVICO (OS)
-- Consulta fornecida para PIMSCS.PA_OS_HE / PA_OS_DE.
SELECT
    OHE.NO_OS ORDEM,
    OHE.DT_EMISSAO_OS DATA_EMISSAO,
    OHE.CD_CCUSTO CUSTO,
    CC.DE_CCUSTO CCUSTO,
    OHE.CD_OPERACAO OPERACAO,
    OPER.DE_OPERACAO OPERACAO2,
    OHE.DT_FIM_PREV PREVISAO,
    TRUNC(OHE.DT_FIM_PREV) - TRUNC(SYSDATE) DIFERENCA,
    OHE.DT_FECHAMENTO FECHAMENTO,
    ODE.CD_UPNIVEL1 FAZENDA,
    ODE.CD_UPNIVEL3 TALHAO,
    SUM(UP3.QT_AREA_PROD) PRODUTIVIDADE,
    SUM(ODE.QT_AREA) OS,
    SUM(NVL(EX.QT_AREA_EXECUT, 0)) REALIZADA,
    CASE
        WHEN SUM(NVL(EX.QT_AREA_EXECUT, 0)) = 0 THEN 0
        WHEN SUM(NVL(EX.QT_AREA_EXECUT, 0)) >= SUM(ODE.QT_AREA) THEN 2
        ELSE 1
    END STATUS,
    SUM(ODE.QT_AREA) - SUM(NVL(EX.QT_AREA_EXECUT, 0)) A_REALIZAR,
    OHE.CD_FUNC_RESP
FROM pimscs.PA_OS_HE OHE,
     pimscs.PA_OS_DE ODE,
     pimscs.CCUSTOS CC,
     pimscs.OPERACOES OPER,
     pimscs.UPNIVEL3 UP3,
     (
        SELECT
            EX1.NO_OS,
            EX1.CD_UPNIVEL1,
            EX1.CD_UPNIVEL2,
            EX1.CD_UPNIVEL3,
            SUM(EX1.AREA_EXEC) QT_AREA_EXECUT
        FROM
        (
            SELECT
                NO_OS,
                CD_UPNIVEL1,
                CD_UPNIVEL2,
                CD_UPNIVEL3,
                SUM(QT_AREA_EXECUT) AREA_EXEC,
                'EXEC' TIPO
            FROM pimscs.PA_OS_EXECUT
            WHERE INSTANCIA = 1
            GROUP BY NO_OS, CD_UPNIVEL1, CD_UPNIVEL2, CD_UPNIVEL3
            UNION
            SELECT
                NO_OS,
                CD_UPNIVEL1,
                CD_UPNIVEL2,
                CD_UPNIVEL3,
                0 AREA_EXEC,
                'DET' TIPO
            FROM pimscs.PA_OS_DE ODE2
            WHERE INSTANCIA = 1
        ) EX1
        GROUP BY EX1.NO_OS, EX1.CD_UPNIVEL1, EX1.CD_UPNIVEL2, EX1.CD_UPNIVEL3
     ) EX
WHERE ODE.NO_OS = OHE.NO_OS
  AND ODE.INSTANCIA = 1
  AND ODE.INSTANCIA = OHE.INSTANCIA
  AND OHE.CD_CCUSTO = CC.CD_CCUSTO
  AND OHE.CD_OPERACAO = OPER.CD_OPERACAO
  AND OHE.FG_SITUACAO IN ('A', 'F')
  AND ODE.CD_UPNIVEL3 = UP3.CD_UPNIVEL3
  AND ODE.CD_UPNIVEL2 = UP3.CD_UPNIVEL2
  AND ODE.CD_UPNIVEL1 = UP3.CD_UPNIVEL1
  AND ODE.CD_SAFRA = UP3.CD_SAFRA
  AND UP3.CD_SAFRA IN ('2028', '2027', '2026', '2025')
  AND ODE.NO_OS = EX.NO_OS
  AND ODE.CD_UPNIVEL1 = EX.CD_UPNIVEL1
  AND ODE.CD_UPNIVEL2 = EX.CD_UPNIVEL2
  AND ODE.CD_UPNIVEL3 = EX.CD_UPNIVEL3
GROUP BY
    OHE.NO_OS,
    OHE.DT_EMISSAO_OS,
    OHE.CD_CCUSTO,
    CC.DE_CCUSTO,
    OHE.CD_OPERACAO,
    OPER.DE_OPERACAO,
    OHE.DT_FIM_PREV,
    OHE.DT_FECHAMENTO,
    ODE.CD_UPNIVEL1,
    ODE.CD_UPNIVEL3,
    OHE.CD_FUNC_RESP
ORDER BY 9, 1;
"""


# Talhões das OCs que tiveram movimentação no período escolhido.
# Consulta separada da visão geral para incluir também OCs abertas antes do início do filtro.
SQL_DETALHES_REALIZADOS = """
WITH OCS_COM_MOVIMENTO AS (
    SELECT AC.NO_QUEIMA
    FROM PIMSCS.APT_CARGAS AC
    WHERE AC.DT_MOVIMENTO >= TO_DATE(?, 'YYYY-MM-DD')
      AND AC.DT_MOVIMENTO < TO_DATE(?, 'YYYY-MM-DD') + 1
    GROUP BY AC.NO_QUEIMA
), FRENTES AS (
    SELECT HE.NO_QUEIMA, MAX(HE.CD_FREN_TRAN) AS CD_FREN_TRAN
    FROM PIMSCS.QUEIMA_HE HE
    GROUP BY HE.NO_QUEIMA
)
SELECT
    DE.NO_QUEIMA,
    F.CD_FREN_TRAN,
    DE.CD_UPNIVEL1,
    DE.CD_UPNIVEL2,
    DE.CD_UPNIVEL3,
    SUM(NVL(DE.QT_AREA, 0)) AS QT_AREA,
    SUM(NVL(DE.QT_ESTIM, 0)) AS QT_ESTIM
FROM PIMSCS.QUEIMA_DE DE
INNER JOIN OCS_COM_MOVIMENTO O ON O.NO_QUEIMA = DE.NO_QUEIMA
LEFT JOIN FRENTES F ON F.NO_QUEIMA = DE.NO_QUEIMA
GROUP BY
    DE.NO_QUEIMA,
    F.CD_FREN_TRAN,
    DE.CD_UPNIVEL1,
    DE.CD_UPNIVEL2,
    DE.CD_UPNIVEL3
"""


# ATR REALIZADO por talhão (HISTPRODUC). O período começa em 01/01/2026,
# conforme a consulta recebida, e termina na data final selecionada no painel.
SQL_ATR_TALHAO = """
WITH HIST AS (
    SELECT
        A1.CD_SAFRA,
        A1.CD_TP_PROPR,
        A1.CD_UPNIVEL1,
        A1.CD_UPNIVEL2,
        A1.CD_UPNIVEL3,
        ROUND(SUM(A1.QT_CANA_ENT) / 1000, 10) AS CANA,
        ROUND(SUM(A1.KG_BRIX) / NULLIF(SUM(A1.QT_CANA_ENT), 0), 10) AS BRIX,
        ROUND(SUM(A1.KG_PEX) / NULLIF(SUM(A1.QT_CANA_ENT), 0), 10) AS POL,
        ROUND((SUM(A1.KG_PEX) / NULLIF(SUM(A1.KG_BRIX), 0)) * 100, 10) AS PUREZA,
        ROUND(SUM(A1.KG_FIBRA) / NULLIF(SUM(A1.QT_CANA_ENT), 0), 10) AS FIBRA
    FROM PIMSCS.HISTPRODUC A1
    LEFT JOIN PIMSCS.UPNIVEL3 U3
        ON A1.CD_SAFRA = U3.CD_SAFRA
       AND A1.CD_UPNIVEL1 = U3.CD_UPNIVEL1
       AND A1.CD_UPNIVEL2 = U3.CD_UPNIVEL2
       AND A1.CD_UPNIVEL3 = U3.CD_UPNIVEL3
    WHERE A1.QT_CANA_ANL != 0
      AND A1.DT_HISTORICO > TO_DATE(?, 'YYYY-MM-DD')
      AND A1.DT_HISTORICO < TO_DATE(?, 'YYYY-MM-DD') + 1
      AND A1.CD_UNID_IND = '1'
    GROUP BY
        A1.CD_SAFRA,
        A1.CD_TP_PROPR,
        A1.CD_UPNIVEL1,
        A1.CD_UPNIVEL2,
        A1.CD_UPNIVEL3
), CALC AS (
    SELECT
        CD_SAFRA,
        CD_TP_PROPR,
        CD_UPNIVEL1,
        CD_UPNIVEL2,
        CD_UPNIVEL3,
        ROUND(CANA, 3) AS TC_CANA,
        TRUNC(POL * (1 - 0.01 * FIBRA) * (1.0313 - (0.00575 * FIBRA)), 10) AS PC,
        ROUND(
            (3.641 - (0.0343 * PUREZA))
            * ((1 - (0.01 * FIBRA)) * (1.0313 - (0.00575 * FIBRA))),
            10
        ) AS AR_CANA2
    FROM HIST
)
SELECT
    CD_SAFRA,
    CD_TP_PROPR,
    CD_UPNIVEL1,
    CD_UPNIVEL2,
    CD_UPNIVEL3,
    TC_CANA,
    ROUND((9.6316 * PC) + (9.15 * AR_CANA2), 4) AS ATR
FROM CALC
WHERE TC_CANA IS NOT NULL
"""


COLUMNS = [
    "CD_SIST_COLH", "CD_FREN_TRAN", "DT_QUEIMA", "FG_SITUACAO",
    "DT_FECHAMENTO", "NO_QUEIMA", "CD_UPNIVEL1", "CD_UPNIVEL2",
    "CD_UPNIVEL3", "QT_ESTIM", "QT_AREA", "FG_PARC_TOT", "QT_TCH"
]


def json_value(value: Any):
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return value


def num(value: Any) -> float:
    if value is None:
        return 0.0
    if isinstance(value, Decimal):
        return float(value)
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def br(value: Any, digits: int = 2) -> str:
    try:
        s = f"{float(value):,.{digits}f}"
        return s.replace(",", "X").replace(".", ",").replace("X", ".")
    except (TypeError, ValueError):
        return "0"


def get_connection():
    if pyodbc is None:
        raise RuntimeError("pyodbc não está instalado. Execute INSTALAR_DEPENDENCIAS.bat.")
    conn_str = f"DSN={DSN};UID={DB_USER};PWD={DB_PASSWORD};"
    return pyodbc.connect(conn_str, timeout=25, autocommit=True)


def requested_dates():
    today = date.today()
    start_txt = request.args.get("inicio", SEASON_START.isoformat())
    end_txt = request.args.get("fim", today.isoformat())
    try:
        start = datetime.strptime(start_txt, "%Y-%m-%d").date()
        end = datetime.strptime(end_txt, "%Y-%m-%d").date()
    except ValueError as exc:
        raise ValueError("Data inválida. Use o formato AAAA-MM-DD.") from exc
    if end < start:
        raise ValueError("A data final não pode ser anterior à data inicial.")
    if (end - start).days + 1 > MAX_DAYS:
        raise ValueError(f"O período excede {MAX_DAYS} dias. Ajuste as datas.")
    return start, end


def integer_code(value: Any):
    """Retorna códigos operacionais sem casas decimais quando forem inteiros."""
    if value is None:
        return None
    try:
        numeric = Decimal(str(value).strip().replace(",", "."))
        if numeric == numeric.to_integral_value():
            return int(numeric)
    except Exception:
        pass
    return value


def fetch_rows(start: date, end: date, max_rows: int | None = MAX_ROWS):
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(SQL_BASE, (start.isoformat(), end.isoformat()))
        if max_rows is None:
            rows = cur.fetchall()
        else:
            rows = cur.fetchmany(max_rows + 1)
            if len(rows) > max_rows:
                raise RuntimeError(
                    f"A consulta retornou mais de {max_rows:,} linhas. "
                    "Reduza o período para carregar o painel."
                )
        names = [c[0] for c in cur.description]
    code_columns = {"NO_QUEIMA", "CD_FREN_TRAN", "CD_SIST_COLH", "CD_UPNIVEL1", "CD_UPNIVEL2", "CD_UPNIVEL3"}
    output = []
    for row in rows:
        item = {}
        for name, value in zip(names, row):
            item[name] = integer_code(value) if name in code_columns else json_value(value)
        output.append(item)
    return output


def fetch_os_conferencia(max_rows: int | None = MAX_ROWS):
    """Executa no mesmo DSN Oracle a SQL de conferência de Ordens de Serviço."""
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(SQL_OS_CONFERENCIA)
        if max_rows is None:
            rows = cur.fetchall()
        else:
            rows = cur.fetchmany(max_rows + 1)
            if len(rows) > max_rows:
                raise RuntimeError(
                    f"A consulta de OS retornou mais de {max_rows:,} linhas. "
                    "Revise os filtros de safra antes de carregar o painel."
                )
        names = [column[0] for column in cur.description]

    code_columns = {"ORDEM", "CUSTO", "OPERACAO", "FAZENDA", "TALHAO", "CD_FUNC_RESP", "STATUS"}
    output = []
    for row in rows:
        item = {}
        for name, value in zip(names, row):
            item[name] = integer_code(value) if name in code_columns else json_value(value)
        output.append(item)
    return output


def fetch_realized_rows(start: date, end: date, max_rows: int | None = MAX_ROWS):
    """Busca APT_CARGAS agregada por OC e associa área/estimativa pelo NO_QUEIMA."""
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(SQL_REALIZADO, (start.isoformat(), end.isoformat()))
        if max_rows is None:
            rows = cur.fetchall()
        else:
            rows = cur.fetchmany(max_rows + 1)
            if len(rows) > max_rows:
                raise RuntimeError(
                    f"A consulta de realizado retornou mais de {max_rows:,} OCs. "
                    "Reduza o período para carregar o painel."
                )
        names = [c[0] for c in cur.description]

    code_columns = {"NO_QUEIMA", "CD_FREN_TRAN"}
    date_columns = {"DT_MOVIMENTO", "DT_PRIMEIRO_MOVIMENTO", "DT_QUEIMA", "DT_FECHAMENTO"}
    numeric_columns = {"QT_REALIZADO", "QT_DISTANCIA_MEDIA", "QT_AREA", "QT_ESTIM"}
    output = []
    for row in rows:
        item = {}
        for name, value in zip(names, row):
            if name in code_columns:
                item[name] = integer_code(value)
            elif name in date_columns:
                item[name] = json_value(value)
            elif name in numeric_columns:
                item[name] = num(value)
            else:
                item[name] = json_value(value)
        item["STATUS"] = (
            "sem cadastro" if item.get("DT_QUEIMA") is None and item.get("CD_FREN_TRAN") is None
            else ("encerrada" if item.get("DT_FECHAMENTO") else "aberta")
        )
        area = num(item.get("QT_AREA"))
        item["TCH_ORCADO"] = round(num(item.get("QT_ESTIM")) / area, 4) if area > 0 else None
        item["TCH_REALIZADO"] = round(num(item.get("QT_REALIZADO")) / area, 4) if area > 0 else None
        output.append(item)
    return output


def fetch_realized_plot_details(start: date, end: date, max_rows: int | None = MAX_ROWS):
    """Busca fazenda/setor/talhão das OCs com cargas no período, mesmo se antigas."""
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(SQL_DETALHES_REALIZADOS, (start.isoformat(), end.isoformat()))
        if max_rows is None:
            rows = cur.fetchall()
        else:
            rows = cur.fetchmany(max_rows + 1)
            if len(rows) > max_rows:
                raise RuntimeError(
                    f"O detalhamento das OCs com movimentação retornou mais de {max_rows:,} talhões. "
                    "Reduza o período para carregar o painel."
                )
        names = [c[0] for c in cur.description]
    code_columns = {"NO_QUEIMA", "CD_FREN_TRAN", "CD_UPNIVEL1", "CD_UPNIVEL2", "CD_UPNIVEL3"}
    output = []
    for row in rows:
        item = {}
        for name, value in zip(names, row):
            if name in code_columns:
                item[name] = integer_code(value)
            elif name in {"QT_AREA", "QT_ESTIM"}:
                item[name] = num(value)
            else:
                item[name] = json_value(value)
        output.append(item)
    return output


def fetch_realized_plot_tons(start: date, end: date):
    """Busca tonelada realizada por OC/fazenda/setor/talhão quando APT_CARGAS permite o vínculo.

    Algumas instalações PIMS não guardam os três códigos de nível na APT_CARGAS.
    Nesse caso, não distribui artificialmente o total da OC entre talhões.
    """
    required = {"NO_QUEIMA", "CD_UPNIVEL1", "CD_UPNIVEL2", "CD_UPNIVEL3", "QT_LIQUIDO", "DT_MOVIMENTO"}
    try:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute("SELECT * FROM PIMSCS.APT_CARGAS WHERE 1 = 0")
            available = {str(col[0]).upper() for col in (cur.description or [])}
            if not required.issubset(available):
                return {}, False

            cur.execute("""
                SELECT
                    AC.NO_QUEIMA,
                    AC.CD_UPNIVEL1,
                    AC.CD_UPNIVEL2,
                    AC.CD_UPNIVEL3,
                    SUM(NVL(AC.QT_LIQUIDO, 0)) / 1000 AS QT_REALIZADO_TALHAO
                FROM PIMSCS.APT_CARGAS AC
                WHERE AC.DT_MOVIMENTO >= TO_DATE(?, 'YYYY-MM-DD')
                  AND AC.DT_MOVIMENTO < TO_DATE(?, 'YYYY-MM-DD') + 1
                GROUP BY
                    AC.NO_QUEIMA,
                    AC.CD_UPNIVEL1,
                    AC.CD_UPNIVEL2,
                    AC.CD_UPNIVEL3
            """, (start.isoformat(), end.isoformat()))
            rows = cur.fetchall()
            names = [c[0] for c in cur.description]

        result = {}
        for row in rows:
            item = {name: value for name, value in zip(names, row)}
            oc = order_key(integer_code(item.get("NO_QUEIMA")))
            plot = tuple(
                "" if integer_code(item.get(col)) is None else str(integer_code(item.get(col)))
                for col in ("CD_UPNIVEL1", "CD_UPNIVEL2", "CD_UPNIVEL3")
            )
            if oc and all(plot):
                result[(oc, *plot)] = num(item.get("QT_REALIZADO_TALHAO"))
        return result, True
    except Exception:
        # O detalhamento principal continua disponível mesmo se o vínculo por talhão
        # não existir ou não puder ser consultado nesta instalação do PIMS.
        return {}, False


def fetch_farm_names():
    """Consulta o cadastro mestre de fazendas no Oracle (UPNIVEL1)."""
    try:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute("""
                SELECT CD_UPNIVEL1, DE_UPNIVEL1
                FROM PIMSCS.UPNIVEL1
                WHERE CD_UPNIVEL1 IS NOT NULL
            """)
            rows = cur.fetchall()

        names = {}
        for code, description in rows:
            key_value = integer_code(code)
            label = str(description or "").strip()
            if key_value is None or not label:
                continue
            names[str(key_value)] = label
        return names
    except Exception as exc:
        # O painel continua funcionando mesmo se o usuário não tiver acesso
        # ao cadastro mestre; nesse caso, os nomes existentes no mapa servem
        # como alternativa para os códigos já cadastrados.
        app.logger.warning("Não foi possível consultar PIMSCS.UPNIVEL1: %s", exc)
        return {}


def fetch_open_order_tracking(start: date, end: date):
    """Retorna OCs abertas e progresso acumulado até a data final selecionada."""
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(SQL_ACOMPANHAMENTO_OCS, (start.isoformat(), end.isoformat(), end.isoformat()))
        rows = cur.fetchall()
        names = [c[0] for c in cur.description]

    code_columns = {"NO_QUEIMA", "CD_FREN_TRAN"}
    date_columns = {"DT_ABERTURA", "DT_ULTIMO_MOVIMENTO"}
    numeric_columns = {"QT_ESTIM", "QT_AREA", "QT_REALIZADO"}
    output = []
    for row in rows:
        item = {}
        for name, value in zip(names, row):
            if name in code_columns:
                item[name] = integer_code(value)
            elif name in date_columns:
                item[name] = json_value(value)
            elif name in numeric_columns:
                item[name] = num(value)
            else:
                item[name] = json_value(value)

        estimated = num(item.get("QT_ESTIM"))
        realized = num(item.get("QT_REALIZADO"))
        item["QT_FALTA"] = max(estimated - realized, 0.0)
        item["PCT_CONCLUIDO"] = round((realized / estimated) * 100, 1) if estimated > 0 else None
        last_movement = date_key(item.get("DT_ULTIMO_MOVIMENTO"))
        opened_day = date_key(item.get("DT_ABERTURA"))
        reference_day = last_movement or opened_day
        item["SEM_MOVIMENTACAO_REGISTRADA"] = not bool(last_movement)
        item["DIAS_SEM_MOVIMENTO"] = (end - date.fromisoformat(reference_day)).days if reference_day else None
        output.append(item)
    return output


def plot_code_key(row: dict[str, Any]) -> tuple[str, str, str]:
    """Chave estável de fazenda/setor/talhão, sem depender de formatação decimal."""
    return tuple("" if integer_code(row.get(col)) is None else str(integer_code(row.get(col))) for col in ("CD_UPNIVEL1", "CD_UPNIVEL2", "CD_UPNIVEL3"))


def fetch_atr_index(end: date):
    """Busca ATR/HISTPRODUC desde 01/01/2026 até o fim do período selecionado.

    Se houver mais de um registro por talhão (safra/tipo de propriedade), consolida
    o ATR pela tonelagem de cana, evitando média simples entre volumes diferentes.
    """
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(SQL_ATR_TALHAO, ("2026-01-01", end.isoformat()))
        rows = cur.fetchall()
        names = [c[0] for c in cur.description]

    accum: dict[tuple[str, str, str], dict[str, float]] = {}
    for row in rows:
        item = {name: value for name, value in zip(names, row)}
        key = plot_code_key(item)
        cane = num(item.get("TC_CANA"))
        atr_value = item.get("ATR")
        if not all(key) or cane <= 0 or atr_value is None:
            continue
        bucket = accum.setdefault(key, {"TC_CANA_HIST": 0.0, "ATR_X_CANA": 0.0})
        bucket["TC_CANA_HIST"] += cane
        bucket["ATR_X_CANA"] += num(atr_value) * cane

    result = {}
    for key, values in accum.items():
        cane_total = values["TC_CANA_HIST"]
        if cane_total > 0:
            result[key] = {
                "TC_CANA_HIST": cane_total,
                "ATR_REALIZADO": values["ATR_X_CANA"] / cane_total,
            }
    return result


def apply_atr_metrics(details: list[dict[str, Any]], realized_rows: list[dict[str, Any]], atr_index: dict, realized_plot_tons: dict | None = None):
    """Anexa ATR/TAH aos talhões e consolida os indicadores no nível da OC.

    TCH realizado do talhão = TC_CANA histórico / área da linha da OC.
    TAH realizado (t ATR/ha) = ATR x TCH realizado / 1.000.
    """
    for row in details:
        key = plot_code_key(row)
        metric = atr_index.get(key)
        farm, sector, plot = key
        row["ID_TALHAO"] = f"{farm}-{sector}-{plot}" if all(key) else None
        row["QT_REALIZADO_TALHAO"] = (realized_plot_tons or {}).get((order_key(row.get("NO_QUEIMA")), *key))
        row["TC_CANA_HIST"] = metric["TC_CANA_HIST"] if metric else None
        row["ATR_REALIZADO"] = metric["ATR_REALIZADO"] if metric else None
        area = num(row.get("QT_AREA"))
        if metric and area > 0:
            tch_hist = metric["TC_CANA_HIST"] / area
            row["TCH_HIST_REALIZADO"] = tch_hist
            row["TAH_REALIZADO"] = metric["ATR_REALIZADO"] * tch_hist / 1000
        else:
            row["TCH_HIST_REALIZADO"] = None
            row["TAH_REALIZADO"] = None

    # Uma única contribuição por talhão dentro de cada OC, mesmo que QUEIMA_DE
    # traga mais de uma linha de detalhe para a mesma combinação de códigos.
    oc_plots: dict[str, dict[tuple[str, str, str], dict[str, float | None]]] = defaultdict(dict)
    oc_area_total: dict[str, float] = defaultdict(float)
    for row in details:
        oc_key = order_key(row.get("NO_QUEIMA"))
        plot_key = plot_code_key(row)
        oc_area_total[oc_key] += num(row.get("QT_AREA"))
        bucket = oc_plots[oc_key].get(plot_key)
        if bucket is None:
            metric = atr_index.get(plot_key) or {}
            oc_plots[oc_key][plot_key] = {
                "AREA": num(row.get("QT_AREA")),
                "TC_CANA_HIST": metric.get("TC_CANA_HIST"),
                "ATR_REALIZADO": metric.get("ATR_REALIZADO"),
            }
        else:
            bucket["AREA"] = num(bucket.get("AREA")) + num(row.get("QT_AREA"))

    oc_metrics = {}
    for oc_key, plots in oc_plots.items():
        valid = [p for p in plots.values()
                 if num(p.get("AREA")) > 0
                 and num(p.get("TC_CANA_HIST")) > 0
                 and p.get("ATR_REALIZADO") is not None]
        total_cane = sum(num(p.get("TC_CANA_HIST")) for p in valid)
        matched_area = sum(num(p.get("AREA")) for p in valid)
        atr_x_cane = sum(num(p.get("ATR_REALIZADO")) * num(p.get("TC_CANA_HIST")) for p in valid)
        atr_average = atr_x_cane / total_cane if total_cane > 0 else None
        tah_total = (atr_x_cane / 1000) / matched_area if matched_area > 0 else None
        oc_metrics[oc_key] = {
            "ATR_REALIZADO": atr_average,
            "TAH_REALIZADO": tah_total,
            "TC_CANA_HIST": total_cane if total_cane > 0 else None,
            "AREA_COM_ATR": matched_area if matched_area > 0 else None,
            "AREA_TOTAL_OC": oc_area_total.get(oc_key, 0.0),
            "TALHOES_COM_ATR": len(valid),
            "TALHOES_TOTAL": len(plots),
        }

    for order in realized_rows:
        metrics = oc_metrics.get(order_key(order.get("NO_QUEIMA")))
        if metrics:
            order.update(metrics)
        else:
            order.update({
                "ATR_REALIZADO": None, "TAH_REALIZADO": None,
                "TC_CANA_HIST": None, "AREA_COM_ATR": None,
                "AREA_TOTAL_OC": num(order.get("QT_AREA")),
                "TALHOES_COM_ATR": 0, "TALHOES_TOTAL": 0,
            })


def date_key(value: Any):
    if not value:
        return None
    text = str(value).replace("T", " ").strip()
    try:
        return datetime.fromisoformat(text).date().isoformat()
    except ValueError:
        try:
            return datetime.strptime(text[:10], "%Y-%m-%d").date().isoformat()
        except ValueError:
            return None


def order_key(value: Any) -> str:
    return str(value) if value is not None else "(sem número)"


def front_category(value: Any) -> str:
    """Classifica as frentes conforme regra operacional informada pela Aroeira."""
    try:
        n = int(float(str(value).replace(",", ".")))
    except (TypeError, ValueError):
        return "Não classificada"
    if 1 <= n <= 6:
        return "Própria"
    if n >= 10:
        return "Terceiro"
    return "Não classificada"


def build_orders(rows: list[dict[str, Any]]):
    orders: dict[str, dict[str, Any]] = {}
    for row in rows:
        key = order_key(row.get("NO_QUEIMA"))
        oc = orders.setdefault(key, {
            "NO_QUEIMA": key,
            "DT_QUEIMA": row.get("DT_QUEIMA"),
            "FG_SITUACAO": row.get("FG_SITUACAO"),
            "DT_FECHAMENTO": row.get("DT_FECHAMENTO"),
            "DETALHES": 0,
            "QT_ESTIM": 0.0,
            "QT_AREA": 0.0,
            "TCH_SOMA": 0.0,
            "TCH_CONT": 0,
            "SISTEMAS": set(),
            "FRENTES": set(),
        })
        oc["DETALHES"] += 1
        oc["QT_ESTIM"] += num(row.get("QT_ESTIM"))
        oc["QT_AREA"] += num(row.get("QT_AREA"))
        if row.get("DT_FECHAMENTO") and not oc.get("DT_FECHAMENTO"):
            oc["DT_FECHAMENTO"] = row.get("DT_FECHAMENTO")
        if row.get("DT_QUEIMA") and not oc.get("DT_QUEIMA"):
            oc["DT_QUEIMA"] = row.get("DT_QUEIMA")
        if row.get("FG_SITUACAO") is not None and oc.get("FG_SITUACAO") is None:
            oc["FG_SITUACAO"] = row.get("FG_SITUACAO")
        if row.get("QT_TCH") is not None:
            oc["TCH_SOMA"] += num(row.get("QT_TCH"))
            oc["TCH_CONT"] += 1
        if row.get("CD_SIST_COLH") is not None:
            oc["SISTEMAS"].add(str(row["CD_SIST_COLH"]))
        if row.get("CD_FREN_TRAN") is not None:
            oc["FRENTES"].add(str(row["CD_FREN_TRAN"]))

    result = []
    for oc in orders.values():
        oc["STATUS"] = "encerrada" if oc.get("DT_FECHAMENTO") else "aberta"
        oc["QT_TCH_MEDIA"] = round(oc["TCH_SOMA"] / oc["TCH_CONT"], 2) if oc["TCH_CONT"] else None
        oc["SISTEMAS"] = ", ".join(sorted(oc["SISTEMAS"])) or "—"
        oc["FRENTES"] = ", ".join(sorted(oc["FRENTES"])) or "—"
        oc["QT_ESTIM"] = round(oc["QT_ESTIM"], 2)
        oc["QT_AREA"] = round(oc["QT_AREA"], 2)
        result.append(oc)
    result.sort(key=lambda x: str(x.get("DT_QUEIMA") or ""), reverse=True)
    return result


def summarize_view(rows: list[dict[str, Any]], orders: list[dict[str, Any]], start: date, end: date):
    monthly_orders: dict[str, set[str]] = defaultdict(set)
    systems = Counter()
    system_stats: dict[str, dict[str, Any]] = {}
    fronts = Counter()
    partial = Counter()
    front_stats: dict[str, dict[str, Any]] = {}
    farm_stats: dict[str, dict[str, Any]] = {}
    tch_values = []
    area_total = 0.0
    estim_total = 0.0
    order_status_by_key = {order_key(o.get("NO_QUEIMA")): o.get("STATUS") for o in orders}

    for row in rows:
        key = order_key(row.get("NO_QUEIMA"))
        dkey = date_key(row.get("DT_QUEIMA"))
        if dkey:
            monthly_orders[dkey[:7]].add(key)
        area = num(row.get("QT_AREA"))
        estim = num(row.get("QT_ESTIM"))
        area_total += area
        estim_total += estim
        if row.get("QT_TCH") is not None:
            tch_values.append(num(row.get("QT_TCH")))
        if row.get("CD_SIST_COLH") is not None:
            system_code = str(row["CD_SIST_COLH"])
            systems[system_code] += 1
            sys_stats = system_stats.setdefault(system_code, {
                "SISTEMA": system_code, "REGISTROS": 0, "ORDENS_SET": set(),
                "TCH_SOMA": 0.0, "TCH_CONT": 0,
                "QT_ESTIM_SOMA": 0.0, "QT_AREA_SOMA": 0.0,
            })
            sys_stats["REGISTROS"] += 1
            sys_stats["ORDENS_SET"].add(key)
            sys_stats["QT_ESTIM_SOMA"] += estim
            sys_stats["QT_AREA_SOMA"] += area
            if row.get("QT_TCH") is not None:
                sys_stats["TCH_SOMA"] += num(row.get("QT_TCH"))
                sys_stats["TCH_CONT"] += 1
        if row.get("FG_PARC_TOT") is not None:
            partial[str(row["FG_PARC_TOT"])] += 1
        if row.get("CD_FREN_TRAN") is not None:
            front = str(row["CD_FREN_TRAN"])
            fronts[front] += 1
            stats = front_stats.setdefault(front, {
                "FRENTE": front, "TIPO_FRENTE": front_category(front),
                "REGISTROS": 0, "ORDENS": set(), "QT_ESTIM": 0.0,
                "QT_AREA": 0.0, "TCH_SOMA": 0.0, "TCH_CONT": 0,
            })
            stats["REGISTROS"] += 1
            stats["ORDENS"].add(key)
            stats["QT_ESTIM"] += estim
            stats["QT_AREA"] += area
            if row.get("QT_TCH") is not None:
                stats["TCH_SOMA"] += num(row.get("QT_TCH"))
                stats["TCH_CONT"] += 1
        farm_value = row.get("CD_UPNIVEL1")
        if farm_value is not None:
            farm = str(farm_value)
            stats = farm_stats.setdefault(farm, {
                "FAZENDA": farm, "REGISTROS": 0, "ORDENS": set(),
                "ORDENS_ABERTAS": set(), "ORDENS_ENCERRADAS": set(),
                "QT_ESTIM": 0.0, "QT_AREA": 0.0, "TCH_SOMA": 0.0, "TCH_CONT": 0,
            })
            stats["REGISTROS"] += 1
            stats["ORDENS"].add(key)
            if order_status_by_key.get(key) == "encerrada":
                stats["ORDENS_ENCERRADAS"].add(key)
            else:
                stats["ORDENS_ABERTAS"].add(key)
            stats["QT_ESTIM"] += estim
            stats["QT_AREA"] += area
            if row.get("QT_TCH") is not None:
                stats["TCH_SOMA"] += num(row.get("QT_TCH"))
                stats["TCH_CONT"] += 1

    closed = sum(1 for order in orders if order["STATUS"] == "encerrada")
    opened = len(orders) - closed
    tch_avg = sum(tch_values) / len(tch_values) if tch_values else None
    kpis = {
        "ORDENS": len(orders),
        "REGISTROS_DETALHE": len(rows),
        "AREA_TOTAL": round(area_total, 2),
        "ESTIMATIVA_TOTAL": round(estim_total, 2),
        "QT_TCH_MEDIA": round(tch_avg, 2) if tch_avg is not None else None,
        "ORDENS_ENCERRADAS": closed,
        "ORDENS_ABERTAS": opened,
        "PERCENTUAL_ENCERRADO": round(closed / len(orders) * 100, 1) if orders else 0,
    }

    monthly = [{"MES": key, "ORDENS": len(value)} for key, value in sorted(monthly_orders.items())]
    status_distribution = [
        {"SITUACAO": "Em aberto", "ORDENS": opened},
        {"SITUACAO": "Encerrada", "ORDENS": closed},
    ]

    front_rows = []
    for stats in front_stats.values():
        front_rows.append({
            "FRENTE": stats["FRENTE"], "TIPO_FRENTE": stats["TIPO_FRENTE"], "REGISTROS": stats["REGISTROS"],
            "ORDENS": len(stats["ORDENS"]), "QT_ESTIM": round(stats["QT_ESTIM"], 2),
            "QT_AREA": round(stats["QT_AREA"], 2),
            "QT_TCH_MEDIA": round(stats["TCH_SOMA"] / stats["TCH_CONT"], 2) if stats["TCH_CONT"] else None,
        })
    category_order = {"Própria": 0, "Terceiro": 1, "Não classificada": 2}
    front_rows.sort(key=lambda x: (category_order.get(x["TIPO_FRENTE"], 9), -x["QT_ESTIM"]))

    farm_rows = []
    for stats in farm_stats.values():
        farm_rows.append({
            "FAZENDA": stats["FAZENDA"], "REGISTROS": stats["REGISTROS"],
            "ORDENS": len(stats["ORDENS"]),
            "ORDENS_ABERTAS": len(stats["ORDENS_ABERTAS"]),
            "ORDENS_ENCERRADAS": len(stats["ORDENS_ENCERRADAS"]),
            "QT_ESTIM": round(stats["QT_ESTIM"], 2),
            "QT_AREA": round(stats["QT_AREA"], 2),
            "QT_TCH_MEDIA": round(stats["TCH_SOMA"] / stats["TCH_CONT"], 2) if stats["TCH_CONT"] else None,
        })
    farm_rows.sort(key=lambda x: x["QT_AREA"], reverse=True)

    def count_rows(counter: Counter, keyname: str):
        return [{keyname: k, "REGISTROS": v} for k, v in counter.most_common(20)]

    # Consolidação de frentes próprias x terceiros conforme classificação informada.
    front_groups: dict[str, dict[str, Any]] = {}
    for fr in front_rows:
        group = fr["TIPO_FRENTE"]
        g = front_groups.setdefault(group, {"TIPO_FRENTE": group, "FRENTES": 0, "ORDENS": 0, "QT_ESTIM": 0.0, "QT_AREA": 0.0, "TCH_SOMA": 0.0, "TCH_PESOS": 0})
        g["FRENTES"] += 1
        g["ORDENS"] += fr["ORDENS"]
        g["QT_ESTIM"] += fr["QT_ESTIM"]
        g["QT_AREA"] += fr["QT_AREA"]
        if fr["QT_TCH_MEDIA"] is not None:
            # Usa a quantidade de registros como peso para agregar médias por frente.
            peso = max(1, fr["REGISTROS"])
            g["TCH_SOMA"] += fr["QT_TCH_MEDIA"] * peso
            g["TCH_PESOS"] += peso
    front_group_rows = []
    for g in front_groups.values():
        front_group_rows.append({
            "TIPO_FRENTE": g["TIPO_FRENTE"], "FRENTES": g["FRENTES"], "ORDENS": g["ORDENS"],
            "QT_ESTIM": round(g["QT_ESTIM"], 2), "QT_AREA": round(g["QT_AREA"], 2),
            "QT_TCH_MEDIA": round(g["TCH_SOMA"] / g["TCH_PESOS"], 2) if g["TCH_PESOS"] else None,
        })

    sistema_resumo = []
    for system_code, stats in system_stats.items():
        sistema_resumo.append({
            "SISTEMA": system_code,
            "ORDENS": len(stats["ORDENS_SET"]),
            "REGISTROS": stats["REGISTROS"],
            "QT_ESTIM": round(stats["QT_ESTIM_SOMA"], 2),
            "QT_AREA": round(stats["QT_AREA_SOMA"], 2),
            "TCH_MEDIO": round(stats["TCH_SOMA"] / stats["TCH_CONT"], 2) if stats["TCH_CONT"] else None,
        })
    sistema_resumo.sort(key=lambda x: (-x["ORDENS"], str(x["SISTEMA"])))

    # Insights calculados a partir dos próprios registros consultados.
    insights = []
    if orders:
        pct = kpis["PERCENTUAL_ENCERRADO"]
        insights.append({
            "tipo": "status",
            "titulo": "Andamento das Ordens de Corte",
            "texto": f"{opened:,} ordens estão em aberto e {closed:,} encerradas. O índice de encerramento do período é {br(pct, 1)}%.",
        })
        groups_by_name = {g["TIPO_FRENTE"]: g for g in front_group_rows}
        own = groups_by_name.get("Própria")
        third = groups_by_name.get("Terceiro")
        if own and third:
            diff = third["QT_ESTIM"] - own["QT_ESTIM"]
            if own["QT_ESTIM"]:
                pct_diff = (third["QT_ESTIM"] / own["QT_ESTIM"] - 1) * 100
                diff_text = f" ({br(abs(pct_diff), 1)}% {'acima' if pct_diff >= 0 else 'abaixo'} das próprias)"
            else:
                diff_text = ""
            insights.append({
                "tipo": "frente", "titulo": "Próprias x terceiros",
                "texto": f"Frentes próprias: {br(own['QT_ESTIM'], 0)} t estimadas em {own['ORDENS']:,} OCs. Terceiros: {br(third['QT_ESTIM'], 0)} t em {third['ORDENS']:,} OCs; diferença de {br(abs(diff), 0)} t{diff_text}.",
            })
        unclassified = groups_by_name.get("Não classificada")
        if unclassified and unclassified["FRENTES"]:
            insights.append({
                "tipo": "atencao", "titulo": "Frentes fora da regra de classificação",
                "texto": f"Há {unclassified['FRENTES']} frente(s) sem classificação operacional definida. Confira os códigos cadastrados.",
            })
        open_orders = [o for o in orders if o["STATUS"] == "aberta"]
        dated_open = [o for o in open_orders if date_key(o.get("DT_QUEIMA"))]
        if dated_open:
            oldest = min(dated_open, key=lambda o: date_key(o.get("DT_QUEIMA")))
            opened_date = date.fromisoformat(date_key(oldest["DT_QUEIMA"]))
            age_days = max(0, (end - opened_date).days)
            insights.append({
                "tipo": "atencao",
                "titulo": "Ordem em aberto mais antiga",
                "texto": f"A OC nº {oldest['NO_QUEIMA']} foi aberta em {opened_date:%d/%m/%Y} e permanece sem data de fechamento há {age_days} dias até o fim do período consultado.",
            })
        if monthly:
            peak = max(monthly, key=lambda x: x["ORDENS"])
            month_name = peak["MES"].split("-")
            insights.append({
                "tipo": "volume",
                "titulo": "Mês com maior volume de ordens",
                "texto": f"{month_name[1]}/{month_name[0]} concentrou {peak['ORDENS']:,} ordens de corte, o maior volume mensal do período.",
            })
        if front_rows:
            top_front = front_rows[0]
            insights.append({
                "tipo": "frente",
                "titulo": "Frente com maior estimativa",
                "texto": f"A frente {top_front['FRENTE']} reúne {br(top_front['QT_ESTIM'], 0)} toneladas estimadas em {top_front['ORDENS']:,} ordens, considerando os detalhes retornados.",
            })
            tch_fronts = [x for x in front_rows if x["QT_TCH_MEDIA"] is not None]
            if tch_fronts:
                top_tch = max(tch_fronts, key=lambda x: x["QT_TCH_MEDIA"])
                insights.append({
                    "tipo": "tch",
                    "titulo": "Maior TCH médio por frente",
                    "texto": f"A frente {top_tch['FRENTE']} apresenta TCH médio de {br(top_tch['QT_TCH_MEDIA'], 1)} nos detalhes consultados.",
                })
        if farm_rows:
            top_farm = farm_rows[0]
            insights.append({
                "tipo": "fazenda",
                "titulo": "Fazenda com maior área registrada",
                "texto": f"O código de fazenda {top_farm['FAZENDA']} soma {br(top_farm['QT_AREA'], 2)} ha e {top_farm['ORDENS']:,} ordens no período.",
            })
    else:
        insights.append({"tipo": "neutro", "titulo": "Sem dados no período", "texto": "Não há Ordens de Corte para gerar observações nesta seleção."})

    return {
        "kpis": kpis,
        "mensal": monthly,
        "situacao": status_distribution,
        # Quantidade de Ordens de Corte distintas por sistema de colheita.
        # REGISTROS fica disponível para auditoria, mas o dashboard exibe ORDENS.
        "sistema_colheita": [
            {"SISTEMA": code, "ORDENS": len(stats["ORDENS_SET"]), "REGISTROS": stats["REGISTROS"]}
            for code, stats in sorted(system_stats.items(), key=lambda item: str(item[0]))
        ],
        "sistema_resumo": sistema_resumo,
        "frente_transporte": count_rows(fronts, "FRENTE"),
        "parcial_total": count_rows(partial, "TIPO"),
        "frentes": front_rows[:100],
        "grupos_frentes": front_group_rows,
        "fazendas": farm_rows,
        "insights": insights,
        "total_linhas": len(rows),
    }


def summarize(rows: list[dict[str, Any]], realized_rows: list[dict[str, Any]], start: date, end: date):
    orders = build_orders(rows)
    status_by_no = {o["NO_QUEIMA"]: o["STATUS"] for o in orders}
    rows_open = [r for r in rows if status_by_no.get(order_key(r.get("NO_QUEIMA"))) == "aberta"]
    rows_closed = [r for r in rows if status_by_no.get(order_key(r.get("NO_QUEIMA"))) == "encerrada"]
    orders_open = [o for o in orders if o["STATUS"] == "aberta"]
    orders_closed = [o for o in orders if o["STATUS"] == "encerrada"]
    views = {
        "geral": summarize_view(rows, orders, start, end),
        "abertas": summarize_view(rows_open, orders_open, start, end),
        "encerradas": summarize_view(rows_closed, orders_closed, start, end),
    }

    # Pré-calcula os resumos por frente. Assim, a segmentação no painel é
    # instantânea e não precisa repetir consultas ao Oracle.
    rows_by_front: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        code = row.get("CD_FREN_TRAN")
        if code is not None and str(code).strip() != "":
            rows_by_front[str(integer_code(code))].append(row)

    realized_front_codes = {
        str(integer_code(r.get("CD_FREN_TRAN")))
        for r in realized_rows
        if r.get("CD_FREN_TRAN") is not None and str(r.get("CD_FREN_TRAN")).strip() != ""
    }
    views_por_frente: dict[str, dict[str, Any]] = {}
    for front_code in (set(rows_by_front) | realized_front_codes):
        front_rows = rows_by_front.get(front_code, [])
        front_orders = build_orders(front_rows)
        front_status = {o["NO_QUEIMA"]: o["STATUS"] for o in front_orders}
        front_open_rows = [r for r in front_rows if front_status.get(order_key(r.get("NO_QUEIMA"))) == "aberta"]
        front_closed_rows = [r for r in front_rows if front_status.get(order_key(r.get("NO_QUEIMA"))) == "encerrada"]
        front_open_orders = [o for o in front_orders if o["STATUS"] == "aberta"]
        front_closed_orders = [o for o in front_orders if o["STATUS"] == "encerrada"]
        views_por_frente[front_code] = {
            "geral": summarize_view(front_rows, front_orders, start, end),
            "abertas": summarize_view(front_open_rows, front_open_orders, start, end),
            "encerradas": summarize_view(front_closed_rows, front_closed_orders, start, end),
        }

    status_por_oc = {o["NO_QUEIMA"]: o["STATUS"] for o in orders}
    return {
        "periodo": {"inicio": start.isoformat(), "fim": end.isoformat(), "dias": (end - start).days + 1},
        "views": views,
        "views_por_frente": views_por_frente,
        "frentes_disponiveis": sorted(views_por_frente.keys(), key=lambda value: (not value.isdigit(), int(value) if value.isdigit() else value)),
        "ordens": orders[:15000],
        "status_por_oc": status_por_oc,
        "detalhes": rows,
        "realizados": sorted(realized_rows, key=lambda x: str(x.get("DT_MOVIMENTO") or ""), reverse=True),
        "total_linhas": len(rows),
        "max_rows": MAX_ROWS,
    }


def clean_error(exc: Exception) -> str:
    raw = str(exc)
    upper = raw.upper()
    if "ORA-01017" in upper:
        return "ORA-01017: o Oracle recusou o usuário/senha. A SQL não chegou a ser executada."
    if "ORA-01005" in upper:
        return "ORA-01005: a conexão recebeu senha vazia."
    if "IM002" in upper or "DATA SOURCE NAME NOT FOUND" in upper:
        return "O DSN ODBC controle_agr não foi encontrado neste Windows."
    if "ORA-00904" in upper:
        return f"ORA-00904: coluna inválida. Confira se os nomes das colunas existem: {raw[:900]}"
    if "ORA-00942" in upper:
        return "ORA-00942: tabela ou view não existe para este usuário."
    return raw[:1600]


@app.get("/api/health")
def health():
    # Endpoint público usado pelo INICIAR.bat para confirmar que o servidor subiu.
    return jsonify({"ok": True, "service": "ordens-de-corte", "port": PORT})


@app.get("/")
def index():
    return send_from_directory(BASE_DIR, "index.html")


@app.get("/api/session")
def session_status():
    user_id = session.get("user_id")
    if user_id not in USERS:
        return jsonify({"authenticated": False})
    return jsonify({"authenticated": True, "user": USERS[user_id]})


@app.post("/api/login")
def login():
    ip = request.remote_addr or "unknown"
    now = time.time()
    attempts = [stamp for stamp in LOGIN_ATTEMPTS.get(ip, []) if now - stamp < 600]
    LOGIN_ATTEMPTS[ip] = attempts
    if len(attempts) >= 10:
        return jsonify({"ok": False, "erro": "Muitas tentativas. Aguarde alguns minutos e tente novamente."}), 429

    data = request.get_json(silent=True) or {}
    user_id = normalize_username(str(data.get("usuario", "")))
    password = str(data.get("senha", ""))
    password_ok = verify_default_password(password)
    if user_id not in USERS or not password_ok:
        attempts.append(now)
        LOGIN_ATTEMPTS[ip] = attempts
        return jsonify({"ok": False, "erro": "Usuário ou senha inválidos."}), 401

    LOGIN_ATTEMPTS.pop(ip, None)
    session.clear()
    session.permanent = True
    session["user_id"] = user_id
    session["display_name"] = USERS[user_id]
    return jsonify({"ok": True, "user": USERS[user_id]})


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify({"ok": True})


@app.get("/fazendas.json")
@login_required
def farm_locations():
    return send_from_directory(BASE_DIR, "fazendas.json", mimetype="application/json")


@app.get("/api/test-connection")
@login_required
def test_connection():
    try:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute("SELECT COUNT(*) FROM PIMSCS.QUEIMA_HE HE INNER JOIN PIMSCS.QUEIMA_DE DE ON HE.NO_QUEIMA = DE.NO_QUEIMA WHERE ROWNUM <= 1")
            cur.fetchone()
            cur.execute("SELECT COUNT(*) FROM PIMSCS.APT_CARGAS WHERE ROWNUM <= 1")
            cur.fetchone()
            cur.execute("SELECT COUNT(*) FROM PIMSCS.HISTPRODUC WHERE ROWNUM <= 1")
            cur.fetchone()
            cur.execute("SELECT COUNT(*) FROM PIMSCS.UPNIVEL3 WHERE ROWNUM <= 1")
            cur.fetchone()
        return jsonify({"ok": True, "mensagem": "Conexão Oracle e acesso às tabelas de Ordem de Corte, APT_CARGAS, HISTPRODUC e UPNIVEL3 confirmados."})
    except Exception as exc:
        return jsonify({"ok": False, "erro": clean_error(exc)}), 400


@app.get("/api/dashboard")
@login_required
def dashboard():
    try:
        start, end = requested_dates()
        rows = fetch_rows(start, end)
        realized_rows = fetch_realized_rows(start, end)
        realized_plot_details = fetch_realized_plot_details(start, end)
        realized_plot_tons, realized_plot_tons_available = fetch_realized_plot_tons(start, end)
        # ATR/HISTPRODUC é acumulado desde 01/01/2026 até a data final selecionada.
        atr_index = fetch_atr_index(end)
        apply_atr_metrics(realized_plot_details, realized_rows, atr_index, realized_plot_tons)
        tracking_rows = fetch_open_order_tracking(start, end)
        farm_names = fetch_farm_names()
        response_data = summarize(rows, realized_rows, start, end)
        response_data["detalhes_realizados"] = realized_plot_details
        response_data["realizado_por_talhao_disponivel"] = realized_plot_tons_available
        response_data["nomes_fazendas"] = farm_names
        global LAST_DASHBOARD_DATA
        LAST_DASHBOARD_DATA = {"ok": True, **response_data, "acompanhamento_ocs": tracking_rows}
        return jsonify(LAST_DASHBOARD_DATA)
    except Exception as exc:
        return jsonify({"ok": False, "erro": clean_error(exc)}), 500


@app.post("/api/publish")
@login_required
def publish_snapshot():
    """Publica no painel web a última consulta feita no aplicativo local."""
    if not LAST_DASHBOARD_DATA:
        return jsonify({"ok": False, "erro": "Primeiro consulte as Ordens de Corte no painel local."}), 400

    config_path = BASE_DIR / "config_web.json"
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
    except Exception:
        return jsonify({"ok": False, "erro": "Publicação web não configurada. Este pacote GitHub não inclui chaves do AppDeploy."}), 400

    upload_url = str(config.get("upload_url", "")).strip()
    upload_token = str(config.get("upload_token", "")).strip()
    if not upload_url.startswith("https://") or not upload_token:
        return jsonify({"ok": False, "erro": "Configure upload_url e upload_token no config_web.json."}), 400

    try:
        payload_json = json.dumps(LAST_DASHBOARD_DATA, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        compressed = gzip.compress(payload_json, compresslevel=6)

        # Mantém a exportação Excel disponível no painel hospedado.
        wb = Workbook()
        ws = wb.active
        ws.title = "Ordens de Corte"
        headers = ["Sistema de colheita", "Frente de colheita", "Data de abertura", "Situação",
                   "Data de fechamento", "Nº da Ordem de Corte", "Fazenda", "Setor", "Talhão",
                   "Tonelada estimada (t)", "Área (ha)", "Parcial / total", "TCH"]
        fields = ["CD_SIST_COLH", "CD_FREN_TRAN", "DT_QUEIMA", "FG_SITUACAO", "DT_FECHAMENTO",
                  "NO_QUEIMA", "CD_UPNIVEL1", "CD_UPNIVEL2", "CD_UPNIVEL3", "QT_ESTIM",
                  "QT_AREA", "FG_PARC_TOT", "QT_TCH"]
        ws.append(headers)
        for row in LAST_DASHBOARD_DATA.get("detalhes", []):
            ws.append([row.get(field) for field in fields])
        output = io.BytesIO()
        wb.save(output)
        xlsx_bytes = output.getvalue()

        period = LAST_DASHBOARD_DATA.get("periodo", {})
        body = {
            "gzip_base64": base64.b64encode(compressed).decode("ascii"),
            "xlsx_base64": base64.b64encode(xlsx_bytes).decode("ascii"),
            "periodo": period,
            "publicado_em": datetime.now().astimezone().isoformat(timespec="seconds"),
            "tamanho_original": len(payload_json),
            "tamanho_comprimido": len(compressed),
        }
        # O navegador envia este pacote à página de publicação do próprio painel.
        # Assim, a chamada usa o cliente interno da hospedagem e não uma conexão
        # externa direta feita pelo processo Python local.
        return jsonify({
            "ok": True,
            "upload_token": upload_token,
            "payload": body,
        })
    except Exception as exc:
        return jsonify({"ok": False, "erro": f"Não foi possível preparar a publicação: {str(exc)[:700]}"}), 500


@app.post("/api/os-dashboard")
@login_required
def os_dashboard():
    """Consulta a SQL de OS diretamente no Oracle pelo mesmo DSN controle_agr."""
    global LAST_OS_DATA
    try:
        rows = fetch_os_conferencia()
        LAST_OS_DATA = {
            "ok": True,
            "origem": "PIMSCS · PA_OS_HE / PA_OS_DE / PA_OS_EXECUT",
            "linhas": rows,
            "total_linhas": len(rows),
            "consultado_em": datetime.now().astimezone().isoformat(timespec="seconds"),
        }
        return jsonify({
            "ok": True,
            "total_linhas": len(rows),
            "consultado_em": LAST_OS_DATA["consultado_em"],
            "mensagem": "Consulta de Ordens de Serviço concluída no Oracle.",
        })
    except Exception as exc:
        return jsonify({"ok": False, "erro": clean_error(exc)}), 500


@app.post("/api/publish-os")
@login_required
def publish_os_snapshot():
    """Prepara pacote compactado para a ponte segura do painel web de OS."""
    if not LAST_OS_DATA:
        return jsonify({"ok": False, "erro": "Primeiro execute a consulta de Ordens de Serviço no painel local."}), 400

    config_path = BASE_DIR / "config_web_os.json"
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
    except Exception:
        return jsonify({"ok": False, "erro": "Publicação web de OS não configurada. Este pacote GitHub não inclui chaves do AppDeploy."}), 400

    upload_url = str(config.get("upload_url", "")).strip()
    upload_token = str(config.get("upload_token", "")).strip()
    if not upload_url.startswith("https://") or not upload_token:
        return jsonify({"ok": False, "erro": "Configure upload_url e upload_token no config_web_os.json."}), 400

    try:
        payload_json = json.dumps(LAST_OS_DATA, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        compressed = gzip.compress(payload_json, compresslevel=6)
        if len(compressed) > 13_000_000:
            return jsonify({"ok": False, "erro": "A base compactada de OS excede o limite de publicação. Revise o escopo da consulta."}), 413
        payload = {
            "gzip_base64": base64.b64encode(compressed).decode("ascii"),
            "total_linhas": LAST_OS_DATA["total_linhas"],
            "publicado_em": datetime.now().astimezone().isoformat(timespec="seconds"),
            "tamanho_original": len(payload_json),
            "tamanho_comprimido": len(compressed),
        }
        return jsonify({
            "ok": True,
            "upload_url": upload_url,
            "upload_token": upload_token,
            "payload": payload,
        })
    except Exception as exc:
        return jsonify({"ok": False, "erro": f"Não foi possível preparar a publicação de OS: {str(exc)[:700]}"}), 500


@app.get("/api/export/ordem-corte.csv")
@login_required
def export_csv():
    try:
        start, end = requested_dates()
        status = request.args.get("status", "geral")
        if status not in {"geral", "abertas", "encerradas"}:
            status = "geral"
        rows = fetch_rows(start, end)
        orders = build_orders(rows)
        status_by_no = {o["NO_QUEIMA"]: o["STATUS"] for o in orders}
        if status != "geral":
            desired = "aberta" if status == "abertas" else "encerrada"
            rows = [r for r in rows if status_by_no.get(order_key(r.get("NO_QUEIMA"))) == desired]
        front_filter = request.args.get("frente", "").strip()
        if front_filter:
            rows = [r for r in rows if str(integer_code(r.get("CD_FREN_TRAN"))) == front_filter]
        output = io.StringIO()
        writer = csv.writer(output, delimiter=";")
        writer.writerow(["CD_SIST_COLH", "CD_FREN_TRAN", "DT_QUEIMA", "FG_SITUACAO", "DT_FECHAMENTO", "NO_QUEIMA (Nº OC)", "CD_UPNIVEL1", "CD_UPNIVEL2", "CD_UPNIVEL3", "QT_ESTIM", "QT_AREA", "FG_PARC_TOT", "QT_TCH"])
        for row in rows:
            values = [row.get(c) for c in COLUMNS]
            # Exporta as datas sem horário, conforme solicitado.
            values[2] = date_key(values[2])
            values[4] = date_key(values[4])
            writer.writerow(values)
        return Response("\ufeff" + output.getvalue(), mimetype="text/csv; charset=utf-8",
                        headers={"Content-Disposition": f"attachment; filename=ordens_corte_{status}_{start}_{end}.csv"})
    except Exception as exc:
        return jsonify({"ok": False, "erro": clean_error(exc)}), 500


@app.get("/api/export/ordem-corte.xlsx")
@login_required
def export_xlsx():
    """Exporta a visão selecionada para uma planilha Excel verdadeira (.xlsx)."""
    try:
        start, end = requested_dates()
        status = request.args.get("status", "geral")
        if status not in {"geral", "abertas", "encerradas"}:
            status = "geral"

        rows = fetch_rows(start, end)
        orders = build_orders(rows)
        status_by_no = {o["NO_QUEIMA"]: o["STATUS"] for o in orders}
        if status != "geral":
            desired = "aberta" if status == "abertas" else "encerrada"
            rows = [r for r in rows if status_by_no.get(order_key(r.get("NO_QUEIMA"))) == desired]
        front_filter = request.args.get("frente", "").strip()
        if front_filter:
            rows = [r for r in rows if str(integer_code(r.get("CD_FREN_TRAN"))) == front_filter]

        headers = [
            "Sistema de colheita", "Frente de colheita", "Data de abertura",
            "Situação", "Data de fechamento", "Nº da Ordem de Corte",
            "Fazenda", "Setor", "Talhão", "Tonelada estimada (t)",
            "Área (ha)", "Parcial / total", "TCH",
        ]
        field_order = [
            "CD_SIST_COLH", "CD_FREN_TRAN", "DT_QUEIMA", "FG_SITUACAO",
            "DT_FECHAMENTO", "NO_QUEIMA", "CD_UPNIVEL1", "CD_UPNIVEL2",
            "CD_UPNIVEL3", "QT_ESTIM", "QT_AREA", "FG_PARC_TOT", "QT_TCH",
        ]
        wb = Workbook()
        ws = wb.active
        ws.title = "Ordens de Corte"
        ws.append([f"Ordens de Corte · {status.title()} · {start:%d/%m/%Y} a {end:%d/%m/%Y}"])
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(headers))
        ws["A1"].font = Font(bold=True, size=14, color="FFFFFF")
        ws["A1"].fill = PatternFill("solid", fgColor="246B3A")
        ws["A1"].alignment = Alignment(vertical="center")
        ws.row_dimensions[1].height = 26
        ws.append(headers)
        for cell in ws[2]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="34864A")
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.row_dimensions[2].height = 32

        for row in rows:
            values = []
            for field in field_order:
                value = row.get(field)
                if field in {"DT_QUEIMA", "DT_FECHAMENTO"}:
                    key = date_key(value)
                    value = date.fromisoformat(key) if key else None
                elif field in {"NO_QUEIMA", "CD_FREN_TRAN", "CD_SIST_COLH", "CD_UPNIVEL1", "CD_UPNIVEL2", "CD_UPNIVEL3"}:
                    value = integer_code(value)
                elif field in {"QT_ESTIM", "QT_AREA", "QT_TCH"} and value is not None:
                    value = num(value)
                values.append(value)
            ws.append(values)

        ws.freeze_panes = "A3"
        ws.auto_filter.ref = f"A2:{get_column_letter(len(headers))}{ws.max_row}"
        widths = [19, 18, 16, 15, 17, 20, 12, 10, 10, 22, 14, 16, 12]
        for idx, width in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(idx)].width = width
        for row_idx in range(3, ws.max_row + 1):
            for col_idx in (3, 5):
                ws.cell(row_idx, col_idx).number_format = "dd/mm/yyyy"
            for col_idx in (10, 11, 13):
                ws.cell(row_idx, col_idx).number_format = '#,##0.00'
            for col_idx in (1, 2, 6, 7, 8, 9):
                ws.cell(row_idx, col_idx).number_format = '0'

        output = io.BytesIO()
        wb.save(output)
        output.seek(0)
        filename = f"ordens_corte_{status}_{start}_{end}.xlsx"
        return Response(
            output.getvalue(),
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'}
        )
    except Exception as exc:
        return jsonify({"ok": False, "erro": clean_error(exc)}), 500


if __name__ == "__main__":
    print("=" * 65, flush=True)
    print("ORDENS DE CORTE | BIOENERGÉTICA AROEIRA", flush=True)
    print(f"Servidor local: http://127.0.0.1:{PORT}", flush=True)
    print("Fontes: Ordens de Corte (estimado) + movimentações (realizado por número da OC)", flush=True)
    print(f"Período padrão: {SEASON_START:%d/%m/%Y} até hoje", flush=True)
    print("Modo: consulta somente leitura", flush=True)
    print("=" * 65, flush=True)
    app.run(host="127.0.0.1", port=PORT, debug=False, use_reloader=False, threaded=True)
