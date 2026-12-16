"""Seguimiento del día (intradía): bitácora + motor de hoy -> Supabase (tabla tc_seguimiento).

Uso:  python worker/seguimiento.py [AAAA-MM-DD]
Lo corre la tarea "Tablero Comercial - Seguimiento del dia" cada 30 minutos de 7:00 a 19:00, lunes a sábado.
  --si-hace-falta: no corre si otra computadora ya subió un corte hace menos de 25 minutos
                   (lo usa la computadora de respaldo, que corre a los :15 y :45).
"""
import logging
import sys
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tc import registro, seguimiento  # noqa: E402
from tc.conexion import RAIZ, conectar, leer_config  # noqa: E402
from tc.nube import Supabase  # noqa: E402

SQL = RAIZ / "worker" / "sql"
(RAIZ / "worker" / "logs").mkdir(exist_ok=True)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                    handlers=[logging.FileHandler(RAIZ / "worker" / "logs" / "seguimiento.log", encoding="utf-8"),
                              logging.StreamHandler()])
log = logging.getLogger("seguimiento")


def _df(cn, sql: str) -> pd.DataFrame:
    cur = cn.cursor()
    cur.execute(sql)
    while cur.description is None and cur.nextset():
        pass
    df = pd.DataFrame.from_records([tuple(f) for f in cur.fetchall()], columns=[c[0] for c in cur.description])
    for c in df.columns:
        if df[c].map(lambda v: isinstance(v, Decimal)).any():
            df[c] = pd.to_numeric(df[c].map(lambda v: float(v) if v is not None else None))
    return df


def leer(cfg: dict, hoy: date) -> dict[str, pd.DataFrame]:
    texto = lambda n: (SQL / f"{n}.sql").read_text(encoding="utf-8").replace("{FECHA}", f"'{hoy:%Y-%m-%d}'")
    with conectar(cfg) as cn:
        bit = _df(cn, texto("seg_bitacora"))
        ids = sorted({int(x) for x in pd.to_numeric(bit.loc[bit.Estado.astype(str).str.upper().str.startswith("RECHAZADO"),
                                                                "Num_Solicitud"], errors="coerce").dropna()})
        motor = _df(cn, texto("seg_motor").replace("{IDS}", ",".join(map(str, ids)))) if ids else pd.DataFrame()
        try:  # aprobados sin formalizar de días anteriores: si falla, el seguimiento del día sigue igual
            pend = _df(cn, texto("seg_pendientes"))
        except Exception:
            log.exception("No se pudieron leer los aprobados sin formalizar")
            pend = None
        return {"bitacora": bit, "motor": motor, "promotores": _df(cn, texto("promotores")), "hist": _df(cn, texto("seg_historico")),
                "pend": pend}


MINUTOS_RESPALDO = 25


def hay_corte_reciente(sb: Supabase, hoy: date) -> bool:
    r = sb.leer("tc_seguimiento", f"&fecha=eq.{hoy.isoformat()}", cols="actualizado")
    if not r:
        return False
    t = datetime.fromisoformat(r[0]["actualizado"])
    return datetime.now(t.tzinfo) - t < timedelta(minutes=MINUTOS_RESPALDO)


def main(hoy: date, si_hace_falta: bool = False, registrar: bool = True) -> str:
    """registrar=False cuando lo llama escuchar.py (la solicitud del botón ya está registrada)."""
    cfg = leer_config()
    sb = Supabase(cfg["supabase"])
    if si_hace_falta and hay_corte_reciente(sb, hoy):
        log.info("Otra computadora subió un corte hace menos de %d minutos: no hace falta.", MINUTOS_RESPALDO)
        return "No hacía falta: hay un corte reciente"
    id_act = registro.abrir(sb, "Seguimiento del día") if registrar else None
    try:
        d = leer(cfg["servidor"], hoy)
        paq = seguimiento.preparar(d["bitacora"], d["motor"], d["promotores"], d["hist"], hoy, datetime.now().astimezone(), d["pend"])
        Supabase(cfg["supabase"]).rpc("tc_seguimiento_cargar", {"p_fecha": paq["fecha"], "p": paq})
    except Exception as e:
        registro.cerrar(Supabase(cfg["supabase"]), id_act, "error", f"Seguimiento: {e}")
        raise
    g = pd.Series([f["g"] for f in paq["filas"]]).value_counts().to_dict()
    msg = f"Seguimiento del día: {len(paq['filas'])} solicitudes, última formalización {paq['meta']['ult_form'] or '—'}"
    registro.cerrar(sb, id_act, "ok", msg)
    log.info("Seguimiento %s subido: %d solicitudes %s, última formalización %s, %% histórico %s.",
             paq["fecha"], len(paq["filas"]), g, paq["meta"]["ult_form"], paq["meta"]["hist"].get("pct"))
    return msg


if __name__ == "__main__":
    try:
        args = [a for a in sys.argv[1:] if not a.startswith("--")]
        main(date.fromisoformat(args[0]) if args else date.today(), "--si-hace-falta" in sys.argv)
    except Exception:
        log.exception("El seguimiento falló")
        sys.exit(1)
