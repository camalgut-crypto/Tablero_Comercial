"""Estructura comercial y reglas de clasificación (equipos, zonas, estados del embudo)."""
import re
import unicodedata

ZONAS = {
    "Zona 1": ["Chinandega", "Zumen", "Masaya", "León", "Jinotepe", "Rivas"],
    "Zona 2": ["Ciudad Jardín", "Huembes", "Matagalpa", "Estelí", "Juigalpa"],
}
CDNS = [c for cs in ZONAS.values() for c in cs]
CANALES = ["Automotores", "Call Center", "Convenio", "PYMES"]
SIN_DUENO = ["Corporativo"]          # campañas sin dueño: el administrador las asigna por mes
SIN_ASIGNAR = "Sin asignar"
CANAL_CDN = "CDN"


def norm(s) -> str:
    """Mayúsculas, sin tildes ni símbolos (también quita el '�' de textos mal codificados)."""
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Z]", "", s.upper())


# Nombre normalizado (campaña del CIT, centro del promotor o sucursal de la bitácora) -> equipo
_ALIAS = {norm(c): c for c in CDNS + SIN_DUENO}
_ALIAS.update({
    "CJARDIN": "Ciudad Jardín", "LEN": "León", "ESTEL": "Estelí",
    "AUTOMOTORES": "Automotores", "INDIGITAL": "Call Center", "CALLCENTER": "Call Center",
    "TELEMERCADEO": "Call Center", "CONVENIO": "Convenio", "PYMES": "PYMES", "PYME": "PYMES",
})
# Campañas que ya no existen (dicho por el usuario 11-dic-2026): no tienen equipo propio
CAMPANAS_INACTIVAS = {"BOACO", "JINOTEGA", "FREELANCE", "INTELEFONICO", "OUTNUEVO", "OUTRETENCION"}


def equipo_de(nombre) -> str | None:
    n = norm(nombre)
    if not n or n in CAMPANAS_INACTIVAS:
        return None
    return _ALIAS.get(n)


def equipo_por_tipo_promotor(tipo) -> str | None:
    """Créditos sin canal: si el promotor es de un canal, va a ese canal."""
    t = norm(tipo)
    for clave, canal in (("TELEMERCADEO", "Call Center"), ("AUTOMOTORES", "Automotores"),
                         ("CONVENIO", "Convenio"), ("PYMES", "PYMES")):
        if clave in t:
            return canal
    return None


def zona_de(equipo: str, asignaciones: dict | None = None) -> str | None:
    """Zona de un CDN. Las campañas sin dueño toman la zona que les asigne el administrador."""
    destino = (asignaciones or {}).get(equipo)
    if destino in ZONAS:
        return destino
    if destino in CDNS:
        equipo = destino
    for z, cs in ZONAS.items():
        if equipo in cs:
            return z
    return None


def canal_de(equipo: str) -> str:
    return equipo if equipo in CANALES else (CANAL_CDN if equipo in CDNS + SIN_DUENO else SIN_ASIGNAR)


# ---------- Embudo: estado de Genesis -> macroestado ----------
# Jerarquía de la Gerencia Comercial: APROBADO = FORMALIZADO + APROBADO SIN FORMALIZAR + PRE ANALISIS + TUD;
# luego RECHAZADO y EN ANALISIS. Aquí se devuelve el estado final (el aprobado sin formalizar sale de
# "APROBADO" que no está en la colocación; formalizado sale de la colocación).
_EN_ANALISIS = {"EN ANALISIS", "ENVIADO", "PENDIENTES", "PREAPROBADO CONDICIONADO",
                "REVISION APROBADOR", "VERIFICADOR MOTORIZADO", "POR ASIGNAR ANALISTA", "POR ASIGNAR A ANALISTA",
                "ANALISTA ASIGNADO", "COMITE CREDITO", "DEVUELTO GERENCIA", "RESOLUCION APROBADA"}
_TUD = {"ANULADO", "VENCIDO", "CREACION DE NUEVO ID", "RECHAZADO POR RECEPCION"}  # recepción: aprobado que no siguió (TUD)


def norm_texto(estado) -> str:
    """Mayúsculas, sin tildes y con espacios simples (conserva los espacios, a diferencia de norm)."""
    if estado is None or (isinstance(estado, float) and estado != estado):
        return ""
    e = unicodedata.normalize("NFKD", str(estado)).encode("ascii", "ignore").decode().upper().strip()
    return re.sub(r"\s+", " ", e.replace("CREACIN", "CREACION").replace("INSCRIPCIN", "INSCRIPCION"))


def macroestado(estado) -> str:
    e = norm_texto(estado)
    if e.startswith("TUD") or e in _TUD:
        return "TUD"
    if e.startswith("RECHAZADO"):
        return "RECHAZADO"
    if e == "PRE ANALISIS":
        return "PRE ANALISIS"
    if e in _EN_ANALISIS:
        return "EN ANALISIS"
    if (e.startswith("APROBADO") or e.startswith("EXPEDIENTE")
            or e in {"AUDITADO", "FORMALIZADO", "REVISADO"}):
        return "APROBADO"
    return "SIN CLASIFICAR"
