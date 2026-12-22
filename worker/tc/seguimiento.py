"""Seguimiento del día (intradía): estado de las solicitudes de hoy según la bitácora de Genesis
y causa de rechazo según las reglas del motor. No guarda datos del cliente: solo número de solicitud,
asesor, equipo, estado, monto y la regla que rechazó."""
import math
import re
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd

from . import catalogo as cat

# --- reglas del motor -------------------------------------------------------------------------------
# Rescatables: el cliente puede volver a aplicar cuando cambie el valor (edad mínima, salario, estabilidad,
# disponible, mora actual, pagos). Las reglas de edad solo son rescatables cuando la referencia es un mínimo.
RESCATABLES = {390, 386, 389, 474, 406, 398, 404, 473}
# Referencias del sector financiero (RSF) y comercial (RSC): se revisan en el cuadro de manchas.
MANCHAS = {409, 410, 411, 412, 413, 414, 415, 416, 417, 430, 431, 432, 435, 436}
INFORMATIVA = re.compile(r"INFORMATIV|NO DEBE DE RECHAZAR")
_REF = re.compile(r"X\s*(<=|>=|<|>|=)\s*(-?[\d.,]+)")

CATEGORIAS = {  # clave -> texto (el tablero usa las mismas claves)
    "resc": "Rescatable",
    "manchas": "Revisar cuadro de manchas",
    "mult": "Múltiples variables",
    "no": "No rescatable",
    "analista": "Rechazado en análisis",
    "sd": "Sin detalle del motor",
}


def _num(v):
    try:
        return float(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def _ref(texto):
    m = _REF.search(str(texto or ""))
    return (m.group(1), _num(m.group(2))) if m else (None, None)


def _mas_meses(d: date, meses: float) -> date:
    return d + timedelta(days=math.ceil(max(meses, 0) * 30.44))


def _c(v) -> str:
    return f"C${v:,.0f}" if v is not None else "—"


def _k(v) -> str:
    return "—" if v is None else (f"{v:,.0f}" if float(v).is_integer() else f"{v:,.1f}")


def regla_real(r) -> bool:
    """Las reglas informativas aparecen como RECHAZADO en el JSON pero no deciden."""
    return r.idRegla != 429 and not INFORMATIVA.search(cat.norm_texto(r.leyendaAnalisis))


def clasificar_regla(r, hoy: date) -> dict:
    """Categoría, causa y cuándo se podría rescatar, para una solicitud rechazada por una sola regla."""
    i, nombre = int(r.idRegla), " ".join(str(r.nombre or "").split()).capitalize()
    v = _num(r.valorAnalizar)
    op, ref = _ref(r.valorReferencia)
    out = {"cat": "no", "causa": nombre, "resc": None, "fr": None, "regla": i}
    if i in MANCHAS:
        sector = "financiero" if "FINANC" in str(r.nombre).upper() else "comercial"
        out.update(cat="manchas", resc=f"Referencia sector {sector} (RS{'F' if sector == 'financiero' else 'C'}): revisar cuadro de manchas")
        return out
    if i not in RESCATABLES:
        return out
    if i == 390:  # edad: solo si es menor que el mínimo del perfil
        if op not in ("<", "<=") or ref is None:
            out["causa"] = "Edad mayor a la permitida"
            return out
        out.update(cat="resc", causa="Edad menor a la mínima",
                   resc=(f"Al cumplir {_k(ref)} años (tiene {_k(v)})" if v else "Edad en 0: revisar fecha de nacimiento"))
    elif i == 386:
        out.update(cat="resc", causa="Ingreso bruto bajo", resc=f"Con ingreso bruto de {_c(ref)} o más (declara {_c(v)})")
    elif i in (389, 474):
        falta = (ref or 0) - (v or 0)
        fr = _mas_meses(hoy, falta)
        out.update(cat="resc", causa="Estabilidad laboral", fr=fr.isoformat(),
                   resc=f"Cumple {_k(ref)} meses de estabilidad hacia {fr:%m/%Y} (tiene {_k(v)})")
    elif i == 406:
        out.update(cat="resc", causa="Monto disponible bajo", resc=f"Cuando su disponible llegue a {_c(ref)} (tiene {_c(v)})")
    elif i == 398:
        out.update(cat="resc", causa="Mora actual", resc=f"Al ponerse al día (tiene {_k(v)} días de mora)")
    elif i in (404, 473):
        falta = max((ref or 0) - (v or 0), 0)
        out.update(cat="resc", causa="Pagos insuficientes desde el último desembolso" if i == 404 else "Pagos insuficientes (renovación no hit)",
                   resc=f"Le faltan {_k(falta)} pagos (tiene {_k(v)} de {_k(ref)})")
    return out


def causas(motor: pd.DataFrame, hoy: date) -> dict[int, dict]:
    """Num_Solicitud -> clasificación, usando solo las reglas que de verdad rechazaron."""
    res = {}
    if motor is None or motor.empty:
        return res
    m = motor[motor.apply(regla_real, axis=1)]
    for sol, g in m.groupby("Solicitud"):
        g = g.drop_duplicates("idRegla")
        if len(g) == 1:
            res[int(sol)] = clasificar_regla(g.iloc[0], hoy)
        else:
            nombres = sorted(" ".join(str(n).split()).capitalize() for n in g.nombre)
            res[int(sol)] = {"cat": "mult", "causa": f"Rechazado por múltiples variables ({len(g)})", "resc": None, "fr": None,
                             "reglas": nombres}
    for sol in motor.Solicitud.unique():  # solo reglas informativas
        res.setdefault(int(sol), {"cat": "sd", "causa": "Solo reglas informativas en el motor", "resc": None, "fr": None})
    return res


# --- estado del día ---------------------------------------------------------------------------------
def _fecha(s: pd.Series) -> pd.Series:
    s = pd.to_datetime(s, errors="coerce")
    return s.where(s.dt.year >= 2000)  # Genesis usa 1900-01-01 como vacío


def _hm(s: pd.Series) -> pd.Series:
    return s.dt.strftime("%H:%M").where(s.notna(), None)


def grupo(fila, hoy: date) -> str:
    """form: formalizado hoy · apr: aprobado sin formalizar · motor: aprobado por motor (falta análisis) ·
    tud · pre: pre análisis · ana: en análisis · rech: rechazado · otro."""
    if pd.notna(fila.f_form) and fila.f_form.date() == hoy:
        return "form"
    macro, est = fila.macro, cat.norm_texto(fila.Estado)
    if macro == "APROBADO":
        return "motor" if est == "APROBADO POR MOTOR" else "apr"
    return {"TUD": "tud", "PRE ANALISIS": "pre", "EN ANALISIS": "ana", "RECHAZADO": "rech"}.get(macro, "otro")


def pct_historico(hist: pd.DataFrame, hoy: date, dias: int = 20) -> dict:
    """% del monto aprobado que se coloca el mismo día (formalizado en Genesis o ya en el CIT con fecha de ese día,
    p. ej. APROBADO INFORMA), últimos `dias` días hábiles (lunes a sábado). sql/seg_historico.sql"""
    if hist is None or hist.empty:
        return {"pct": None, "dias": 0}
    h = hist.copy()
    h["dia"] = pd.to_datetime(h.dia).dt.date
    h = h[(h.dia < hoy) & (pd.to_datetime(h.dia).dt.weekday < 6)].sort_values("dia").tail(dias)
    apr, mismo = float(h.monto_aprobado.sum()), float(h.monto_mismo_dia.sum())
    return {"pct": round(mismo / apr, 4) if apr else None, "dias": int(len(h)),
            "desde": h.dia.min().isoformat() if len(h) else None, "hasta": h.dia.max().isoformat() if len(h) else None,
            "pct_n": round(float((h.colocadas_mismo_dia if "colocadas_mismo_dia" in h else h.formalizadas_mismo_dia).sum())
                           / float(h.aprobadas.sum()), 4) if h.aprobadas.sum() else None,
            # referencia: solo lo que pasó a formalizado el mismo día (el cálculo anterior)
            "pct_form": round(float(h.monto_form_mismo_dia.sum()) / apr, 4) if apr and "monto_form_mismo_dia" in h else None}


def _equipo(b: pd.DataFrame, pr: pd.DataFrame) -> pd.Series:
    """Equipo de cada solicitud: el del asesor; si no, por tipo de promotor; si no, por sucursal de origen."""
    eq = b.nit.map(pr.equipo).fillna(b.Tipo_Promotor.map(cat.equipo_por_tipo_promotor)).fillna(b.Suc_Origen.map(cat.equipo_de))
    return eq.fillna(cat.SIN_ASIGNAR)


def pendientes(pend: pd.DataFrame | None, pr: pd.DataFrame, hoy: date) -> list[dict]:
    """Aprobados sin formalizar vigentes (sql/seg_pendientes.sql), con los días que llevan desde la aprobación."""
    from .calculos import _nit

    if pend is None or pend.empty:
        return []
    p = pend.copy()
    if "en_cit" in p.columns:  # los que ya están en la colocación del CIT van en porformalizar()
        p = p[pd.to_numeric(p.en_cit, errors="coerce").fillna(0) == 0]
    p["f_apr"] = _fecha(p.Fecha_Aprobado)
    p = p[p.f_apr.notna()]
    p["nit"] = p.Cedula_Promotor.map(_nit)
    p["equipo"] = _equipo(p, pr)
    num = lambda c: pd.to_numeric(p[c], errors="coerce").replace(0, np.nan)  # noqa: E731
    # Monto solicitado: en Genesis el "aprobado" suele ser el disponible del motor y el desembolso es lo solicitado
    p["monto"] = num("Monto_Solicitado").fillna(num("Monto_Aprobado")).fillna(0).round(2)
    out = []
    for f in p.itertuples():
        est = cat.norm_texto(f.Estado)
        out.append({"s": int(f.Num_Solicitud), "eq": f.equipo, "nit": f.nit or "",
                    "prom": " ".join(str(f.Promotor).split()) if pd.notna(f.Promotor) else "",
                    "tipo": str(f.Tipo_Credito).strip() if pd.notna(f.Tipo_Credito) else "SIN TIPO",
                    "est": est, "motor": est == "APROBADO POR MOTOR", "m": float(f.monto),
                    "fa": f.f_apr.date().isoformat(), "d": max((hoy - f.f_apr.date()).days, 0)})
    return sorted(out, key=lambda r: (-r["d"], -r["m"]))


def porformalizar(pend: pd.DataFrame | None, pr: pd.DataFrame, hoy: date) -> list[dict]:
    """Ya colocados en el CIT (obligación creada, p. ej. "APROBADO INFORMA") que el ejecutivo todavía no pasa a
    formalizado en Genesis. d = días hábiles (lunes a sábado) desde la fecha del crédito en el CIT."""
    from .calculos import _nit

    if pend is None or pend.empty or "en_cit" not in pend.columns:
        return []
    p = pend[pd.to_numeric(pend.en_cit, errors="coerce").fillna(0) == 1].copy()
    if p.empty:
        return []
    p["fc"] = pd.to_datetime(p.f_cit, errors="coerce")
    p["nit"] = p.Cedula_Promotor.map(_nit)
    p["equipo"] = _equipo(p, pr)
    num = lambda c: pd.to_numeric(p[c], errors="coerce").replace(0, np.nan)  # noqa: E731
    p["monto"] = num("m_cit").fillna(num("Monto_Solicitado")).fillna(0).round(2)
    out = []
    for f in p.itertuples():
        fc = f.fc.date() if pd.notna(f.fc) else None
        d = int(np.busday_count(fc, hoy, weekmask="1111110")) if fc else None
        out.append({"s": int(f.Num_Solicitud), "ll": str(f.llave or ""), "eq": f.equipo, "nit": f.nit or "",
                    "prom": " ".join(str(f.Promotor).split()) if pd.notna(f.Promotor) else "",
                    "tipo": str(f.Tipo_Credito).strip() if pd.notna(f.Tipo_Credito) else "SIN TIPO",
                    "est": cat.norm_texto(f.Estado), "m": float(f.monto),
                    "fc": fc.isoformat() if fc else None, "d": max(d, 0) if d is not None else None})
    return sorted(out, key=lambda r: (-(r["d"] or 0), -r["m"]))


def preparar(bitacora: pd.DataFrame, motor: pd.DataFrame, promotores: pd.DataFrame, hist: pd.DataFrame,
             hoy: date, ahora: datetime, pend: pd.DataFrame | None = None) -> dict:
    from .calculos import _nit

    pr = promotores.copy()
    pr["nit"] = pr.nit_promotor.map(_nit)
    pr["equipo"] = pr.centro.map(cat.equipo_de)
    pr = pr.drop_duplicates("nit").set_index("nit")

    b = bitacora.copy()
    b["f_cre"], b["f_apr"], b["f_form"] = _fecha(b.Fecha_creacion), _fecha(b.Fecha_Aprobado), _fecha(b.Fecha_Formalizado)
    b["macro"] = b.Estado.map(cat.macroestado)
    b["nit"] = b.Cedula_Promotor.map(_nit)
    b["equipo"] = _equipo(b, pr)
    b["g"] = b.apply(lambda f: grupo(f, hoy), axis=1)
    num = lambda c: pd.to_numeric(b[c], errors="coerce").replace(0, np.nan)  # 0 = sin dato
    # Aprobados: monto solicitado (el "aprobado" de Genesis suele ser el disponible del motor, no el crédito)
    b["monto"] = np.where(b.g == "form", num("Monto_Colocado").fillna(num("Monto_Solicitado")),
                          np.where(b.g.isin(["apr", "motor"]), num("Monto_Solicitado").fillna(num("Monto_Aprobado")),
                                   num("Monto_Solicitado"))).astype(float)
    b["monto"] = b.monto.fillna(0).round(2)
    cs = causas(motor, hoy)
    filas = []
    for f in b.itertuples():
        r = {"s": int(f.Num_Solicitud), "eq": f.equipo, "nit": f.nit or "", "prom": (" ".join(str(f.Promotor).split()) if pd.notna(f.Promotor) else ""),
             "tipo": (str(f.Tipo_Credito).strip() if pd.notna(f.Tipo_Credito) else "SIN TIPO"), "est": cat.norm_texto(f.Estado), "g": f.g,
             "m": float(f.monto), "hc": f.f_cre.strftime("%H:%M") if pd.notna(f.f_cre) and f.f_cre.date() == hoy else None,
             "ha": f.f_apr.strftime("%H:%M") if pd.notna(f.f_apr) and f.f_apr.date() == hoy else None,
             "hf": f.f_form.strftime("%H:%M") if f.g == "form" else None,
             "antes": bool(pd.notna(f.f_cre) and f.f_cre.date() < hoy)}
        if f.g == "rech":
            if r["est"] == "RECHAZADO POR MOTOR":
                r.update(cs.get(r["s"], {"cat": "sd", "causa": "Sin detalle del motor", "resc": None, "fr": None}))
            else:
                r.update({"cat": "analista", "causa": r["est"].capitalize(), "resc": None, "fr": None})
        filas.append(r)
    ph = pct_historico(hist, hoy)
    ult = b.loc[b.g == "form", "f_form"].max()
    sin_monto = int(((b.g == "form") & (b.monto <= 0)).sum())
    meta = {"actualizado": ahora.isoformat(timespec="seconds"), "ult_form": ult.strftime("%H:%M") if pd.notna(ult) else None,
            "form_sin_monto": sin_monto,
            "hist": ph, "categorias": CATEGORIAS,
            # None = no se pudo leer (el tablero lo dice); [] = no hay aprobados pendientes
            "pend": pendientes(pend, pr, hoy) if pend is not None else None,
            # ya colocados en el CIT y sin pasar a formalizado en Genesis (None = no se pudo leer)
            "porform": porformalizar(pend, pr, hoy) if pend is not None else None,
            "foto_cit": (str(pend.foto_cit.dropna().iloc[0])[:10] if pend is not None and "foto_cit" in pend.columns
                         and pend.foto_cit.notna().any() else None)}
    return {"fecha": hoy.isoformat(), "meta": meta, "filas": filas}
