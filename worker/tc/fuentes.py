"""Corre las consultas SQL del período y devuelve DataFrames."""
import re
from datetime import date
from decimal import Decimal
from pathlib import Path

import pandas as pd

from .conexion import RAIZ, conectar

SQL = RAIZ / "worker" / "sql"
CONSULTAS = ["metas_canal", "meta_pais", "promotores", "colocacion", "bitacora"]


def _texto(nombre: str, fecha_hoy: date | None) -> str:
    periodo = (SQL / "_periodo.sql").read_text(encoding="utf-8")
    periodo = periodo.replace("{FECHA_HOY}", f"'{fecha_hoy:%Y-%m-%d}'" if fecha_hoy else "CAST(GETDATE() AS DATE)")
    return periodo + "\n" + (SQL / f"{nombre}.sql").read_text(encoding="utf-8")


def leer(cfg: dict, fecha_hoy: date | None = None, cache: Path | None = None) -> dict[str, pd.DataFrame]:
    """fecha_hoy=None usa la fecha del servidor. cache: carpeta para guardar/reutilizar (solo pruebas)."""
    if cache and all((cache / f"{n}.pkl").exists() for n in CONSULTAS):
        datos = {n: pd.read_pickle(cache / f"{n}.pkl") for n in CONSULTAS}  # sin tipos_fuera: no hace falta
        for extra in ("motor", "disponible"):
            if (cache / f"{extra}.pkl").exists():
                datos[extra] = pd.read_pickle(cache / f"{extra}.pkl")
        return datos
    datos = {}
    with conectar(cfg) as cn:
        for n in CONSULTAS:
            cur = cn.cursor()
            cur.execute(_texto(n, fecha_hoy))
            while cur.description is None and cur.nextset():
                pass
            cols = [c[0] for c in cur.description]
            df = pd.DataFrame.from_records([tuple(f) for f in cur.fetchall()], columns=cols)
            for c in df.columns:  # pyodbc entrega DECIMAL como decimal.Decimal
                if df[c].map(lambda v: isinstance(v, Decimal)).any():
                    df[c] = pd.to_numeric(df[c].map(lambda v: float(v) if v is not None else None))
            datos[n] = df
        datos["tipos_fuera"] = _tipos_fuera(cn, datos["colocacion"], datos["bitacora"])
        try:  # reglas del motor de los rechazados del mes (pestaña Hallazgos); si falla, la carga sigue sin ellas
            datos["motor"] = _motor(cn, datos["bitacora"])
        except Exception as e:  # noqa: BLE001
            datos["motor_error"] = str(e)
        try:  # monto disponible del motor de los formalizados (uso del disponible); si falla, la carga sigue sin él
            datos["disponible"] = _disponible(cn, datos["bitacora"])
        except Exception as e:  # noqa: BLE001
            datos["disponible_error"] = str(e)
    if cache:
        cache.mkdir(parents=True, exist_ok=True)
        for n, df in datos.items():
            df.to_pickle(cache / f"{n}.pkl")
    return datos


def _motor(cn, bitacora: pd.DataFrame) -> pd.DataFrame:
    """Reglas que rechazaron en el motor, para las solicitudes del período en estado RECHAZADO POR MOTOR."""
    est = bitacora.Estado.astype("string").str.upper().str.strip()
    ids = sorted({int(x) for x in pd.to_numeric(bitacora.loc[est == "RECHAZADO POR MOTOR", "Num_Solicitud"], errors="coerce").dropna()})
    if not ids:
        return pd.DataFrame(columns=["Solicitud", "Fecha", "idRegla", "nombre", "valorAnalizar", "valorReferencia", "leyendaAnalisis"])
    sql = (SQL / "seg_motor.sql").read_text(encoding="utf-8").replace("{IDS}", ",".join(map(str, ids)))
    cur = cn.cursor()
    cur.execute(sql)
    while cur.description is None and cur.nextset():
        pass
    return pd.DataFrame.from_records([tuple(f) for f in cur.fetchall()], columns=[c[0] for c in cur.description])


def _disponible(cn, bitacora: pd.DataFrame) -> pd.DataFrame:
    """Monto disponible según el motor (regla 406) de las solicitudes con fecha de formalización."""
    f = pd.to_datetime(bitacora.Fecha_Formalizado, errors="coerce")
    ids = sorted({int(x) for x in pd.to_numeric(bitacora.loc[f.dt.year >= 2000, "Num_Solicitud"], errors="coerce").dropna()})
    if not ids:
        return pd.DataFrame(columns=["Solicitud", "disponible"])
    sql = (SQL / "motor_disponible.sql").read_text(encoding="utf-8").replace("{IDS}", ",".join(map(str, ids)))
    cur = cn.cursor()
    cur.execute(sql)
    while cur.description is None and cur.nextset():
        pass
    return pd.DataFrame.from_records([tuple(f) for f in cur.fetchall()], columns=[c[0] for c in cur.description])


def _llave(tipo_doc, numero) -> str:
    return f"{str(tipo_doc).strip()}_{int(float(numero))}"


def _tipos_fuera(cn, coloc: pd.DataFrame, bitacora: pd.DataFrame) -> pd.DataFrame:
    """Tipo de crédito de los créditos del CIT que no vienen en la bitácora del período (p. ej. solicitud creada
    meses antes y aún sin fecha de formalización en Genesis): se buscan en la vista sin filtro de fecha."""
    en_bi = {_llave(c, n) for c, n in zip(bitacora.Comprobante, bitacora.Consecutivo)
             if pd.notna(c) and pd.notna(n)}
    faltan = sorted({(str(t).strip(), int(float(n))) for t, n in zip(coloc.tipo_doc, coloc.numero_doc)
                     if str(t).strip() != "ZZZ" and _llave(t, n) not in en_bi})
    faltan = [(t, n) for t, n in faltan if re.fullmatch(r"[A-Z0-9]{1,10}", t)]  # solo códigos de documento
    if not faltan:
        return pd.DataFrame(columns=["llave", "Tipo_Credito"])
    donde = " OR ".join(f"(Comprobante = '{t}' AND Consecutivo = {n})" for t, n in faltan)
    sql = f"""SET NOCOUNT ON;
SELECT Comprobante, Consecutivo, Tipo_Credito, Fecha_creacion
FROM [SRV-TORTUGUERO\\DATAWAREHOUSE].[GENESIS_REGIONAL].[dwh].[V_BIT_REGIONAL_COLOCACION_new]
WHERE idpais = 2 AND ({donde});"""
    cur = cn.cursor()
    cur.execute(sql)
    while cur.description is None and cur.nextset():
        pass
    df = pd.DataFrame.from_records([tuple(f) for f in cur.fetchall()], columns=[c[0] for c in cur.description])
    if df.empty:
        return pd.DataFrame(columns=["llave", "Tipo_Credito"])
    df["llave"] = [_llave(c, n) for c, n in zip(df.Comprobante, df.Consecutivo)]
    df = df.sort_values("Fecha_creacion").drop_duplicates("llave", keep="last")  # la solicitud más reciente
    return df[["llave", "Tipo_Credito"]]
