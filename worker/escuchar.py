"""Escucha el botón "Actualizar" del tablero (como en Cosechas vs Cobro).

Cada 20 segundos busca una solicitud pendiente en tc_actualizaciones; si hay, la toma (solo una computadora la toma),
sube el seguimiento del día en vivo y, si hoy todavía no hubo carga diaria, también la hace.
Lo arranca la tarea "Tablero Comercial - Escucha del boton Actualizar" al iniciar sesión.
Uso:  python worker/escuchar.py
"""
import logging
import sys
import time
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import actualizar  # noqa: E402  (configura el log en worker/logs/actualizar.log)
import seguimiento  # noqa: E402
from tc import registro  # noqa: E402
from tc.conexion import RAIZ, leer_config  # noqa: E402
from tc.nube import Supabase  # noqa: E402

log = logging.getLogger("escucha")
log.addHandler(logging.FileHandler(RAIZ / "worker" / "logs" / "escuchar.log", encoding="utf-8"))
ESPERA = 20


def atender(cfg: dict, id_act: int):
    log.info("Solicitud %s tomada en %s", id_act, registro.MAQUINA)
    partes = []
    try:
        partes.append(seguimiento.main(date.today(), registrar=False))
        partes.append(actualizar.main(date.today(), si_hace_falta=True, registrar=False))
        registro.cerrar(Supabase(cfg["supabase"]), id_act, "ok", " · ".join(partes))
        log.info("Solicitud %s lista: %s", id_act, " · ".join(partes))
    except Exception as e:  # noqa: BLE001
        log.exception("Solicitud %s con error", id_act)
        registro.cerrar(Supabase(cfg["supabase"]), id_act, "error", str(e))


def main():
    cfg = leer_config()
    log.info("Escuchando el botón Actualizar en %s", registro.MAQUINA)
    while True:
        try:
            sb = Supabase(cfg["supabase"])  # token nuevo en cada vuelta: no caduca aunque quede días encendido
            id_act = sb.rpc("tc_tomar_actualizacion", {"p_maquina": registro.MAQUINA})
            if id_act:
                atender(cfg, id_act)
        except Exception:  # noqa: BLE001
            log.exception("Vuelta con error; se reintenta")
        time.sleep(ESPERA)


if __name__ == "__main__":
    main()
