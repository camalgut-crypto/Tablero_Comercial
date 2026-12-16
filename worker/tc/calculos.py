"""Motor de cálculo del Tablero 4DX: de las consultas SQL a totales por día, equipo y asesor.

Solo salen totales (sin datos de clientes). Reglas en TABLERO_4DX_ESPECIFICACION.md y decisiones
del usuario del 11-dic-2026 (calendario = pesos de la meta diaria, reestructuraciones C$0 fuera del #,
créditos sin canal por tipo de promotor o sucursal de origen, Corporativo lo asigna el administrador).
"""
import re
from datetime import date, timedelta

import numpy as np
import pandas as pd

from . import catalogo as cat

TOTAL, CDN = "Total Nicaragua", "CDN"
UMBRAL_AMARILLO = 6  # puntos por debajo de lo esperado


# ---------------------------------------------------------------- utilidades
def _txt(s: pd.Series) -> pd.Series:
    return s.astype("string").str.strip().replace("", pd.NA)


def _nit(v) -> str:
    """Cédula/NIT solo con dígitos y sin ceros a la izquierda (CIT trae número, Genesis texto con letra)."""
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return ""
    if isinstance(v, (int, float, np.integer, np.floating)):
        v = str(int(v))
    return re.sub(r"\D", "", str(v)).lstrip("0")


def periodo(fecha_carga: date) -> tuple[date, date, date]:
    """(inicio, fin, datos_hasta). El día 1 se reporta el mes anterior; los datos llegan hasta ayer."""
    ref = fecha_carga - timedelta(days=1) if fecha_carga.day == 1 else fecha_carga
    inicio = ref.replace(day=1)
    fin = (inicio + timedelta(days=32)).replace(day=1) - timedelta(days=1)
    return inicio, fin, min(fecha_carga - timedelta(days=1), fin)


def semaforo(cumpl_mes, esperado) -> str | None:
    if cumpl_mes is None or pd.isna(cumpl_mes) or not esperado:
        return None
    brecha = (cumpl_mes - esperado) * 100
    return "verde" if brecha >= 0 else ("amarillo" if brecha >= -UMBRAL_AMARILLO else "rojo")


# ---------------------------------------------------------------- calendario
def calendario(metas: pd.DataFrame, inicio: date, fin: date, feriados: dict | None = None) -> pd.DataFrame:
    """Peso hábil de cada día = meta del día / meta de un día completo (redondeado a medios días).
    feriados {fecha: valor} permite corregir a mano desde Configuración."""
    dias = pd.DataFrame({"fecha": pd.date_range(inicio, fin).date})
    tot = metas.groupby("fecha").valor_meta.sum()
    completo = tot[tot > 0].max() if (tot > 0).any() else 0
    if completo:
        dias["peso"] = dias.fecha.map(lambda d: round(2 * tot.get(d, 0) / completo) / 2)
    else:  # sin metas: regla general (L-V 1, sábado 0,5, domingo 0)
        dias["peso"] = dias.fecha.map(lambda d: 0 if d.weekday() == 6 else (0.5 if d.weekday() == 5 else 1))
    for f, v in (feriados or {}).items():
        dias.loc[dias.fecha == f, "peso"] = v
    primero = inicio.weekday()
    dias["semana"] = dias.fecha.map(lambda d: (d.day - 1 + primero) // 7 + 1)
    return dias


# ---------------------------------------------------------------- preparación
def preparar(datos: dict, fecha_carga: date, asignaciones: dict | None = None,
             correcciones: dict | None = None, feriados: dict | None = None) -> dict:
    """asignaciones: {'Corporativo': 'Zona 1' | 'Zona 2' | '<CDN>'} del mes.
    correcciones: {'PZU_4014': '<nit promotor>'} por crédito."""
    asignaciones, correcciones = asignaciones or {}, correcciones or {}
    avisos: list[str] = []
    inicio, fin, hasta = periodo(fecha_carga)

    def destino(eq):  # Corporativo asignado a una sucursal pasa a ser esa sucursal
        return asignaciones.get(eq) if asignaciones.get(eq) in cat.CDNS else eq

    # --- promotores activos
    pr = datos["promotores"].copy()
    pr["nit"] = pr.nit_promotor.map(_nit)
    pr["nombre"] = _txt(pr.nombre_promotor)
    pr["equipo"] = pr.centro.map(cat.equipo_de)
    pr = pr.drop_duplicates("nit").set_index("nit")

    # --- metas diarias por equipo
    me = datos["metas_canal"].copy()
    me["fecha"] = pd.to_datetime(me.fecha).dt.date
    cal = calendario(me, inicio, fin, feriados)  # con todas las campañas, antes de filtrar
    me["equipo"] = me.nombre_campana.map(cat.equipo_de)
    perdida = me[me.equipo.isna() & (me.valor_meta > 0)]
    if len(perdida):
        avisos.append(f"Metas de campañas sin equipo (no se cuentan): "
                      f"{perdida.groupby('nombre_campana').valor_meta.sum().round().to_dict()}")
    me = me.dropna(subset=["equipo"])
    me["equipo"] = me.equipo.map(destino)
    meta_pais = float(datos["meta_pais"].meta_mes.sum()) if len(datos["meta_pais"]) else None
    if meta_pais and abs(meta_pais - me.valor_meta.sum()) > 1:
        avisos.append(f"La meta país ({meta_pais:,.0f}) no cuadra con la suma por canal ({me.valor_meta.sum():,.0f}).")

    # --- bitácora
    bi = datos["bitacora"].copy()
    bi["llave"] = (_txt(bi.Comprobante).fillna("") + "_" +
                   pd.to_numeric(bi.Consecutivo, errors="coerce").fillna(0).astype("int64").astype(str))
    bi.loc[bi.llave.str.endswith("_0") | bi.llave.str.startswith("_"), "llave"] = pd.NA  # sin comprobante
    bi["macro"] = bi.Estado.map(cat.macroestado)
    sin_cls = bi.loc[bi.macro == "SIN CLASIFICAR", "Estado"].value_counts()
    if len(sin_cls):
        avisos.append(f"Estados de Genesis sin clasificar en el embudo: {sin_cls.to_dict()}")
    bi["nit_prom"] = bi.Cedula_Promotor.map(_nit)
    bi["medio"] = _txt(bi.Medio_Captacion).fillna("SIN MEDIO")
    bi["tipo"] = _txt(bi.Tipo_Credito).fillna("SIN TIPO")
    bi["creada_mes"] = pd.to_datetime(bi.Fecha_creacion).dt.date.between(inicio, fin)
    eq_prom = bi.nit_prom.map(pr.equipo)
    eq_tipo = bi.Tipo_Promotor.map(cat.equipo_por_tipo_promotor)
    eq_suc = bi.Suc_Origen.map(cat.equipo_de)
    bi["equipo"] = eq_prom.fillna(eq_tipo).fillna(eq_suc).fillna(cat.SIN_ASIGNAR).map(destino)
    bi_llave = bi.dropna(subset=["llave"]).drop_duplicates("llave").set_index("llave")

    # --- colocación (fuente oficial)
    co = datos["colocacion"].copy()
    co["tipo_doc"] = _txt(co.tipo_doc)
    co = co[co.tipo_doc != "ZZZ"]  # filas de relleno en C$0
    co["llave"] = co.tipo_doc + "_" + _txt(co.numero_doc.astype(str))
    co["fecha"] = pd.to_datetime(co.f_ultima_formalizacion).dt.date
    co["monto"] = pd.to_numeric(co.val_des_nuevo, errors="coerce").fillna(0)
    co["cuenta"] = (co.monto > 0).astype(int)  # reestructuraciones en C$0 no cuentan como crédito
    co["nit"] = co.promotornitprom.map(_nit)
    for llave, nit in correcciones.items():
        co.loc[co.llave == llave, "nit"] = _nit(nit)
    co["equipo"] = co.campana.map(cat.equipo_de)
    co["origen_equipo"] = np.where(co.equipo.notna(), "campaña", None)
    corr = co.llave.isin(correcciones) & co.nit.isin(pr.index)
    co.loc[corr, "equipo"] = co.loc[corr, "nit"].map(pr.equipo)
    co.loc[corr, "origen_equipo"] = "corrección"
    falta = co.equipo.isna()
    b = co.loc[falta, "llave"].map(bi_llave.Tipo_Promotor).map(cat.equipo_por_tipo_promotor)
    s = co.loc[falta, "llave"].map(bi_llave.Suc_Origen).map(cat.equipo_de)
    co.loc[falta, "equipo"] = b.fillna(s)
    co.loc[b[b.notna()].index, "origen_equipo"] = "tipo de promotor"
    co.loc[s[b.isna() & s.notna()].index, "origen_equipo"] = "sucursal de origen"
    co["equipo"] = co.equipo.fillna(cat.SIN_ASIGNAR).map(destino)
    co["origen_equipo"] = co.origen_equipo.fillna("sin dato")
    co["promotor"] = co.nit.map(pr.nombre).fillna(co.llave.map(bi_llave.Promotor)).fillna("(sin promotor)")
    co["medio"] = co.llave.map(bi_llave.medio).fillna("SIN MEDIO")
    # Tipo: de la bitácora del período; si el crédito no está ahí, de Genesis sin filtro de fecha (fuentes._tipos_fuera).
    fuera = datos.get("tipos_fuera")
    tipo_fuera = (_txt(fuera.Tipo_Credito).set_axis(fuera.llave) if fuera is not None and len(fuera)
                  else pd.Series(dtype=object))
    co["tipo"] = co.llave.map(bi_llave.tipo).fillna(co.llave.map(tipo_fuera)).fillna("SIN TIPO")
    rescatados = co[co.origen_equipo.isin(["tipo de promotor", "sucursal de origen", "sin dato"]) & (co.monto > 0)]
    if len(rescatados):
        avisos.append("Créditos sin canal en el CIT, ubicados por regla: " + "; ".join(
            f"{r.llave} → {r.equipo} ({r.origen_equipo}, C${r.monto:,.0f})" for r in rescatados.itertuples()))
    n_bi = co.llave.isin(bi_llave.index).sum()
    avisos.append(f"Créditos de colocación encontrados en la bitácora: {n_bi} de {len(co)}.")
    # La colocación es la última foto del CIT (sql/colocacion.sql), igual que el reporte de canal: los reversados
    # ya no vienen. Solo se avisan los que Genesis aún no da por formalizados, para revisar.
    formalizada = bi.dropna(subset=["llave"]).groupby("llave").Fecha_Formalizado.apply(lambda s: s.notna().any())
    estado = co.llave.map(bi_llave.Estado)
    raros = co[(co.monto > 0) & (~co.llave.isin(bi_llave.index) | co.llave.map(formalizada).eq(False))]
    if len(raros):
        avisos.append("Créditos del CIT sin formalizar en Genesis (revisar): " + "; ".join(
            f"{r.llave} {r.equipo} C${r.monto:,.0f} "
            f"{'NO ESTÁ EN BITÁCORA' if pd.isna(estado.get(r.Index)) else estado.get(r.Index)}"
            for r in raros.itertuples()))

    if datos.get("disponible_error"):
        avisos.append(f"No se pudo leer el monto disponible del motor (uso del disponible sin datos): {datos['disponible_error']}")
    if datos.get("motor_error"):
        avisos.append(f"No se pudieron leer las reglas del motor (rechazos del mes sin detalle): {datos['motor_error']}")
    return dict(inicio=inicio, fin=fin, hasta=hasta, fecha_carga=fecha_carga, cal=cal, metas=me,
                coloc=co, bitacora=bi, promotores=pr, meta_pais=meta_pais, avisos=avisos,
                asignaciones=asignaciones, motor=datos.get("motor"), disponible=datos.get("disponible"))


# ---------------------------------------------------------------- jerarquía
def unidades_de(equipo: str, asignaciones: dict) -> list[str]:
    """Equipo base -> equipos donde suma: él mismo, su zona, CDN y Total."""
    u = [equipo, TOTAL]
    if cat.canal_de(equipo) == cat.CANAL_CDN:
        u.append(CDN)
        z = cat.zona_de(equipo, asignaciones)
        if z:
            u.append(z)
    return u


def _expandir(df: pd.DataFrame, asignaciones: dict) -> pd.DataFrame:
    df = df.assign(unidad=df.equipo.map(lambda e: unidades_de(e, asignaciones)))
    return df.explode("unidad")


ORDEN = [TOTAL, CDN, "Zona 1", *cat.ZONAS["Zona 1"], "Zona 2", *cat.ZONAS["Zona 2"],
         *cat.SIN_DUENO, *cat.CANALES, cat.SIN_ASIGNAR]


# ---------------------------------------------------------------- cálculos
def calcular(p: dict) -> dict[str, pd.DataFrame]:
    cal, asig = p["cal"], p["asignaciones"]
    hasta, hoy = p["hasta"], p["fecha_carga"]
    dh_mes = cal.peso.sum()
    dh_trans = cal.loc[cal.fecha <= hasta, "peso"].sum()
    esperado = dh_trans / dh_mes if dh_mes else 0
    sem_hoy = int(cal.loc[cal.fecha == min(hoy, p["fin"]), "semana"].iloc[0])
    sem_ant = sem_hoy - 1 if hoy <= p["fin"] else sem_hoy

    # Hecho diario por unidad: meta, monto, créditos
    me = _expandir(p["metas"][["equipo", "fecha", "valor_meta"]], asig)
    co = _expandir(p["coloc"][["equipo", "fecha", "monto", "cuenta", "promotor", "nit", "medio", "llave"]], asig)
    diario = (pd.concat([me.groupby(["unidad", "fecha"]).valor_meta.sum().rename("meta"),
                         co.groupby(["unidad", "fecha"]).monto.sum().rename("real"),
                         co.groupby(["unidad", "fecha"]).cuenta.sum().rename("creditos")], axis=1)
              .fillna(0).reset_index())
    diario = diario.merge(cal, on="fecha", how="left")

    # Resumen por unidad
    filas = []
    for u, d in diario.groupby("unidad"):
        meta = d.meta.sum()
        real, n = d.real.sum(), d.creditos.sum()
        deberia = meta * esperado
        ws = d.groupby("semana")[["meta", "real", "creditos"]].sum()
        ga = lambda s, c: ws[c].get(s, 0)  # noqa: E731
        restan = dh_mes - dh_trans
        filas.append(dict(
            equipo=u, meta_mes=meta, real=real, creditos=n,
            ticket=real / n if n else None,
            cumpl_mes=real / meta if meta else None,
            esperado=esperado, deberia_llevar=deberia,
            cumpl_fecha=real / deberia if deberia else None,
            brecha_pts=(real / meta - esperado) * 100 if meta else None,
            semaforo=semaforo(real / meta if meta else None, esperado),
            falta=max(meta - real, 0), pendiente_diario=max(meta - real, 0) / restan if restan else None,
            meta_sem_actual=ga(sem_hoy, "meta"), real_sem_actual=ga(sem_hoy, "real"),
            meta_sem_anterior=ga(sem_ant, "meta") if sem_ant >= 1 else None,
            real_sem_anterior=ga(sem_ant, "real") if sem_ant >= 1 else None,
            creditos_sem_anterior=ga(sem_ant, "creditos") if sem_ant >= 1 else None,
        ))
    resumen = pd.DataFrame(filas)
    resumen["orden"] = resumen.equipo.map(lambda e: ORDEN.index(e) if e in ORDEN else 99)
    resumen = resumen.sort_values("orden").drop(columns="orden").reset_index(drop=True)

    semanas = (diario.groupby(["unidad", "semana"])
               .agg(desde=("fecha", "min"), hasta=("fecha", "max"), dias_habiles=("peso", "sum"),
                    meta=("meta", "sum"), real=("real", "sum"), creditos=("creditos", "sum")).reset_index())
    semanas["cumpl"] = semanas.real / semanas.meta.replace(0, np.nan)

    # Asesores (por equipo base)
    cb = p["coloc"]
    ase = (cb.groupby(["equipo", "nit", "promotor"])
           .agg(real=("monto", "sum"), creditos=("cuenta", "sum"),
                dias_coloco=("fecha", lambda f: f[cb.loc[f.index, "monto"] > 0].nunique()))
           .reset_index())
    ase["ranking_pais"] = ase.real.rank(ascending=False, method="min").astype(int)
    ase["ranking_equipo"] = ase.groupby("equipo").real.rank(ascending=False, method="min").astype(int)
    ase = ase.sort_values(["equipo", "ranking_equipo"])

    # Embudo por unidad
    bi = _expandir(p["bitacora"], asig)
    bm = bi[bi.creada_mes]
    emb = pd.crosstab(bm.unidad, bm.macro).reindex(columns=["EN ANALISIS", "PRE ANALISIS", "APROBADO", "RECHAZADO", "TUD"],
                                                   fill_value=0)
    form = co.groupby("unidad").cuenta.sum()
    llaves_form = set(p["coloc"].llave)
    aprob_sf = bm[(bm.macro == "APROBADO") & ~bm.llave.isin(llaves_form)].groupby("unidad").size()
    embudo = pd.DataFrame({
        "solicitudes": bm.groupby("unidad").size(),
        "en_analisis": emb["EN ANALISIS"], "pre_analisis": emb["PRE ANALISIS"], "aprobados_sin_formalizar": aprob_sf,
        "tud": emb["TUD"], "rechazados": emb["RECHAZADO"], "formalizados": form,
    }).fillna(0).astype(int)
    embudo["aprobados"] = embudo.aprobados_sin_formalizar + embudo.formalizados + embudo.pre_analisis + embudo.tud
    embudo["pct_formalizacion"] = embudo.formalizados / embudo.aprobados.replace(0, np.nan)
    embudo = embudo.reset_index(names="equipo")

    # Medios de captación por unidad
    medios = pd.concat([bm.groupby(["unidad", "medio"]).size().rename("solicitudes"),
                        co.groupby(["unidad", "medio"]).cuenta.sum().rename("formalizados"),
                        co.groupby(["unidad", "medio"]).monto.sum().rename("monto")], axis=1).fillna(0).reset_index()
    medios["conversion"] = medios.formalizados / medios.solicitudes.replace(0, np.nan)
    medios = medios.rename(columns={"unidad": "equipo"})

    info = pd.DataFrame([
        ("Período", f"{p['inicio']:%d-%m-%Y} a {p['fin']:%d-%m-%Y}"),
        ("Fecha de carga", f"{hoy:%d-%m-%Y}"), ("Datos hasta", f"{hasta:%d-%m-%Y}"),
        ("Días hábiles del mes", dh_mes), ("Días hábiles transcurridos", dh_trans),
        ("% esperado a la fecha", esperado), ("Semana actual", f"S{sem_hoy}"),
        ("Semana anterior", f"S{sem_ant}" if sem_ant >= 1 else "-"),
        ("Meta país (SQL)", p["meta_pais"]),
    ] + [("Aviso", a) for a in p["avisos"]], columns=["dato", "valor"])

    return dict(info=info, resumen=resumen, semanas=semanas.rename(columns={"unidad": "equipo"}),
                diario=diario.rename(columns={"unidad": "equipo"}), asesores=ase, embudo=embudo,
                medios=medios, calendario=cal)


# ---------------------------------------------------------------- carga a Supabase
def paquete(p: dict) -> dict:
    """Totales por equipo BASE (CDN, Corporativo, canal, Sin asignar) para tc_cargar.
    Zonas, CDN global y Total los suma la página, aplicando las asignaciones del mes."""
    mes = p["inicio"]
    cal, me, co, bi = p["cal"], p["metas"], p["coloc"], p["bitacora"]
    iso = lambda d: d.isoformat()  # noqa: E731

    diario = (pd.concat([me.groupby(["fecha", "equipo"]).valor_meta.sum().rename("meta"),
                         co.groupby(["fecha", "equipo"]).monto.sum().rename("real"),
                         co.groupby(["fecha", "equipo"]).cuenta.sum().rename("creditos")], axis=1)
              .fillna(0).reset_index())
    ases = (co.groupby(["fecha", "equipo", "nit", "promotor"])
            .agg(real=("monto", "sum"), creditos=("cuenta", "sum")).reset_index())
    ases["nit"] = ases.nit.replace("", "(sin nit)")
    diario["creditos"] = diario.creditos.astype(int)
    ases["creditos"] = ases.creditos.astype(int)

    bm = bi[bi.creada_mes]
    llaves = set(co.llave)
    emb = pd.DataFrame({
        "solicitudes": bm.groupby("equipo").size(),
        "en_analisis": bm[bm.macro == "EN ANALISIS"].groupby("equipo").size(),
        "pre_analisis": bm[bm.macro == "PRE ANALISIS"].groupby("equipo").size(),
        "aprobados_sin_formalizar": bm[(bm.macro == "APROBADO") & ~bm.llave.isin(llaves)].groupby("equipo").size(),
        "tud": bm[bm.macro == "TUD"].groupby("equipo").size(),
        "rechazados": bm[bm.macro == "RECHAZADO"].groupby("equipo").size(),
        "formalizados": co.groupby("equipo").cuenta.sum(),
    }).fillna(0).astype(int).reset_index(names="equipo")
    medios = pd.concat([bm.groupby(["equipo", "medio"]).size().rename("solicitudes"),
                        co.groupby(["equipo", "medio"]).cuenta.sum().rename("formalizados"),
                        co.groupby(["equipo", "medio"]).monto.sum().rename("monto")], axis=1).fillna(0).reset_index()
    medios[["solicitudes", "formalizados"]] = medios[["solicitudes", "formalizados"]].astype(int)
    tipos = tipos_credito(bm, co, llaves)

    def filas(df, **fijos):
        df = df.assign(**fijos)
        for c in df.columns:
            if c == "fecha":
                df[c] = df[c].map(iso)
        return json_ok(df)

    return {
        "mes": iso(mes),
        "fecha_carga": iso(p["fecha_carga"]), "datos_hasta": iso(p["hasta"]),
        "meta_pais": p["meta_pais"], "avisos": p["avisos"],
        "calendario": filas(cal[["fecha", "peso", "semana"]], mes=iso(mes)),
        "diario": filas(diario),
        "asesores_dia": filas(ases),
        "embudo": filas(emb, mes=iso(mes)),
        "medios": filas(medios, mes=iso(mes)),
        "tipos": filas(tipos, mes=iso(mes)),
        "tiempos": filas(tiempos(bi, cal, p["inicio"], p["fin"]), mes=iso(mes)),
        "rechazos": filas(rechazos(bm, p.get("motor"), p["fecha_carga"]), mes=iso(mes)),
        "disponible": filas(uso_disponible(co, bi, p.get("disponible")), mes=iso(mes)),
    }


def tipos_credito(bm: pd.DataFrame, co: pd.DataFrame, llaves: set) -> pd.DataFrame:
    """Embudo del mes por equipo, persona y tipo de crédito (pestaña Hallazgos).
    Solicitudes y sus estados salen del asesor de la bitácora; formalizados y C$, del promotor de la colocación."""
    b = bm.assign(nit=bm.nit_prom.fillna("").replace("", "(sin nit)"), promotor=_txt(bm.Promotor).fillna("(sin promotor)"))
    k = ["equipo", "nit", "tipo"]
    est = lambda m: b[b.macro == m].groupby(k).size()  # noqa: E731
    t = pd.DataFrame({
        "solicitudes": b.groupby(k).size(),
        "en_analisis": est("EN ANALISIS"), "pre_analisis": est("PRE ANALISIS"), "tud": est("TUD"), "rechazados": est("RECHAZADO"),
        "aprobados_sin_formalizar": b[(b.macro == "APROBADO") & ~b.llave.isin(llaves)].groupby(k).size(),
        "formalizados": co.assign(nit=co.nit.replace("", "(sin nit)")).groupby(k).cuenta.sum(),
        "monto": co.assign(nit=co.nit.replace("", "(sin nit)")).groupby(k).monto.sum(),
    }).fillna(0).reset_index()
    nombres = pd.concat([co.assign(nit=co.nit.replace("", "(sin nit)"))[["nit", "promotor"]], b[["nit", "promotor"]]]).drop_duplicates("nit").set_index("nit").promotor
    t["promotor"] = t.nit.map(nombres).fillna("(sin promotor)")
    cols = ["solicitudes", "en_analisis", "pre_analisis", "tud", "rechazados", "aprobados_sin_formalizar", "formalizados"]
    t[cols] = t[cols].astype(int)
    t = t[(t[cols].sum(axis=1) > 0) | (t.monto != 0)]
    # mismo orden de columnas que la tabla tc_tipos (tc_cargar usa jsonb_populate_recordset)
    return t[["equipo", "nit", "promotor", "tipo", *cols, "monto"]]


D_APROB_MAX = 10  # 10 = "10 días hábiles o más"


def _fecha_ok(s: pd.Series) -> pd.Series:
    s = pd.to_datetime(s, errors="coerce")
    return s.where(s.dt.year >= 2000)  # Genesis usa 1900-01-01 como vacío


def tiempos(bi: pd.DataFrame, cal: pd.DataFrame, inicio: date, fin: date) -> pd.DataFrame:
    """Créditos formalizados en el mes contados por equipo, persona, tipo y tiempo del proceso (tabla tc_tiempos).
    d_aprob: días hábiles (lunes a sábado, sin feriados del mes) de la solicitud a la aprobación. La solicitud
    no trae hora en Genesis, por eso esta etapa va en días. e_form: aprobación -> formalización
    (0 menos de 2 horas, 1 mismo día, 2 día hábil siguiente, 3 dos o más días hábiles)."""
    cols = ["equipo", "nit", "promotor", "tipo", "d_aprob", "e_form", "n"]
    b = bi.assign(c=_fecha_ok(bi.Fecha_creacion), a=_fecha_ok(bi.Fecha_Aprobado), f=_fecha_ok(bi.Fecha_Formalizado))
    b = b[b.f.notna() & b.a.notna() & b.c.notna()]
    b = b[(b.f.dt.date >= inicio) & (b.f.dt.date <= fin) & (b.a.dt.normalize() >= b.c.dt.normalize()) & (b.f >= b.a)]
    if b.empty:
        return pd.DataFrame(columns=cols)
    feriados = [np.datetime64(d) for d, p in zip(cal.fecha, cal.peso) if p == 0 and d.weekday() < 6]
    dias = lambda x, y: np.busday_count(x.dt.date.values.astype("datetime64[D]"), y.dt.date.values.astype("datetime64[D]"),  # noqa: E731
                                        weekmask="1111110", holidays=feriados)
    d1 = np.minimum(dias(b.c, b.a), D_APROB_MAX)
    d2 = dias(b.a, b.f)
    horas = (b.f - b.a).dt.total_seconds().values / 3600
    e = np.where(b.f.dt.date.values == b.a.dt.date.values, np.where(horas < 2, 0, 1), np.where(d2 <= 1, 2, 3))
    t = b.assign(d_aprob=d1.astype(int), e_form=e.astype(int),
                 nit=b.nit_prom.fillna("").replace("", "(sin nit)"), promotor=_txt(b.Promotor).fillna("(sin promotor)"))
    t["promotor"] = t.groupby("nit").promotor.transform("first")  # un nombre por persona (es parte de la llave)
    t = t.groupby(["equipo", "nit", "promotor", "tipo", "d_aprob", "e_form"]).size().rename("n").reset_index()
    return t[cols]


def rechazos(bm: pd.DataFrame, motor: pd.DataFrame | None, hoy: date) -> pd.DataFrame:
    """Rechazos de las solicitudes creadas en el mes por equipo y asesor (tabla tc_rechazos).
    clase 'cat': categoría (la misma del seguimiento del día) · 'causa_<cat>': causa si rechazó una sola regla ·
    'regla': cada regla real del motor que rechazó, una vez por solicitud. n solicitudes y monto solicitado."""
    from . import seguimiento as sg

    cols = ["equipo", "nit", "promotor", "clase", "valor", "n", "monto"]
    r = bm[bm.macro == "RECHAZADO"].copy()
    if r.empty or motor is None:  # sin las reglas del motor no se puede clasificar: mejor nada que todo "sin detalle"
        return pd.DataFrame(columns=cols)
    r["sol"] = pd.to_numeric(r.Num_Solicitud, errors="coerce")
    r["nit"] = r.nit_prom.fillna("").replace("", "(sin nit)")
    r["promotor"] = _txt(r.Promotor).fillna("(sin promotor)")
    r["promotor"] = r.groupby("nit").promotor.transform("first")
    r["monto"] = pd.to_numeric(r.Monto_Solicitado, errors="coerce").fillna(0)
    del_motor = r.Estado.map(cat.norm_texto) == "RECHAZADO POR MOTOR"
    cs = sg.causas(motor, hoy)
    clasif = r.sol.map(lambda s: cs.get(int(s)) if pd.notna(s) else None)
    r["cat"] = np.where(~del_motor, "analista", clasif.map(lambda c: c["cat"] if c else "sd"))
    r["causa"] = clasif.map(lambda c: c["causa"] if c and c["cat"] in ("resc", "manchas", "no") else None)
    k = ["equipo", "nit", "promotor"]
    partes = [r.groupby(k + ["cat"]).agg(n=("sol", "size"), monto=("monto", "sum")).reset_index().rename(columns={"cat": "valor"}).assign(clase="cat"),
              r.dropna(subset=["causa"]).groupby(k + ["cat", "causa"]).agg(n=("sol", "size"), monto=("monto", "sum")).reset_index()
              .rename(columns={"causa": "valor"}).assign(clase=lambda x: "causa_" + x.cat).drop(columns="cat")]
    if len(motor):
        m = motor[motor.apply(sg.regla_real, axis=1)].copy()
        m["regla"] = m.nombre.map(lambda n: " ".join(str(n or "").split()).capitalize())
        m = m.drop_duplicates(["Solicitud", "regla"])
        m["Solicitud"] = pd.to_numeric(m.Solicitud, errors="coerce")
        m = m.merge(r[del_motor][["sol", *k, "monto"]], left_on="Solicitud", right_on="sol")
        partes.append(m.groupby(k + ["regla"]).agg(n=("sol", "size"), monto=("monto", "sum")).reset_index()
                      .rename(columns={"regla": "valor"}).assign(clase="regla"))
    t = pd.concat(partes, ignore_index=True)
    t["n"] = t.n.astype(int)
    t["monto"] = t.monto.round(2)
    return t[cols]


# Productos donde el monto disponible del motor es lo máximo que el asesor puede ofrecer (confirmado por el usuario
# el 16-dic-2026). En pensionados, PYMES y moto el disponible no es el que se ocupa.
DISP_TIPOS = ("ASALARIADO", "PERSONAL GOBIERNO")


def tramo_uso(uso: float | None) -> str:
    """Desembolso ÷ disponible -> tramo: completo (99% a 101%), t75 (75% a 99%), t50 (50% a 75%), t0 (menos de 50%),
    mas (más que el disponible) o sd (sin dato del motor)."""
    if uso is None or not np.isfinite(uso):
        return "sd"
    return "mas" if uso > 1.01 else "completo" if uso >= 0.99 else "t75" if uso >= 0.75 else "t50" if uso >= 0.5 else "t0"


def uso_disponible(co: pd.DataFrame, bi: pd.DataFrame, disp: pd.DataFrame | None) -> pd.DataFrame:
    """Créditos del CIT de Asalariado y Personal gobierno contra el monto disponible del motor (tabla tc_disponible).
    Por equipo, persona, tipo y tramo de uso: n créditos, disponible, desembolso y disponible no usado (si quedó abajo)."""
    cols = ["equipo", "nit", "promotor", "tipo", "tramo", "n", "disponible", "desembolso", "no_usado"]
    c = co[(co.monto > 0) & co.tipo.isin(DISP_TIPOS)].copy()
    if c.empty or disp is None:  # sin el motor no se puede comparar
        return pd.DataFrame(columns=cols)
    sol = bi.dropna(subset=["llave"]).drop_duplicates("llave").set_index("llave").Num_Solicitud
    d = disp.assign(s=pd.to_numeric(disp.Solicitud, errors="coerce"), v=pd.to_numeric(disp.disponible, errors="coerce")).dropna(subset=["s"])
    c["disp"] = pd.to_numeric(c.llave.map(sol), errors="coerce").map(d.drop_duplicates("s").set_index("s").v)
    c.loc[~(c.disp > 0), "disp"] = np.nan  # 0 o negativo: no sirve para comparar
    c["tramo"] = (c.monto / c.disp).map(lambda u: tramo_uso(None if pd.isna(u) else float(u)))
    c["no_usado"] = (c.disp - c.monto).clip(lower=0).where(c.tramo.isin(["t75", "t50", "t0"]), 0)
    c["nit"] = c.nit.replace("", "(sin nit)")
    c["promotor"] = c.groupby("nit").promotor.transform("first")
    t = (c.groupby(["equipo", "nit", "promotor", "tipo", "tramo"])
         .agg(n=("monto", "size"), disponible=("disp", "sum"), desembolso=("monto", "sum"), no_usado=("no_usado", "sum")).reset_index())
    t["n"] = t.n.astype(int)
    t[["disponible", "desembolso", "no_usado"]] = t[["disponible", "desembolso", "no_usado"]].round(2)
    return t[cols]


def json_ok(df: pd.DataFrame) -> list[dict]:
    """DataFrame -> lista de dicts con tipos nativos de Python (sin numpy ni NaN)."""
    out = []
    for r in df.to_dict("records"):
        out.append({k: (None if (isinstance(v, float) and np.isnan(v)) else
                        v.item() if isinstance(v, np.generic) else v) for k, v in r.items()})
    return out
