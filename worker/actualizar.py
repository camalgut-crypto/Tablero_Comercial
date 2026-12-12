"""Proceso de carga del Tablero Comercial 4DX: SQL -> cálculos -> Supabase.

Uso:  python worker/actualizar.py [AAAA-MM-DD]
  fecha: día de la carga (por omisión hoy; el día 1 se recarga el mes anterior).
"""
import logging
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tc import calculos, fuentes  # noqa: E402
from tc.conexion import RAIZ, leer_config  # noqa: E402
from tc.nube import Supabase  # noqa: E402

(RAIZ / "worker" / "logs").mkdir(exist_ok=True)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                    handlers=[logging.FileHandler(RAIZ / "worker" / "logs" / "actualizar.log", encoding="utf-8"),
                              logging.StreamHandler()])
log = logging.getLogger("tablero")


def main(fecha: date):
    cfg = leer_config()
    sb = Supabase(cfg["supabase"])
    correcciones = {r["llave"]: r["nit_promotor"] for r in sb.leer("tc_correcciones")}
    feriados = {date.fromisoformat(r["fecha"]): float(r["valor"]) for r in sb.leer("tc_feriados")}
    log.info("Consultando SQL (carga del %s)...", fecha)
    datos = fuentes.leer(cfg["servidor"], fecha)
    p = calculos.preparar(datos, fecha, asignaciones={}, correcciones=correcciones, feriados=feriados)
    paq = calculos.paquete(p)
    id_carga = sb.rpc("tc_cargar", {"p_mes": paq["mes"], "p": paq})
    log.info("Carga %s subida: mes %s, datos hasta %s, %d filas diarias, %d de asesores.",
             id_carga, paq["mes"], paq["datos_hasta"], len(paq["diario"]), len(paq["asesores_dia"]))
    for a in p["avisos"]:
        log.info("Aviso: %s", a)


if __name__ == "__main__":
    try:
        main(date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else date.today())
    except Exception:
        log.exception("La carga falló")
        sys.exit(1)
