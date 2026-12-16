"""Registro de actualizaciones en tc_actualizaciones, para que el botón "Actualizar" sepa si hay una en curso."""
import logging
import socket

MAQUINA = socket.gethostname()
log = logging.getLogger("tablero")


def abrir(sb, que: str):
    """Abre una actualización automática "procesando". Devuelve su id (o None si la tabla aún no existe)."""
    try:
        return sb.rpc("tc_registrar_actualizacion", {"p_id": None, "p_estado": "procesando", "p_mensaje": que, "p_maquina": MAQUINA})
    except Exception as e:  # noqa: BLE001 - el registro nunca debe frenar la carga
        log.warning("No se pudo registrar la actualización en curso: %s", e)
        return None


def cerrar(sb, id_act, estado: str, mensaje: str):
    if id_act is None:
        return
    try:
        sb.rpc("tc_registrar_actualizacion", {"p_id": id_act, "p_estado": estado, "p_mensaje": mensaje[:500], "p_maquina": MAQUINA})
    except Exception as e:  # noqa: BLE001
        log.warning("No se pudo cerrar el registro de la actualización: %s", e)
