"""Corre las consultas SQL del período y devuelve DataFrames."""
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
        return {n: pd.read_pickle(cache / f"{n}.pkl") for n in CONSULTAS}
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
    if cache:
        cache.mkdir(parents=True, exist_ok=True)
        for n, df in datos.items():
            df.to_pickle(cache / f"{n}.pkl")
    return datos
