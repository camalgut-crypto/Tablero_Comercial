"""Proceso de carga del Tablero Comercial 4DX: SQL -> cálculos -> Supabase.

Uso:  python worker/actualizar.py [AAAA-MM-DD]
  fecha: día de la carga (por omisión hoy; el día 1 se recarga el mes anterior).
  Cada carga sube también el mes anterior completo, para la comparación "vs mes anterior" al mismo corte.
  --si-hace-falta: no corre si hoy ya hay una carga (la usa la computadora de respaldo, a las 8:00).
"""
import logging
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tc import calculos, fuentes, registro  # noqa: E402
from tc.conexion import RAIZ, leer_config  # noqa: E402
from tc.nube import Supabase  # noqa: E402

(RAIZ / "worker" / "logs").mkdir(exist_ok=True)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                    handlers=[logging.FileHandler(RAIZ / "worker" / "logs" / "actualizar.log", encoding="utf-8"),
                              logging.StreamHandler()])
log = logging.getLogger("tablero")


def subir(sb, cfg, fecha: date, correcciones: dict, feriados: dict, que: str):
    log.info("Consultando SQL (%s, carga del %s)...", que, fecha)
    datos = fuentes.leer(cfg["servidor"], fecha)
    p = calculos.preparar(datos, fecha, asignaciones={}, correcciones=correcciones, feriados=feriados)
    paq = calculos.paquete(p)
    id_carga = sb.rpc("tc_cargar", {"p_mes": paq["mes"], "p": paq})
    log.info("Carga %s subida (%s): mes %s, datos hasta %s, %d filas diarias, %d de asesores.",
             id_carga, que, paq["mes"], paq["datos_hasta"], len(paq["diario"]), len(paq["asesores_dia"]))
    return p


def main(fecha: date, si_hace_falta: bool = False, registrar: bool = True) -> str:
    """registrar=False cuando lo llama escuchar.py (la solicitud del botón ya está registrada)."""
    cfg = leer_config()
    sb = Supabase(cfg["supabase"])
    if si_hace_falta and sb.leer("tc_cargas", f"&fecha_carga=eq.{fecha.isoformat()}&limit=1", cols="id"):
        log.info("Hoy ya hay una carga (la subió otra computadora): no hace falta.")
        return "La carga diaria de hoy ya estaba hecha"
    id_act = registro.abrir(sb, "Carga diaria") if registrar else None
    try:
        correcciones = {r["llave"]: r["nit_promotor"] for r in sb.leer("tc_correcciones")}
        feriados = {date.fromisoformat(r["fecha"]): float(r["valor"]) for r in sb.leer("tc_feriados")}
        # 1) Mes anterior completo (para comparar al mismo corte). Con fecha = día 1 del mes en curso,
        #    el período es el mes anterior entero. Se sube primero para que la última carga sea la del mes en curso.
        inicio, _, _ = calculos.periodo(fecha)
        try:
            pa = subir(sb, cfg, inicio, correcciones, feriados, "mes anterior")
            for a in pa["avisos"]:
                if "Genesis" in a:
                    log.info("Aviso (mes anterior): %s", a)
        except Exception:
            log.exception("No se pudo subir el mes anterior; se sigue con el mes en curso")
        # 2) Mes en curso
        p = subir(sb, cfg, fecha, correcciones, feriados, "mes en curso")
        for a in p["avisos"]:
            log.info("Aviso: %s", a)
    except Exception as e:
        registro.cerrar(Supabase(cfg["supabase"]), id_act, "error", f"Carga diaria: {e}")
        raise
    registro.cerrar(Supabase(cfg["supabase"]), id_act, "ok", "Carga diaria del CIT")
    return "Carga diaria del CIT"

if __name__ == "__main__":
    try:
        args = [a for a in sys.argv[1:] if not a.startswith("--")]
        main(date.fromisoformat(args[0]) if args else date.today(), "--si-hace-falta" in sys.argv)
    except Exception:
        log.exception("La carga falló")
        sys.exit(1)
