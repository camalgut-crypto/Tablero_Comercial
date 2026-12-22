/* Tablero Comercial Nicaragua (metodología 4DX).
   Datos: Supabase (tablas tc_*). El proceso de carga sube totales por día y equipo BASE
   (CDN, Corporativo, canal, Sin asignar); aquí se suman zonas, CDN y Total.
   Corporativo es el comodín del CDN: ejecutivos sin sucursal que suman al CDN y, cada uno, a la zona que
   le asigna el administrador (tc_config 'corporativo_zonas'), nunca a una sucursal; salvo cuando cubre a un asesor
   de sucursal (vacaciones, despido): en esas fechas suma a esa sucursal (tc_config 'corporativo_coberturas').
   Reglas: TABLERO_4DX_ESPECIFICACION.md. */
'use strict';
const CFG = window.TC_CONFIG;
const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ estructura comercial
const ZONAS = {
  'Zona 1': ['Chinandega', 'Zumen', 'Masaya', 'León', 'Jinotepe', 'Rivas'],
  'Zona 2': ['Ciudad Jardín', 'Huembes', 'Matagalpa', 'Estelí', 'Juigalpa'],
};
const CDNS = [...ZONAS['Zona 1'], ...ZONAS['Zona 2']];
const CANALES = ['Automotores', 'Call Center', 'Convenio', 'PYMES'];
const TOTAL = 'Total Nicaragua', CDN = 'CDN', CORP = 'Corporativo', SIN = 'Sin asignar';
// Marcador: el CDN dividido en sus dos zonas (cada una con su ejecutivo de Corporativo) + los 4 canales
const TARJETAS = ['Zona 1', 'Zona 2', 'Call Center', 'PYMES', 'Convenio', 'Automotores'];
const NOMBRE = { 'Call Center': 'Telemercadeo' };
const nom = (eq) => NOMBRE[eq] || eq;
const ROLES = { admin: 'Administrador', gerencia: 'Gerencia', editor: 'Editor', pais: 'Gerente país', lectura: 'Lectura', sistema: 'Sistema' };
// Gerente país: solo estas pestañas, sin editar
const VISTAS_PAIS = ['marcador', 'cumplimiento', 'seguimiento'];
// Usuario: se puede escribir como "Gerente comercial"; se guarda como gerente.comercial
const claveUsuario = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, '.').replace(/[^a-z0-9._-]/g, '');
const CLAVE_TEMPORAL = '123456789';
const UMBRAL = 6; // puntos por debajo de lo esperado para pasar de amarillo a rojo

// Mismo criterio que worker/tc/catalogo.py (para leer el Excel de PPTO)
const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
const ALIAS = Object.fromEntries([...CDNS, CORP].map((c) => [norm(c), c]));
Object.assign(ALIAS, { CJARDIN: 'Ciudad Jardín', LEN: 'León', AUTOMOTORES: 'Automotores', INDIGITAL: 'Call Center',
  CALLCENTER: 'Call Center', TELEMERCADEO: 'Call Center', CONVENIO: 'Convenio', PYMES: 'PYMES', PYME: 'PYMES' });
const equipoDe = (s) => ALIAS[norm(s)] || null;
const nitDe = (v) => String(v ?? '').replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+/, '');

// ------------------------------------------------------------------ formato
const fN = (v) => (v == null || isNaN(v) ? '—' : Math.round(v).toLocaleString('es-NI'));
const fC = (v) => (v == null || isNaN(v) ? '—' : 'C$' + fN(v));
const fM = (v) => (v == null || isNaN(v) ? '—' : Math.abs(v) >= 1e6 ? 'C$' + (v / 1e6).toFixed(2) + ' M' : 'C$' + fN(v / 1e3) + ' mil');
const fP = (v, d = 1) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(d) + '%');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fFecha = (s) => (s ? s.slice(8, 10) + '-' + s.slice(5, 7) + '-' + s.slice(0, 4) : '—');
const dia = (s) => new Date(s + 'T12:00:00').getDay(); // 0 domingo … 6 sábado
const sumar = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const hoyManagua = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Managua' });
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (s) => MESES[+s.slice(5, 7) - 1] + ' ' + s.slice(0, 4);

function semaforo(cumpl, esperado) {
  if (cumpl == null || !isFinite(cumpl) || !esperado) return 'nulo';
  const b = (cumpl - esperado) * 100;
  return b >= 0 ? 'verde' : b >= -UMBRAL ? 'amarillo' : 'rojo';
}
// "A la fecha" = real ÷ debería llevar; se pinta con el mismo color del mes (la regla de 6 puntos es sobre el % del mes)
const semF = (x) => `<span class="sem ${semaforo(x.cumpl, S.M.esperado)}" title="Real ÷ lo que debería llevar a la fecha">${fP(x.cumplFecha)}</span>`;
const sem = (cumpl, esperado, txt) => `<span class="sem ${semaforo(cumpl, esperado)}" title="Esperado a la fecha: ${fP(esperado)}">${txt ?? fP(cumpl)}</span>`;

function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => (t.hidden = true), ms); }
const ok = (r) => { if (r.error) throw r.error; return r.data; };
const errMsg = (e) => (e?.message || String(e)).replace(/^.*?ERROR:\s*/, '');

// ------------------------------------------------------------------ estado
const S = { perfil: null, misEquipos: [], D: null, M: null, vista: 'agenda', ficha: 'Total Nicaragua', medio: '', modo: 'mes', semSel: null, ord: {}, medMet: 'formalizados', detAbierto: false, abiertos: new Set() };
const esAdmin = () => S.perfil?.rol === 'admin';
const esGerencia = () => ['admin', 'gerencia'].includes(S.perfil?.rol);
const esPais = () => S.perfil?.rol === 'pais';
const puedeEditar = (eq) => esGerencia() || (S.perfil?.rol === 'editor' && S.misEquipos.includes(eq));
const zonaDe = (eq) => {
  for (const [z, cs] of Object.entries(ZONAS)) if (cs.includes(eq)) return z;
  const a = S.D?.asignaciones.find((x) => x.equipo === eq)?.destino;
  if (a in ZONAS) return a;
  return a ? zonaDe(a) : null;
};
const puedeEditarDia = (eq) => puedeEditar(eq) || (S.perfil?.rol === 'editor' && S.misEquipos.includes(zonaDe(eq)));

// ------------------------------------------------------------------ ingreso
function mostrarForma(id) { for (const f of ['flog', 'freg', 'fclave', 'pendiente']) $(f).hidden = f !== id; }

async function iniciar() {
  aplicarTema(localStorage.getItem('tc_tema') || 'claro');
  const { data } = await sb.auth.getSession();
  if (data.session) await entrar(); else { $('login').hidden = false; mostrarForma('flog'); }
}

async function entrar() {
  const { data: u } = await sb.auth.getUser();
  const p = (await sb.from('tc_perfiles').select('*').eq('id', u.user.id).maybeSingle()).data;
  $('login').hidden = false; $('app').hidden = true;
  if (!p) { await sb.auth.signOut(); mostrarForma('flog'); $('lmsg').textContent = 'Su usuario no tiene acceso al tablero. Regístrese con el mismo usuario y contraseña.'; return; }
  if (p.estado === 'pendiente') { mostrarForma('pendiente'); return; }
  if (p.estado !== 'activo' || p.rol === 'sistema') { await sb.auth.signOut(); mostrarForma('flog'); $('lmsg').textContent = 'Su acceso está desactivado. Consulte al administrador.'; return; }
  if (p.cambiar_clave) { S.perfil = p; mostrarForma('fclave'); return; }
  S.perfil = p;
  S.misEquipos = (await sb.from('tc_perfil_equipos').select('equipo').eq('perfil_id', p.id)).data?.map((r) => r.equipo) || [];
  $('login').hidden = true; $('app').hidden = false;
  $('yoNombre').textContent = p.nombre; $('yoRol').textContent = ROLES[p.rol];
  if (esPais()) S.vista = 'marcador';
  armarTabs();
  await cargar();
  suscribir();
}

$('flog').addEventListener('submit', async (e) => {
  e.preventDefault(); $('lmsg').textContent = '';
  try {
    ok(await sb.auth.signInWithPassword({ email: claveUsuario($('lu').value) + CFG.DOMINIO, password: $('lp').value }));
    await entrar();
  } catch (err) { $('lmsg').textContent = /invalid/i.test(errMsg(err)) ? 'Usuario o contraseña incorrectos.' : errMsg(err); }
});
$('freg').addEventListener('submit', async (e) => {
  e.preventDefault(); $('rmsg').textContent = '';
  try {
    ok(await sb.rpc('tc_registrarse', { p_usuario: claveUsuario($('ru').value), p_nombre: $('rn').value.trim(), p_password: $('rp').value }));
    mostrarForma('pendiente');
  } catch (err) { $('rmsg').textContent = errMsg(err); }
});
$('fclave').addEventListener('submit', async (e) => {
  e.preventDefault(); $('cmsg').textContent = '';
  if ($('cn1').value.length < 8) return ($('cmsg').textContent = 'Mínimo 8 caracteres.');
  if ($('cn1').value !== $('cn2').value) return ($('cmsg').textContent = 'Las contraseñas no coinciden.');
  if ($('cn1').value === CLAVE_TEMPORAL) return ($('cmsg').textContent = 'Elija una contraseña distinta de la temporal.');
  try { ok(await sb.auth.updateUser({ password: $('cn1').value })); ok(await sb.rpc('tc_clave_cambiada')); await entrar(); } catch (err) { $('cmsg').textContent = errMsg(err); }
});
$('irRegistro').onclick = (e) => { e.preventDefault(); mostrarForma('freg'); };
// Mostrar u ocultar lo que se escribió en la contraseña
document.querySelectorAll('[data-ver]').forEach((c) => (c.onchange = () => { for (const id of c.dataset.ver.split(' ')) $(id).type = c.checked ? 'text' : 'password'; }));
// ¿Olvidó su contraseña?: deja el aviso; el administrador o la gerencia la restablecen a la temporal
$('olvide').onclick = async (e) => {
  e.preventDefault();
  const u = claveUsuario($('lu').value);
  if (!u) { $('lmsg').textContent = 'Escriba su usuario arriba y vuelva a tocar "¿Olvidó su contraseña?".'; $('lu').focus(); return; }
  try {
    ok(await sb.rpc('tc_pedir_clave', { p_usuario: u }));
    $('lmsg').textContent = `Listo: se avisó al administrador. Cuando la restablezca podrá entrar con la contraseña temporal ${CLAVE_TEMPORAL} y elegir una nueva.`;
  } catch (err) { $('lmsg').textContent = errMsg(err); }
};
$('irLogin').onclick = (e) => { e.preventDefault(); mostrarForma('flog'); };
const salir = async () => { await sb.auth.signOut(); location.reload(); };
$('btnSalir').onclick = salir; $('btnSalirPend').onclick = salir;

// ---- Botón Actualizar (como en Cosechas vs Cobro): deja una solicitud que atiende el proceso de la computadora
function avisoAct(texto, error = false) {
  $('avisoAct').hidden = !texto; $('avisoAct').textContent = texto || ''; $('avisoAct').classList.toggle('error', error);
}
$('btnActualizar').onclick = async () => {
  const btn = $('btnActualizar'), espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const hora = (t) => new Date(t).toLocaleTimeString('es-NI', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Managua' });
  // una actualización "procesando" de hace más de 40 minutos se da por interrumpida (la PC se apagó a media carga)
  const enCurso = async () => ok(await sb.from('tc_actualizaciones').select('id,tipo,iniciado_en,solicitado_nombre,maquina')
    .eq('estado', 'procesando').gte('iniciado_en', new Date(Date.now() - 40 * 60e3).toISOString()).order('id', { ascending: false }).limit(1))[0];
  const avisoEnCurso = (c) => {
    avisoAct(`Ya hay una actualización en curso (${c.tipo === 'automatica' ? 'automática' : c.solicitado_nombre || 'solicitada'}, iniciada a las ${hora(c.iniciado_en)}). `
      + 'Espere unos minutos: los datos se recargan solos al terminar. No hace falta volver a darle a Actualizar.');
    btn.textContent = 'Actualización en curso…';
  };
  btn.disabled = true; btn.textContent = 'Actualizando…';
  try {
    const actual = await enCurso();
    const id = actual ? actual.id : ok(await sb.rpc('tc_pedir_actualizacion'));
    if (actual) avisoEnCurso(actual); else avisoAct('Actualización pedida: en un momento la computadora del proceso la toma…');
    const t0 = Date.now();
    for (;;) {
      await espera(5000);
      const e = ok(await sb.from('tc_actualizaciones').select('estado,mensaje').eq('id', id).single());
      if (e.estado === 'ok') {
        if (S.vivo) S.vivo = {};
        S.aiHist = {};
        await cargar(); avisoAct(''); toast(`Datos actualizados${e.mensaje ? ': ' + e.mensaje : ''}`, 5000); break;
      }
      if (e.estado === 'error') { avisoAct(`La actualización falló: ${e.mensaje || ''}`, true); break; }
      if (e.estado === 'procesando') { if (!actual) { btn.textContent = 'Procesando…'; avisoAct('Actualizando: consultando la bitácora y el motor (menos de un minuto)…'); } continue; }
      if (Date.now() - t0 > 60000) {  // sigue pendiente: ¿el proceso está ocupado con otra o no está corriendo?
        const otra = await enCurso();
        if (otra) { avisoEnCurso(otra); continue; }
        avisoAct('El proceso de actualización no respondió: las computadoras que lo ejecutan pueden estar apagadas o sin VPN. Se muestran los últimos datos cargados; la solicitud queda en cola.', true);
        break;
      }
    }
  } catch (err) { avisoAct(`No se pudo pedir la actualización: ${errMsg(err)}`, true); }
  finally { btn.disabled = false; btn.textContent = '↻ Actualizar'; }
};

function aplicarTema(t) { document.documentElement.dataset.tema = t; localStorage.setItem('tc_tema', t); }
$('btnTema').onclick = () => aplicarTema(document.documentElement.dataset.tema === 'oscuro' ? 'claro' : 'oscuro');

// ------------------------------------------------------------------ pestañas
const TABS = [['agenda', 'Agenda'], ['marcador', 'Marcador'], ['ficha', 'Fichas'], ['hallazgos', 'Hallazgos'], ['compdia', 'Compromiso'],
  ['numeros', 'Equipo'], ['seguimiento', 'Seguimiento'], ['cumplimiento', 'Cumplimiento']];
function armarTabs() {
  const tabs = esPais() ? TABS.filter(([k]) => VISTAS_PAIS.includes(k)) : [...TABS];
  if (esGerencia()) tabs.push(['auditoria', 'Auditoría']);
  if (esGerencia()) tabs.push(['config', 'Configuración'], ['usuarios', 'Usuarios']);
  $('tabs').innerHTML = tabs.map(([k, t]) => `<button data-v="${k}">${t}</button>`).join('');
  $('tabs').onclick = (e) => { const v = e.target.dataset.v; if (v) { S.vista = v; pintar(); } };
}

// ------------------------------------------------------------------ datos
async function todo(tabla, filtro = (q) => q) {
  let out = [], desde = 0;
  for (;;) {
    const r = ok(await filtro(sb.from(tabla).select('*')).range(desde, desde + 999));
    out = out.concat(r);
    if (r.length < 1000) return out;
    desde += 1000;
  }
}

async function cargar() {
  $('cargando').hidden = false;
  try {
    // la última carga del mes más reciente (la carga diaria sube también el mes anterior completo)
    const carga = ok(await sb.from('tc_cargas').select('*').order('mes', { ascending: false }).order('id', { ascending: false }).limit(1))[0];
    if (!carga) { $('cargando').hidden = true; $('aviso').hidden = false; $('aviso').textContent = 'Todavía no hay datos cargados.'; return; }
    const mes = carga.mes;
    const finMes = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).toISOString().slice(0, 10);
    const entre = (q) => q.gte('fecha', mes).lte('fecha', finMes);
    const delMes = (q) => q.eq('mes', mes);
    const [cal, diario, ases, emb, med, metasA, asig, fer, comp, acc, sal, compDia, cfgCorp] = await Promise.all([
      todo('tc_calendario', delMes), todo('tc_diario', entre), todo('tc_asesores_dia', entre),
      todo('tc_embudo', delMes), todo('tc_medios', delMes), todo('tc_metas_asesor', delMes),
      todo('tc_asignaciones', delMes), todo('tc_feriados', entre), todo('tc_compromisos_semana', delMes),
      todo('tc_acciones'), todo('tc_salidas'), todo('tc_compromisos_dia', entre),
      todo('tc_config', (q) => q.in('clave', ['corporativo_zonas', 'corporativo_coberturas'])),
    ]);
    const [tipos, tiempos, rech, disp] = await Promise.all([todo('tc_tipos', delMes).catch(() => null), todo('tc_tiempos', delMes).catch(() => null),
      todo('tc_rechazos', delMes).catch(() => null), todo('tc_disponible', delMes).catch(() => null)]);
    S.D = { carga, mes, finMes, tipos, tiempos, rech, disp, cal, diario, ases, emb, med, metasA, asignaciones: asig.filter((a) => a.equipo !== CORP), fer, comp, acc, sal, compDia, corpZonas: cfgCorp.find((c) => c.clave === 'corporativo_zonas')?.valor || {},
      corpCob: cfgCorp.find((c) => c.clave === 'corporativo_coberturas')?.valor || [] };
    S.M = modelo(S.D);
    S.MA = await modeloAnterior();
    S.ultSeg = (await sb.from('tc_seguimiento').select('fecha,actualizado').order('fecha', { ascending: false }).limit(1)).data?.[0] || S.ultSeg || null;
    pintarCorte();
    $('cargando').hidden = true;
    pintar();
  } catch (err) {
    $('cargando').hidden = true; $('aviso').hidden = false; $('aviso').textContent = 'No se pudieron leer los datos: ' + errMsg(err);
  }
}

// Encabezado: mes y última actualización (la carga diaria del CIT o el último corte en vivo, lo más reciente)
function pintarCorte() {
  const D = S.D; if (!D) return;
  const hora = (t) => new Date(t).toLocaleString('es-NI', { timeZone: 'America/Managua', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/\//g, '-').replace(',', '');
  const tCarga = D.carga.cargado_en, tSeg = S.ultSeg?.actualizado, t = tSeg && (!tCarga || new Date(tSeg) > new Date(tCarga)) ? tSeg : tCarga;
  $('corte').textContent = `${nombreMes(D.mes)} · actualizado ${t ? hora(t) : fFecha(D.carga.datos_hasta)}`;
  $('corte').title = `Colocación oficial (CIT) al ${fFecha(D.carga.datos_hasta)}${tSeg ? ` · seguimiento en vivo (bitácora) a las ${hora(tSeg)}` : ''}`;
}

let recarga;
function suscribir() {
  sb.channel('tc').on('postgres_changes', { event: '*', schema: 'public' }, (p) => {
    if (!p.table?.startsWith('tc_')) return;
    if (p.table === 'tc_seguimiento') {  // corte en vivo: solo se vuelve a leer ese día
      const f = p.new?.fecha || p.old?.fecha;
      if (p.new?.actualizado) { S.ultSeg = { fecha: p.new.fecha, actualizado: p.new.actualizado }; pintarCorte(); }
      if (S.vivo && f) { delete S.vivo[f]; if (S.vista === 'seguimiento') cargarVivo(f); }
      return;
    }
    clearTimeout(recarga);
    const intentar = async () => {
      // si alguien está escribiendo en un formulario, se espera para no borrarle lo que lleva
      if (document.activeElement?.closest('form')) { recarga = setTimeout(intentar, 3000); return; }
      await cargar();
    };
    recarga = setTimeout(intentar, 600);
  }).subscribe();
}

// ------------------------------------------------------------------ modelo
function modelo(D) {
  const hasta = D.carga.datos_hasta;
  const fer = Object.fromEntries(D.fer.map((f) => [f.fecha, +f.valor]));
  const cal = D.cal.map((c) => ({ ...c, peso: c.fecha in fer ? fer[c.fecha] : +c.peso })).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  const semDe = Object.fromEntries(cal.map((c) => [c.fecha, c.semana]));
  const dhMes = cal.reduce((s, c) => s + c.peso, 0);
  const dhTrans = cal.filter((c) => c.fecha <= hasta).reduce((s, c) => s + c.peso, 0);
  const esperado = dhMes ? dhTrans / dhMes : 0;
  const maxSem = Math.max(...cal.map((c) => c.semana));
  // Si los datos llegan hasta sábado o domingo, la semana ya cerró: se abre la siguiente
  let semAct = (semDe[hasta] || 1) + ([0, 6].includes(dia(hasta)) ? 1 : 0);
  const mesCerrado = hasta >= D.finMes || semAct > maxSem;
  if (semAct > maxSem) semAct = maxSem;
  const semAnt = mesCerrado ? maxSem : semAct - 1;
  const semanas = {};
  for (const c of cal) { const s = (semanas[c.semana] ||= { semana: c.semana, desde: c.fecha, hasta: c.fecha, dh: 0 }); s.hasta = c.fecha; s.dh += c.peso; }

  // equipo base -> equipo efectivo (Corporativo asignado a un CDN pasa a ser ese CDN) y sus grupos
  const destino = (eq) => { const a = D.asignaciones.find((x) => x.equipo === eq)?.destino; return a && CDNS.includes(a) ? a : eq; };
  const grupos = (eqBase) => {
    const eq = destino(eqBase), g = [eq, TOTAL];
    if (CDNS.includes(eq) || eq === CORP) { g.push(CDN); const z = zonaDe(eq); if (z) g.push(z); }
    return g;
  };
  const U = {};
  const u = (k) => (U[k] ||= { equipo: k, meta: 0, real: 0, creditos: 0, metaN: 0, dias: {}, sem: {} });
  for (const k of [TOTAL, CDN, 'Zona 1', ...ZONAS['Zona 1'], 'Zona 2', ...ZONAS['Zona 2'], CORP, ...CANALES]) u(k);
  const suma = (k, fecha, meta, real, creditos) => {
    const x = u(k), s = semDe[fecha];
    x.meta += meta; x.real += real; x.creditos += creditos;
    const dd = (x.dias[fecha] ||= { meta: 0, real: 0, creditos: 0 }); dd.meta += meta; dd.real += real; dd.creditos += creditos;
    const ss = (x.sem[s] ||= { meta: 0, real: 0, creditos: 0 }); ss.meta += meta; ss.real += real; ss.creditos += creditos;
  };
  for (const r of D.diario) for (const g of grupos(r.equipo)) suma(g, r.fecha, +r.meta, +r.real, +r.creditos);
  for (const m of D.metasA) for (const g of grupos(m.equipo)) u(g).metaN += +m.meta_creditos;
  // Corporativo: cada ejecutivo suma a la zona asignada; su meta diaria sale de repartir la de Corporativo según su meta del PPTO
  const cz = D.corpZonas, metaP = {};
  for (const m of D.metasA) if (m.equipo === CORP) metaP[m.nit] = +m.meta_monto;
  const metaCorp = Object.values(metaP).reduce((a, b) => a + b, 0);
  for (const r of D.diario) if (r.equipo === CORP && metaCorp)
    for (const [nit, mm] of Object.entries(metaP)) if (cz[nit] in ZONAS) suma(cz[nit], r.fecha, (+r.meta * mm) / metaCorp, 0, 0);
  // Cobertura: lo colocado mientras cubre una sucursal pasa de Corporativo a esa sucursal (CDN y Total no cambian)
  for (const r of D.ases) if (r.equipo === CORP) {
    const c = coberturaDe(r.nit, r.fecha, D);
    if (c) {
      suma(CORP, r.fecha, 0, -r.real, -r.creditos);
      for (const g of grupos(c.sucursal)) if (g !== CDN && g !== TOTAL) suma(g, r.fecha, 0, +r.real, +r.creditos);
    } else if (cz[r.nit] in ZONAS) suma(cz[r.nit], r.fecha, 0, +r.real, +r.creditos);
  }
  for (const m of D.metasA) if (m.equipo === CORP && cz[m.nit] in ZONAS) u(cz[m.nit]).metaN += +m.meta_creditos;
  for (const x of Object.values(U)) {
    x.cumpl = x.meta ? x.real / x.meta : null;
    x.deberia = x.meta * esperado;
    x.cumplFecha = x.deberia ? x.real / x.deberia : null;
    x.deberiaN = x.metaN * esperado;
    x.cumplN = x.metaN ? x.creditos / x.metaN : null;
    x.falta = Math.max(x.meta - x.real, 0);
    x.pendDiario = dhMes - dhTrans > 0 ? x.falta / (dhMes - dhTrans) : null;
    x.ticket = x.creditos ? x.real / x.creditos : null;
  }
  return { hasta, cal, semDe, dhMes, dhTrans, esperado, semAct, semAnt, mesCerrado, semanas, U, grupos, destino };
}

// Mes anterior al mismo corte de días hábiles (p. ej. 10 de 22 en diciembre -> los primeros 10 días hábiles de noviembre)
async function modeloAnterior() {
  try {
    const D = S.D, d = new Date(D.mes + 'T12:00:00'); d.setMonth(d.getMonth() - 1);
    const mes = d.toISOString().slice(0, 8) + '01', fin = sumar(D.mes, -1), entre = (q) => q.gte('fecha', mes).lte('fecha', fin);
    const [cal, diario, ases, fer] = await Promise.all([todo('tc_calendario', (q) => q.eq('mes', mes)), todo('tc_diario', entre),
      todo('tc_asesores_dia', entre), todo('tc_feriados', entre)]);
    if (!cal.length || !diario.length || !S.M.dhTrans) return null;
    const fv = Object.fromEntries(fer.map((f) => [f.fecha, +f.valor]));
    let acum = 0, corte = null;
    for (const c of [...cal].sort((a, b) => (a.fecha < b.fecha ? -1 : 1))) {
      acum += c.fecha in fv ? fv[c.fecha] : +c.peso; corte = c.fecha;
      if (acum >= S.M.dhTrans - 1e-9) break;
    }
    const M = modelo({ ...D, mes, finMes: fin, carga: { datos_hasta: corte }, cal, fer, metasA: [],
      diario: diario.filter((r) => r.fecha <= corte), ases: ases.filter((r) => r.fecha <= corte) });
    // mes completo (para las tendencias de Números del equipo: equipos y ejecutivos día a día)
    const F = modelo({ ...D, mes, finMes: fin, carga: { datos_hasta: fin }, cal, fer, metasA: [], diario, ases });
    return { mes, corte, U: M.U, nombre: MESES[+mes.slice(5, 7) - 1], full: { U: F.U, cal: F.cal, dhMes: F.dhMes }, ases };
  } catch (err) { console.warn('Mes anterior no disponible', err); return null; }
}
// Variación contra el mes anterior al mismo corte (k: real o creditos)
const vsAnt = (eq, k = 'real') => { const a = S.MA?.U[eq]?.[k]; return a ? S.M.U[eq][k] / a - 1 : null; };
const fVs = (v) => (v == null ? '—' : `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '▲' : '▼'} ${fP(Math.abs(v))}</span>`);
const nomAnt = () => (S.MA ? S.MA.nombre.replace(/^./, (l) => l.toUpperCase()) : '');

const compromiso = (eq, semana) => S.D.comp.find((c) => c.equipo === eq && c.semana === semana);
const subCdn = () => ['Zona 1', 'Zona 2'];
const coberturaDe = (nit, fecha, D = S.D) => D.corpCob.find((c) => c.nit === nit && c.desde <= fecha && fecha <= c.hasta && CDNS.includes(c.sucursal));
// Ejecutivos de Corporativo del mes (PPTO + colocación), con su zona asignada
function corpPersonas() {
  const P = {};
  for (const m of S.D.metasA) if (m.equipo === CORP) P[m.nit] = { nit: m.nit, nombre: m.nombre, meta: +m.meta_monto, real: 0, creditos: 0 };
  for (const r of S.D.ases) if (r.equipo === CORP) { const p = (P[r.nit] ||= { nit: r.nit, nombre: r.promotor, meta: 0, real: 0, creditos: 0 }); p.real += +r.real; p.creditos += +r.creditos; }
  return Object.values(P).filter((p) => !p.nit.startsWith('SIN NIT') || p.real).map((p) => ({ ...p, zona: S.D.corpZonas[p.nit] in ZONAS ? S.D.corpZonas[p.nit] : null }))
    .sort((a, b) => b.real - a.real);
}
// Compromiso semanal de un equipo; el de CDN es la suma de lo que escriben las jefas de zona
function compromisoDe(eq, semana) {
  if (eq !== CDN) return compromiso(eq, semana);
  const eqs = subCdn();
  let monto = 0, creditos = 0, n = 0;
  for (const e of eqs) { const c = compromiso(e, semana); if (c && c.monto != null) { monto += +c.monto; creditos += +(c.creditos || 0); n++; } }
  return n ? { monto, creditos, suma: true, n, de: eqs.length } : null;
}
// Suma de compromisos de la semana (Total = los 7 equipos del marcador)
function sumaCompromisos(semana) {
  const eqs = TARJETAS;
  let monto = 0, creditos = 0, n = 0;
  for (const e of eqs) { const c = compromiso(e, semana); if (c && c.monto != null) { monto += +c.monto; creditos += +(c.creditos || 0); n++; } }
  return { monto, creditos, n, de: eqs.length };
}
const sumaCdnDeZona = (zona, semana) => {
  const cdns = CDNS.filter((e) => zonaDe(e) === zona);
  let monto = 0, creditos = 0, n = 0;
  for (const e of cdns) { const c = compromiso(e, semana); if (c && c.monto != null) { monto += +c.monto; creditos += +(c.creditos || 0); n++; } }
  return { monto, creditos, n, de: cdns.length };
};

function semanaAnterior(eq, s = S.M.semAnt) {
  const M = S.M;
  if (s < 1) return null;
  const x = M.U[eq].sem[s] || { meta: 0, real: 0, creditos: 0 };
  const c = compromisoDe(eq, s);
  return { semana: s, meta: x.meta, real: x.real, creditos: x.creditos, comp: c?.monto != null ? +c.monto : null,
    compN: c?.creditos ?? null, cumplComp: c?.monto ? x.real / c.monto : null, cumplMeta: x.meta ? x.real / x.meta : null };
}

function accionesDe(eq, max) {
  const hoy = hoyManagua();
  const l = S.D.acc.filter((a) => a.equipo === eq)
    .sort((a, b) => (a.principal ?? 9) - (b.principal ?? 9) || (a.fecha_fin || '9') .localeCompare(b.fecha_fin || '9'));
  const lista = max ? l.filter((a) => a.principal).concat(l.filter((a) => !a.principal && !['hecha', 'no se hizo'].includes(a.estado))).slice(0, max) : l;
  return lista.map((a) => {
    const abierta = !['hecha', 'no se hizo'].includes(a.estado);
    const venc = abierta && a.fecha_fin && a.fecha_fin < hoy ? 'vencida' : abierta && a.fecha_fin && a.fecha_fin <= sumar(hoy, 2) ? 'por vencer' : null;
    return { ...a, venc };
  });
}
const etqVenc = (v) => (v ? `<span class="etq ${v === 'vencida' ? 'bad' : 'warn'}">${v}</span>` : '');

// ------------------------------------------------------------------ pintar
function pintar() {
  if (esPais() && !VISTAS_PAIS.includes(S.vista)) S.vista = 'marcador';
  for (const b of $('tabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === S.vista);
  // las vistas ocultas se vacían: así nunca hay dos formularios con el mismo id en la página
  for (const [v, id] of [['marcador', 'vMarcador'], ['agenda', 'vAgenda'], ['ficha', 'vFicha'], ['hallazgos', 'vHallazgos'], ['compdia', 'vCompdia'], ['numeros', 'vNumeros'], ['cumplimiento', 'vCumplimiento'], ['seguimiento', 'vSeguimiento'], ['auditoria', 'vAuditoria'], ['config', 'vConfig'], ['usuarios', 'vUsuarios']]) {
    $(id).hidden = S.vista !== v;
    if (S.vista !== v) $(id).innerHTML = '';
  }
  barraAgenda();
  $('vPend').hidden = !(S.vista in EN_CONSTRUCCION);
  if (S.vista in EN_CONSTRUCCION) return pintarPendiente(S.vista);
  if (!S.M) return;
  ({ marcador: pintarMarcador, agenda: pintarAgenda, ficha: pintarFicha, hallazgos: pintarHallazgos, compdia: pintarCompdia, numeros: pintarNumeros, cumplimiento: pintarCumplimiento, seguimiento: pintarSeguimiento, auditoria: pintarAuditoria, config: pintarConfig, usuarios: pintarUsuarios })[S.vista]();
}

function medidor(real, meta, deberia, esperado = S.M.esperado) {
  if (!meta) return '';
  const w = Math.min(real / meta, 1) * 100, m = Math.min(deberia / meta, 1) * 100;
  return `<div class="medidor" role="img" aria-label="Real ${fP(real / meta)} de la meta; debería llevar ${fP(deberia / meta)}">
    <div class="barra ${semaforo(real / meta, esperado)}" style="width:${w}%"></div><div class="marca" style="left:calc(${m}% - 1px)"></div></div>`;
}

// Cifras de un equipo para la vista elegida en el marcador: el mes completo o una semana
function cifras(eq) {
  const M = S.M, x = M.U[eq];
  let c;
  if (S.modo === 'semana') {
    const s = S.semSel, w = x.sem[s] || { meta: 0, real: 0, creditos: 0 }, sm = M.semanas[s];
    const dhTrans = M.cal.filter((d) => d.semana === s && d.fecha <= M.hasta).reduce((a, d) => a + d.peso, 0);
    c = { meta: w.meta, real: w.real, creditos: w.creditos, metaN: M.dhMes ? (x.metaN * sm.dh) / M.dhMes : 0, esperado: sm.dh ? dhTrans / sm.dh : 0, dh: sm.dh, dhTrans };
  } else c = { meta: x.meta, real: x.real, creditos: x.creditos, metaN: x.metaN, esperado: M.esperado, dh: M.dhMes, dhTrans: M.dhTrans };
  const resta = c.dh - c.dhTrans;
  Object.assign(c, {
    cumpl: c.meta ? c.real / c.meta : null, cumplN: c.metaN ? c.creditos / c.metaN : null,
    deberia: c.meta * c.esperado, deberiaN: c.metaN * c.esperado,
    falta: Math.max(c.meta - c.real, 0), faltaN: Math.max(c.metaN - c.creditos, 0),
    proy: c.esperado ? c.real / c.esperado : null, proyN: c.esperado ? c.creditos / c.esperado : null,
  });
  c.dif = c.real - c.deberia; c.difN = c.creditos - c.deberiaN;
  c.porDia = resta > 0 ? c.falta / resta : null; c.porDiaN = resta > 0 ? c.faltaN / resta : null;
  return c;
}
const dif = (v, f) => `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : '−'}${f(Math.abs(v))}</span>`;
const rango = (sm) => (sm ? `${+sm.desde.slice(8, 10)} al ${+sm.hasta.slice(8, 10)} ${MESES[+sm.hasta.slice(5, 7) - 1].slice(0, 3)}` : '');

function pintarMarcador() {
  const M = S.M;
  if (!M.semanas[S.semSel]) S.semSel = M.semAct;
  const ss = S.semSel, sm = M.semanas[ss], esSem = S.modo === 'semana';
  const T = cifras(TOTAL), eqs = TARJETAS.map((eq) => ({ eq, c: cifras(eq) }));
  const verdes = eqs.filter((k) => semaforo(k.c.cumpl, k.c.esperado) === 'verde').length;
  const sc = sumaCompromisos(ss), tw = M.U[TOTAL].sem[ss] || { meta: 0, real: 0 };
  const dhSemTrans = M.cal.filter((d) => d.semana === ss && d.fecha <= M.hasta).reduce((a, d) => a + d.peso, 0);
  const espSem = sm?.dh ? dhSemTrans / sm.dh : 0;
  const nSem = Object.keys(M.semanas).length;
  const sinZona = corpPersonas().filter((p) => !p.zona && (p.meta || p.real));
  const periodo = esSem ? `semana ${ss} (${rango(sm)})` : nombreMes(S.D.mes).replace(/^./, (l) => l.toUpperCase());
  const alCierre = esSem ? 'en la semana' : `al ${+S.D.finMes.slice(8, 10)}-${MESES[+S.D.finMes.slice(5, 7) - 1].slice(0, 3)}`;

  let h = `<div class="mc-barra">
    <div class="seg" role="group" aria-label="Ver"><span>Ver</span>
      <button data-modo="semana" class="${esSem ? 'on' : ''}">Semana</button><button data-modo="mes" class="${esSem ? '' : 'on'}">Mes</button></div>
    <label class="mc-sel">Semana <select id="selSem">${Object.values(M.semanas).map((w) => `<option value="${w.semana}" ${w.semana === ss ? 'selected' : ''}>Sem ${w.semana} · ${rango(w)}${w.semana === M.semAct ? ' (actual)' : ''}</option>`).join('')}</select></label>
    <span class="chip">Datos al <b>${+M.hasta.slice(8, 10)}-${MESES[+M.hasta.slice(5, 7) - 1].slice(0, 3)}</b></span>
    <span class="chip">Semana ${ss} de ${nSem}: <b>${dhSemTrans} de ${sm?.dh ?? '—'}</b> días háb. · Mes: <b>${M.dhTrans} de ${M.dhMes}</b></span>
  </div>
  <div class="mc">
    <div class="mc-cab"><h2>MCI ${periodo}: colocar ${fM(T.meta)} y ${fN(T.metaN)} créditos ${alCierre}</h2>
      <span>Esperado al corte: <b>${fP(T.esperado)}</b> (${fM(T.deberia)} · ${fN(T.deberiaN)} créditos) · ${T.dhTrans} de ${T.dh} días hábiles</span></div>
    <div class="mc-medidas">
      <div class="medida">
        <div class="cab"><span class="et">Medida de resultado 1 · Monto colocado</span>${sem(T.cumpl, T.esperado)}</div>
        <div class="cifra">${fM(T.real)}</div>
        <div class="sub">de ${fM(T.meta)} · <b>${fP(T.cumpl)}</b></div>
        ${medidor(T.real, T.meta, T.deberia, T.esperado)}
        <div class="lin">Debería llevar <b>${fM(T.deberia)}</b> (${fP(T.esperado)}) · ${dif(T.dif, fM)}</div>
        <div class="sub">${T.proy != null ? `Proyección ${fM(T.proy)} (${fP(T.proy / T.meta)})` : ''}${T.porDia != null ? ` · Necesitamos ${fM(T.porDia)} por día hábil` : ''}</div>
        ${!esSem && S.MA ? `<div class="lin" title="${esc(nomAnt())} al ${fFecha(S.MA.corte)}: ${fM(S.MA.U[TOTAL].real)}">${fVs(vsAnt(TOTAL))} vs ${nomAnt()} <span class="sub">(mismo corte: ${fM(S.MA.U[TOTAL].real)})</span></div>` : ''}
      </div>
      <div class="medida">
        <div class="cab"><span class="et">Medida de resultado 2 · Volumen</span>${sem(T.cumplN, T.esperado)}</div>
        <div class="cifra">${fN(T.creditos)}</div>
        <div class="sub">de ${fN(T.metaN)} créditos · <b>${fP(T.cumplN)}</b></div>
        ${medidor(T.creditos, T.metaN, T.deberiaN, T.esperado)}
        <div class="lin">Debería llevar <b>${fN(T.deberiaN)}</b> créditos (${fP(T.esperado)}) · ${dif(T.difN, fN)}</div>
        <div class="sub">${T.proyN != null ? `Proyección ${fN(T.proyN)} (${fP(T.proyN / T.metaN)})` : ''}${T.faltaN ? ` · Faltan ${fN(T.faltaN)} créditos${T.porDiaN != null ? ` (${fN(T.porDiaN)} por día hábil)` : ''}` : ''}</div>
        ${!esSem && S.MA ? `<div class="lin">${fVs(vsAnt(TOTAL, 'creditos'))} vs ${nomAnt()} <span class="sub">(mismo corte: ${fN(S.MA.U[TOTAL].creditos)} créditos)</span></div>` : ''}
      </div>
      <div class="medida">
        <div class="cab"><span class="et">Equipos en verde</span></div>
        <div class="cifra">${verdes} <small>de ${eqs.length}</small></div>
        <div class="puntos">${eqs.map((k) => `<span class="punto ${semaforo(k.c.cumpl, k.c.esperado)}" title="${esc(nom(k.eq))}: ${fP(k.c.cumpl)}"></span>`).join('')}</div>
        <div class="sub">Verde: el alcance está igual o arriba de lo esperado al corte · amarillo: hasta ${UMBRAL} pts abajo · rojo: más de ${UMBRAL} pts abajo</div>
      </div>
    </div>
  </div>
  <div class="mc-comp">
    <div><span class="et">Compromiso total de la semana ${ss}</span><div class="cifra">${sc.n ? fC(sc.monto) : '—'}</div><div class="sub">${sc.n ? fN(sc.creditos) + ' créditos' : 'Sin compromisos cargados'}</div></div>
    <div><span class="et">Vs meta de la semana ${fM(tw.meta)}</span><div>${sc.n ? sem(tw.meta ? sc.monto / tw.meta : null, 1) : '—'}</div></div>
    <div><span class="et">Real de la semana ${fM(tw.real)}</span><div>${sc.monto ? `${sem(tw.real / sc.monto, espSem)} <span class="sub">del compromiso</span>` : '—'}</div></div>
    <div><span class="et">Equipos que comprometieron</span><div class="cifra">${sc.n} de ${sc.de}</div></div>
    <div class="chips">${TARJETAS.map((eq) => { const c = compromiso(eq, ss); return `<a href="#" class="chip ${c?.monto != null ? 'si' : ''}" data-ficha="${esc(eq)}">${esc(nom(eq))} <b>${c?.monto != null ? fM(+c.monto) : '—'}</b></a>`; }).join('')}</div>
  </div>
  ${detSemAnt(ss)}
  ${sinZona.length ? `<div class="aviso-corp"><b>Corporativo sin zona:</b> ${sinZona.map((p) => `${esc(p.nombre)} (${fM(p.real)})`).join(', ')}. Suma al CDN y al total, pero a ninguna zona.${esAdmin() ? ' Asígnelo en Configuración.' : ''}</div>` : ''}
  <div class="tarjetas">${eqs.map((k) => tarjeta(k.eq, k.c)).join('')}</div>
  ${cajaRitmo()}
  ${detalleMarcador()}`;
  $('vMarcador').innerHTML = h;
  $('vMarcador').querySelectorAll('[data-modo]').forEach((b) => (b.onclick = () => { S.modo = b.dataset.modo; pintar(); }));
  $('selSem').onchange = (e) => { S.semSel = +e.target.value; pintar(); };
  conectarDetalle($('vMarcador'));
  const dsa = $('detSemAnt'); if (dsa) dsa.ontoggle = () => (S.semAntAbierta = dsa.open);
  $('vMarcador').querySelectorAll('[data-vista]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); S.vista = el.dataset.vista; pintar(); window.scrollTo(0, 0); }));
  $('vMarcador').querySelectorAll('[data-ficha]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); S.ficha = el.dataset.ficha; S.vista = 'ficha'; pintar(); }));
  $('vMarcador').querySelectorAll('[data-foto]').forEach((b) => (b.onclick = () => foto(b.dataset.foto, `Ritmo_${M.hasta}`)));
}

// ------------------------------------------------------------------ detalle del marcador (4 tablas)
const lbl = (eq) => ({ [TOTAL]: 'Total Nicaragua', [CDN]: 'CDN global', 'Zona 1': 'Total Zona 1', 'Zona 2': 'Total Zona 2' }[eq] || nom(eq));
// Filas: el primer equipo de cada grupo es su total (queda arriba); el resto se puede ordenar
const GRUPOS_DET = () => [
  ['Canales', [TOTAL, ...CANALES]],
  ['Centros de negocio', [CDN, 'Zona 1', ...ZONAS['Zona 1'], 'Zona 2', ...ZONAS['Zona 2'], CORP]],
];
const esSubCdn = (eq) => CDNS.includes(eq) || eq === CORP;

// Asesores activos (HC): con meta en el PPTO, con cédula y sin salida registrada
function hcDe(eq) {
  const bases = baseDe(eq), sal = new Set(S.D.sal.map((s) => s.nit));
  return S.D.metasA.filter((m) => (bases.includes(m.equipo) || (m.equipo === CORP && S.D.corpZonas[m.nit] === eq))
    && !m.nit.startsWith('SIN NIT') && !sal.has(m.nit)).length;
}
function embudoDe(eq) {
  const bases = baseDe(eq), e = { solicitudes: 0, en_analisis: 0, pre_analisis: 0, aprobados_sin_formalizar: 0, tud: 0, rechazados: 0 };
  for (const r of S.D.emb) if (bases.includes(r.equipo)) for (const k in e) e[k] += +(r[k] ?? 0);
  e.formalizados = S.M.U[eq].creditos;
  // Aprobados = formalizado + aprobado sin formalizar + pre-análisis + TUD (jerarquía de la Gerencia Comercial)
  e.aprobados = e.formalizados + e.aprobados_sin_formalizar + e.pre_analisis + e.tud;
  e.pAprob = e.solicitudes ? e.aprobados / e.solicitudes : null;
  e.pForm = e.aprobados ? e.formalizados / e.aprobados : null;
  return e;
}
function mediosDe(eq) {
  const bases = baseDe(eq), m = {};
  for (const r of S.D.med) if (bases.includes(r.equipo)) {
    const x = (m[r.medio] ||= { solicitudes: 0, formalizados: 0, monto: 0 });
    x.solicitudes += +r.solicitudes; x.formalizados += +r.formalizados; x.monto += +r.monto;
  }
  return m;
}

// Jerarquía del detalle: CDN global se abre en zonas y Corporativo; cada zona, en sus sucursales
const ARBOL = () => ({ [TOTAL]: CANALES, [CDN]: ['Zona 1', 'Zona 2', CORP], 'Zona 1': ZONAS['Zona 1'], 'Zona 2': ZONAS['Zona 2'] });
const PLEGABLES = [CDN, 'Zona 1', 'Zona 2'];
const APROB = 'aprobados'; // columna Aprobados del embudo, que se abre en sus 4 estados
const btnPleg = (q) => `<button class="plegar" data-plegar="${esc(q)}" aria-expanded="${S.abiertos.has(q)}" title="${S.abiertos.has(q) ? 'Contraer' : 'Expandir'}">${S.abiertos.has(q) ? '▾' : '▸'}</button>`;

// cols: [{t, v: (eq) => valor para ordenar, h: (eq) => html, num}]; el orden se aplica entre hermanos
function tablaDet(id, cols, grupos = ['canales', 'cdn']) {
  const o = S.ord[id], arbol = ARBOL();
  const ordenar = (l) => (o ? [...l].sort((a, b) => {
    const va = cols[o.c].v(a), vb = cols[o.c].v(b);
    if (va == null) return 1; if (vb == null) return -1;
    return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * o.d;
  }) : l);
  const filas = (eq, nivel) => {
    const pleg = PLEGABLES.includes(eq), abierto = S.abiertos.has(eq);
    const cls = eq === TOTAL ? 'tot' : pleg ? 'subtot' : nivel > 1 ? 'sub' : '';
    let h = `<tr class="${cls}"><td style="padding-left:${8 + Math.max(nivel - 1, 0) * 18}px">${pleg
      ? `<button class="plegar" data-plegar="${esc(eq)}" aria-expanded="${abierto}" title="${abierto ? 'Contraer' : 'Expandir'}">${abierto ? '▾' : '▸'}</button>` : ''}<a href="#" data-ficha="${esc(eq)}">${esc(lbl(eq))}</a></td>
      ${cols.slice(1).map((c) => `<td class="${c.num === false ? '' : 'num'}">${c.h(eq)}</td>`).join('')}</tr>`;
    if (arbol[eq] && (!pleg || abierto)) h += ordenar(arbol[eq]).map((e) => filas(e, eq === TOTAL ? 0 : nivel + 1)).join('');
    return h;
  };
  return `<div class="tabla-wrap det-wrap"><table class="t tdet"><thead><tr>${cols.map((c, i) =>
    `<th class="${i && c.num !== false ? 'num' : ''} ${c.cls || ''}" data-ord="${id}:${i}" title="Ordenar">${c.t}<span class="ord">${o?.c === i ? (o.d > 0 ? '▲' : '▼') : '⇅'}</span></th>`).join('')}</tr></thead>
    <tbody>${grupos.includes('canales') ? `<tr class="grupo"><td colspan="${cols.length}">Canales</td></tr>${filas(TOTAL, 0)}` : ''}
    ${grupos.includes('cdn') ? `<tr class="grupo"><td colspan="${cols.length}">Centros de negocio</td></tr>${filas(CDN, 1)}` : ''}</tbody></table></div>`;
}

// Columnas de la tabla de colocación del mes (marcador y fichas de Total y CDN)
function colsColocacion() {
  const M = S.M, U = M.U, e = M.esperado;
  const proy = (eq) => (e ? U[eq].real / e : null);
  return [
    { t: '', v: lbl },
    { t: 'Meta mes', v: (q) => U[q].meta, h: (q) => fC(U[q].meta) },
    { t: 'Real acumulado', v: (q) => U[q].real, h: (q) => fC(U[q].real) },
    { t: '% alcance', v: (q) => U[q].cumpl, h: (q) => sem(U[q].cumpl, e) },
    { t: 'Rezago (−) / adelanto (+)', v: (q) => U[q].real - U[q].deberia, h: (q) => dif(U[q].real - U[q].deberia, fC) },
    { t: 'Proyección cierre', v: proy, h: (q) => fC(proy(q)) },
    { t: '% proyección', v: (q) => (U[q].meta ? proy(q) / U[q].meta : null), h: (q) => (U[q].meta ? sem(proy(q) / U[q].meta, 1) : '—') },
    { t: 'Créditos real / meta', v: (q) => U[q].creditos, h: (q) => `${fN(U[q].creditos)} / ${U[q].metaN ? fN(U[q].metaN) : '—'}` },
    { t: 'HC', v: hcDe, h: (q) => fN(hcDe(q)) },
    ...(S.MA ? [{ t: `vs ${nomAnt()} (mismo corte)`, v: (q) => vsAnt(q), h: (q) => `${fVs(vsAnt(q))}<small class="muted"> ${fM(S.MA.U[q]?.real)}</small>` }] : []),
  ];
}

function detalleMarcador() {
  const M = S.M, U = M.U, e = M.esperado;
  const proy = (eq) => (e ? U[eq].real / e : null);
  // 1. Colocación del mes
  const t1 = tablaDet('col', colsColocacion());
  // 2. Semana a semana
  const sems = Object.values(M.semanas);
  const espDe = (w) => { const t = M.cal.filter((d) => d.semana === w.semana && d.fecha <= M.hasta).reduce((a, d) => a + d.peso, 0); return w.dh ? t / w.dh : 0; };
  const celdaSem = (q, w) => {
    if (w.desde > M.hasta) return '—';
    const x = U[q].sem[w.semana] || { meta: 0, real: 0 }, p = x.meta ? x.real / x.meta : null, esp = espDe(w);
    return `<div>${fM(x.real)}</div>${sem(p, esp >= 1 ? 1 : esp)}`;
  };
  const t2 = tablaDet('sem', [
    { t: '', v: lbl },
    ...sems.map((w) => ({ t: `S${w.semana}<small>${rango(w)}</small>`, v: (q) => U[q].sem[w.semana]?.real ?? null, h: (q) => celdaSem(q, w) })),
    { t: 'Total mes', v: (q) => U[q].real, h: (q) => `<b>${fM(U[q].real)}</b>` },
    { t: '% alcance', v: (q) => U[q].cumpl, h: (q) => sem(U[q].cumpl, e) },
  ]);
  // 3. Embudo
  const E = {}; for (const [, l] of GRUPOS_DET()) for (const q of l) E[q] = embudoDe(q);
  const ref = (q) => (CANALES.includes(q) || q === TOTAL ? E[TOTAL] : E[CDN]);
  const pct = (q, k) => { const v = E[q][k], r = ref(q)[k]; return v == null ? '—' : `<span class="${[TOTAL, CDN].includes(q) || r == null ? '' : v >= r ? 'pos' : 'neg'}">${fP(v)}</span>`; };
  const t3 = tablaDet('emb', [
    { t: '', v: lbl },
    ...[['Solicitudes', 'solicitudes'], [`${btnPleg(APROB)}Aprobados`, 'aprobados', 'grupo'],
      ...(S.abiertos.has(APROB) ? [['Formalizado', 'formalizados', 'sub'], ['Aprobado sin formalizar', 'aprobados_sin_formalizar', 'sub'], ['Pre-análisis', 'pre_analisis', 'sub'], ['TUD', 'tud', 'sub']] : []),
      ['Rechazado', 'rechazados'], ['En análisis', 'en_analisis']].map(([t, k, cls]) => ({ t, cls, v: (q) => E[q][k], h: (q) => (cls === 'grupo' ? `<b>${fN(E[q][k])}</b>` : fN(E[q][k])) })),
    { t: '% aprobación', v: (q) => E[q].pAprob, h: (q) => pct(q, 'pAprob') },
    { t: '% formalización (s/ aprobados)', v: (q) => E[q].pForm, h: (q) => pct(q, 'pForm') },
  ]);
  const sinCanal = S.D.emb.filter((r) => r.equipo === SIN).reduce((a, r) => a + +r.solicitudes, 0);
  // 4. Medios de captación
  const colsMed = [TOTAL, ...CANALES, CDN];
  if (S.abiertos.has(CDN)) for (const z of ['Zona 1', 'Zona 2', CORP]) { colsMed.push(z); if (S.abiertos.has(z)) colsMed.push(...ZONAS[z]); }
  const MD = Object.fromEntries(colsMed.map((q) => [q, mediosDe(q)]));
  const met = S.medMet || 'formalizados';
  const valor = (q, m) => { const x = MD[q][m]; if (!x) return null; return met === 'conversion' ? (x.solicitudes ? x.formalizados / x.solicitudes : null) : x[met]; };
  const fmt = (v) => (v == null || v === 0 ? '—' : met === 'monto' ? fC(v) : met === 'conversion' ? fP(v) : fN(v));
  const o = S.ord.med;
  const medios = Object.keys(MD[TOTAL]).sort((a, b) => o ? ((o.c === 0 ? a.localeCompare(b) : (valor(colsMed[o.c - 1], a) ?? -1) - (valor(colsMed[o.c - 1], b) ?? -1)) * o.d)
    : (valor(TOTAL, b) ?? -1) - (valor(TOTAL, a) ?? -1));
  const t4 = `<div class="tabla-wrap det-wrap" style="max-height:520px"><table class="t tdet"><thead><tr>
    ${['Medio de captación', ...colsMed].map((q, i) => `<th class="${i ? 'num' : ''} ${CDNS.includes(q) ? 'sub' : ''}" data-ord="med:${i}" title="Ordenar">${i && PLEGABLES.includes(q)
      ? `<button class="plegar" data-plegar="${esc(q)}" aria-expanded="${S.abiertos.has(q)}" title="${S.abiertos.has(q) ? 'Contraer' : 'Expandir'}">${S.abiertos.has(q) ? '▾' : '▸'}</button>` : ''}${i ? esc(lbl(q)) : q}<span class="ord">${o?.c === i ? (o.d > 0 ? '▲' : '▼') : '⇅'}</span></th>`).join('')}</tr></thead>
    <tbody>${medios.map((m) => `<tr><td><b>${esc(m)}</b></td>${colsMed.map((q) => `<td class="num">${fmt(valor(q, m))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

  const cab = (n, t, extra = '') => `<div class="det-cab"><span class="det-n">${n}</span><h3>${t}</h3><span class="det-nota">${extra}</span></div>`;
  const todoAbierto = PLEGABLES.every((q) => S.abiertos.has(q));
  return `<details class="caja det" id="detMarcador" ${S.detAbierto ? 'open' : ''}><summary><b>Ver detalle: tablas por canal y zona, embudo y medios de captación</b></summary>
    <div class="det-plegar"><button class="btn lin mini" id="btnPlegarTodo">${todoAbierto ? '▴ Contraer CDN y zonas' : '▾ Expandir CDN y zonas'}</button>
      <span class="small muted">Use ▸ en CDN global y en cada zona para ver su detalle.</span></div>
    <section>${cab(1, 'Colocación del mes — meta vs real vs proyección', `Esperado al corte del mes: <b>${fP(e)}</b> · toque un nombre para abrir su ficha`)}${t1}
      <p class="small muted">HC: asesores con meta en el PPTO del mes, sin contar salidas. Corporativo suma al CDN global y a la zona de cada ejecutivo.</p></section>
    <section>${cab(2, 'Semana a semana — real vs meta de cada semana', `Semanas pasadas contra 100% · la semana en curso contra lo esperado al corte`)}${t2}
      <p class="small muted">Cada celda: colocación real de la semana y su % contra la meta de esa semana (meta del mes ÷ días hábiles del mes × días hábiles de la semana).</p></section>
    <section>${cab(3, 'Embudo del mes por canal y CDN', '% en verde/rojo: arriba o abajo de su referencia (CDN global para CDN y zonas; total para canales)')}${t3}
      <p class="small muted">Mes actual al corte. Solicitudes por estado desde la bitácora; formalizados desde la colocación.
      Aprobados = formalizado + aprobado sin formalizar + pre-análisis + TUD (use ▸ en Aprobados para ver el desglose). ${sinCanal ? `${fN(sinCanal)} solicitudes sin canal en la bitácora (web/bot) suman al total pero a ningún CDN ni canal.` : ''} El embudo de las zonas no incluye a Corporativo (sus solicitudes llegan sumadas por equipo).</p></section>
    <section>${cab(4, 'Medios de captación por canal y zona — mes', `<select id="selMet">${[['formalizados', 'Formalizados (#)'], ['solicitudes', 'Solicitudes (#)'], ['monto', 'Monto (C$)'], ['conversion', '% conversión']]
      .map(([k, t]) => `<option value="${k}" ${k === met ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}${t4}
      <p class="small muted">"SIN MEDIO": solicitudes sin medio registrado en Genesis.</p></section>
  </details>`;
}
function conectarDetalle(cont) {
  const d = cont.querySelector('#detMarcador'); if (d) d.ontoggle = () => (S.detAbierto = d.open);
  cont.querySelectorAll('[data-ord]').forEach((th) => (th.onclick = () => {
    const [id, c] = th.dataset.ord.split(':'), o = S.ord[id];
    S.ord[id] = o?.c === +c ? (o.d === -1 ? { c: +c, d: 1 } : null) : { c: +c, d: -1 };
    pintar();
  }));
  cont.querySelectorAll('[data-plegar]').forEach((b) => (b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation(); delete S.ord.med; delete S.ord.emb; const q = b.dataset.plegar;
    if (S.abiertos.has(q)) S.abiertos.delete(q); else { S.abiertos.add(q); if (q in ZONAS) S.abiertos.add(CDN); }
    pintar();
  }));
  const bt = cont.querySelector('#btnPlegarTodo');
  if (bt) bt.onclick = () => {
    delete S.ord.med; const ap = S.abiertos.has(APROB);
    S.abiertos = PLEGABLES.every((q) => S.abiertos.has(q)) ? new Set() : new Set(PLEGABLES); if (ap) S.abiertos.add(APROB); pintar();
  };
  const sm = cont.querySelector('#selMet'); if (sm) sm.onchange = (e) => { S.medMet = e.target.value; pintar(); };
}

const equiposAgenda = () => TARJETAS;
// Pasos de la reunión; cada número lleva a la pestaña donde se trabaja ese paso
const PASOS = [
  { n: 1, color: 'navy', quien: 'Gerencia — Marcador general', titulo: 'Apertura', vista: 'marcador',
    txt: 'Resultado global de colocación vs. meta y vs. lo esperado al corte. Máximo 3 mensajes (positivos o de alerta), sin entrar al detalle.' },
  { n: 2, color: 'verde', quien: 'Cada líder expone su ficha', titulo: 'Rendición por CDN y canal', vista: 'ficha',
    txt: '% de la semana y del mes · ¿cumplió el compromiso de la semana anterior? · cuánta gente de su equipo coloca todos los días, cada 2 y cada 3.' },
  { n: 3, color: 'naranja', quien: 'Cada líder', titulo: 'Hallazgos', vista: 'hallazgos',
    txt: 'Máximo 3: por qué se dio el resultado, no solo el número.' },
  { n: 4, color: 'cielo', quien: 'Cada líder', titulo: 'Compromiso y acciones', vista: 'compdia',
    txt: 'Monto y # de créditos que se compromete a colocar. Se revisan las acciones abiertas (las que no se cerraron pasan solas a la semana siguiente) y se agregan las nuevas con responsable, fecha e indicador.' },
  { n: 5, color: 'lima', quien: 'Gerencia', titulo: 'Cierre y validación', vista: 'numeros',
    txt: 'Cierre con los números del equipo: avance del mes contra la meta y contra el mes anterior, qué días y semanas rindieron más, y el foco para la semana que viene. Se puede ver por país, canal o ejecutivo. La validación de cada ficha (✓) se hace en la pestaña Fichas.' },
];

function pintarAgenda() {
  const M = S.M, eqs = equiposAgenda(), s = M.semanas[M.semAct];
  const estados = eqs.map((eq) => ({ eq, c: compromiso(eq, M.semAct) }));
  const faltan = estados.filter((x) => x.c?.monto == null);
  const acciones = [...eqs, ...CDNS].flatMap((eq) => accionesDe(eq));
  const vencidas = acciones.filter((a) => a.venc === 'vencida').length, porVencer = acciones.filter((a) => a.venc === 'por vencer').length;
  const nombreTab = Object.fromEntries(TABS.map(([k, t]) => [k, t]));

  $('vAgenda').innerHTML = `<div class="guia">
    <div class="guia-pasos">
      <h2>Guía de la reunión 4DX semanal</h2>
      <p class="guia-intro">10 min por CDN o canal + 10 min de cierre. No es leer números: es explicar el porqué del resultado y comprometerse con la semana.</p>
      ${PASOS.map((p) => `<div class="paso">
        <button class="paso-n ${p.color}" data-ir="${p.vista}" title="Ir a ${esc(nombreTab[p.vista])}" aria-label="Paso ${p.n}: ir a ${esc(nombreTab[p.vista])}">${p.n}</button>
        <div><div class="paso-quien">${esc(p.quien)}</div><h3>${esc(p.titulo)}</h3><p>${esc(p.txt)}</p>
          <a href="#" class="paso-ir" data-ir="${p.vista}">Ir a ${esc(nombreTab[p.vista])} →</a></div>
      </div>`).join('')}
    </div>
    <div class="guia-mascota"><img src="img/prestamito_meta.png?v=2" alt="Prestamito"><b>¡Apoyándote siempre!</b></div>
  </div>
  <div class="caja agenda-estado">
    <h3>Preparación · S${M.semAct} ${s ? `<span class="muted small">${fFecha(s.desde)} al ${fFecha(s.hasta)} · datos al ${fFecha(M.hasta)}</span>` : ''}</h3>
    ${faltan.length ? `<p class="agenda-alerta"><b>Faltan ${faltan.length} de ${eqs.length} compromisos:</b> ${faltan.map((x) => esc(nom(x.eq))).join(', ')}.</p>`
      : '<p class="agenda-alerta ok"><b>Todos los equipos cargaron su compromiso semanal.</b></p>'}
    <p class="small">${vencidas || porVencer ? `<b>Acciones que requieren atención:</b> ${vencidas} vencidas y ${porVencer} por vencer.` : '<span class="muted">No hay acciones vencidas ni por vencer.</span>'}</p>
    <div class="agenda-equipos">${estados.map(({ eq, c }) => `<a class="agenda-equipo ${c?.monto != null ? 'listo' : 'falta'}" href="#" data-ficha="${esc(eq)}">
      <span><b>${esc(nom(eq))}</b><small>${c?.monto != null ? `${fC(c.monto)} · ${fN(c.creditos)} créditos${c.validado ? ' · validado' : ''}` : 'Falta cargar compromiso'}</small></span>
      <span class="etq ${c?.monto != null ? 'ok' : 'warn'}">${c?.monto != null ? 'Listo' : 'Pendiente'}</span></a>`).join('')}</div>
  </div>`;
  $('vAgenda').querySelectorAll('[data-ir]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); S.vista = el.dataset.ir; pintar(); window.scrollTo(0, 0); }));
  $('vAgenda').querySelectorAll('[data-ficha]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); S.ficha = el.dataset.ficha; S.vista = 'ficha'; pintar(); }));
}

// Prestamito en cada pestaña, con un consejo según lo que se ve
const PRESTAMITO = {
  marcador: ['trofeo', '¡Así vamos! Verde va en camino, amarillo y rojo piden acción.'],
  ficha: ['estrategia', 'Explique el porqué del resultado, no solo el número.'],
  hallazgos: ['pensando', 'Máximo 3 hallazgos: ¿qué pasó y por qué?'],
  compdia: ['meta', 'Comprometa lo que de verdad va a formalizar hoy.'],
  seguimiento: ['saludando', 'Lo aprobado sin formalizar es el cierre del día: ¡a darle seguimiento!'],
  numeros: ['estrategia', '¿Quién coloca todos los días? La constancia gana el mes.'],
  cumplimiento: ['trofeo', 'Lo prometido es deuda: ¿cumplimos lo que comprometimos?'],
};
// Barra para volver a la agenda desde cualquier pestaña (y en qué paso de la reunión va)
function barraAgenda() {
  const el = $('volverAgenda'), pm = PRESTAMITO[S.vista];
  el.hidden = S.vista === 'agenda' || (esPais() && !pm);
  if (el.hidden) { el.innerHTML = ''; return; }
  const tip = pm ? `<div class="prest-tip"><img src="img/prestamito_${pm[0]}.png" alt=""><span>${esc(pm[1])}</span></div>` : '';
  if (esPais()) { el.innerHTML = tip; return; }
  const p = PASOS.find((x) => x.vista === S.vista), sig = p && PASOS.find((x) => x.n === p.n + 1);
  const nombreTab = Object.fromEntries(TABS.map(([k, t]) => [k, t]));
  el.innerHTML = `<button type="button" class="btn lin mini" data-volver="1">← Volver a la agenda</button>
    ${p ? `<span class="small muted">Paso <b>${p.n}</b> de ${PASOS.length} · ${esc(p.titulo)}</span>` : ''}
    ${sig ? `<button type="button" class="btn lin mini" data-sig="${sig.vista}">Paso ${sig.n}: ${esc(nombreTab[sig.vista])} →</button>` : ''}${tip}`;
  const ir = (v) => { S.vista = v; pintar(); window.scrollTo(0, 0); };
  const v = el.querySelector('[data-volver]'); if (v) v.onclick = () => ir('agenda');
  const b = el.querySelector('[data-sig]');
  if (b) b.onclick = () => ir(b.dataset.sig);
}

// Pestañas que se construirán después
const EN_CONSTRUCCION = {};
function pintarPendiente(v) {
  const [t, d] = EN_CONSTRUCCION[v];
  $('vPend').innerHTML = `<div class="caja en-construccion"><img src="img/prestamito_estrategia.png" alt=""><div><h2>${t}</h2><p>${d}</p><p class="muted small">Esta pestaña está en construcción.</p></div></div>`;
}

function tarjeta(eq, k) {
  const M = S.M, ss = S.semSel, c = compromiso(eq, ss), w = M.U[eq].sem[ss] || { real: 0, creditos: 0 };
  const sa = semanaAnterior(eq, ss === M.semAct ? M.semAnt : ss - 1), acc = accionesDe(eq, 3);
  return `<div class="tarjeta">
    <div class="cab"><h3 data-ficha="${esc(eq)}">${eq in ZONAS ? '<span class="etq">CDN</span> ' : ''}${esc(nom(eq))}</h3>${sem(k.cumpl, k.esperado)}</div>
    <div class="t-medida"><div class="et">Monto</div>
      <div class="real">${fM(k.real)} <small>de ${fM(k.meta)}</small></div>
      ${medidor(k.real, k.meta, k.deberia, k.esperado)}
      <div class="linea muted"><span>Debería ${fM(k.deberia)} (${fP(k.esperado, 0)})</span>${dif(k.dif, fM)}</div>
      ${k.porDia != null && k.falta && k.dhTrans ? `<div class="linea muted" title="Lo que falta ÷ días hábiles que quedan, contra lo colocado por día hábil hasta ahora${S.modo === 'semana' ? ' (en la semana)' : ''}"><span>Necesita ${fM(k.porDia)}/día · ritmo ${fM(k.real / k.dhTrans)}</span>${fAcel(k.real ? k.porDia / (k.real / k.dhTrans) - 1 : null)}</div>` : ''}
      ${S.modo !== 'semana' && S.MA ? `<div class="linea muted"><span>vs ${nomAnt()} (mismo corte: ${fM(S.MA.U[eq].real)})</span>${fVs(vsAnt(eq))}</div>` : ''}</div>
    <div class="t-medida"><div class="et">Volumen ${k.metaN ? sem(k.cumplN, k.esperado) : ''}</div>
      <div class="real">${fN(k.creditos)} <small>de ${k.metaN ? fN(k.metaN) : '—'} créditos</small></div>
      ${medidor(k.creditos, k.metaN, k.deberiaN, k.esperado)}
      ${k.metaN ? `<div class="linea muted"><span>Debería ${fN(k.deberiaN)}</span>${dif(k.difN, fN)}</div>` : ''}</div>
    ${eq in ZONAS ? (() => { const cp = corpPersonas().filter((p) => p.zona === eq);
      return `<div class="small muted">Corporativo: ${cp.length ? cp.map((p) => { const c = coberturaDe(p.nit, hoyManagua());
        return `${esc(p.nombre)} · ${fM(p.real)} (mes)${c ? ` · <span class="etq warn">cubre ${esc(c.sucursal)} hasta ${fFecha(c.hasta).slice(0, 5)}</span>` : ''}`; }).join('; ') : 'sin ejecutivo asignado'}</div>`; })() : ''}
    <div class="comp ${c?.monto != null ? '' : 'vacio'}">
      <div class="small"><b>Compromiso S${ss}</b>${c?.validado ? ' <span class="etq ok">validado</span>' : ''}</div>
      ${c?.monto != null ? `<div class="cifra">${fC(c.monto)}</div><div class="small">${fN(c.creditos)} créditos · logrado ${fM(w.real)} (${fP(c.monto ? w.real / c.monto : null, 0)}) · ${fN(w.creditos)} créditos</div>` : '<div class="small">Sin compromiso cargado</div>'}
    </div>
    ${sa ? `<details><summary>S${sa.semana}: ${sa.comp != null ? `compromiso ${fM(sa.comp)} · logró ${fM(sa.real)} · ${fP(sa.cumplComp, 0)}` : `logró ${fM(sa.real)} · sin compromiso`}</summary>
      <div class="small">Meta semanal ${fC(sa.meta)} · cumplimiento de la meta ${fP(sa.cumplMeta)}<br>Créditos: ${fN(sa.creditos)}${sa.compN != null ? ' de ' + fN(sa.compN) + ' comprometidos' : ''}</div></details>` : ''}
    <div><div class="small"><b>Acciones principales</b></div>
      ${acc.length ? `<ol>${acc.map((a) => `<li>${esc(a.texto)} ${a.meta != null ? `<span class="muted">· meta ${fN(a.meta)} · real ${fN(a.real)}</span>` : ''} ${etqVenc(a.venc)}</li>`).join('')}</ol>` : '<div class="small muted">Sin acciones registradas</div>'}
    </div>
  </div>`;
}

// ---- ritmo: lo que hace falta por día hábil para la meta del mes contra lo que se viene colocando por día hábil
const RITMO_ULT = 5; // días hábiles recientes para el "ritmo de los últimos días"
function ritmoDe(eq) {
  const M = S.M, x = M.U[eq], resta = M.dhMes - M.dhTrans;
  const hab = M.cal.filter((c) => c.peso > 0 && c.fecha <= M.hasta), ult = hab.slice(-RITMO_ULT);
  const pesoUlt = ult.reduce((a, c) => a + c.peso, 0), realUlt = ult.reduce((a, c) => a + (x.dias[c.fecha]?.real || 0), 0);
  const faltaN = Math.max(x.metaN - x.creditos, 0);
  const r = {
    falta: x.falta, faltaN, resta,
    nec: resta > 0 ? x.falta / resta : null, necN: resta > 0 && x.metaN ? faltaN / resta : null,
    ritmo: M.dhTrans ? x.real / M.dhTrans : null, ritmoN: M.dhTrans ? x.creditos / M.dhTrans : null,
    ult: pesoUlt ? realUlt / pesoUlt : null, diasUlt: ult.length,
  };
  r.acel = r.nec != null && r.ritmo ? r.nec / r.ritmo - 1 : null;  // cuánto más rápido que el ritmo del mes
  return r;
}
// Color: verde si el ritmo actual alcanza; amarillo hasta 15% más rápido; rojo si hay que acelerar más
const fAcel = (a) => (a == null ? '<span class="muted">—</span>'
  : `<span class="etq ${a <= 0 ? 'ok' : a <= 0.15 ? 'warn' : 'bad'}">${a > 0 ? '+' : '−'}${fP(Math.abs(a), 0)}</span>`);
function cajaRitmo() {
  const M = S.M, T = ritmoDe(TOTAL);
  if (M.mesCerrado || !(T.resta > 0)) return '';
  const orden = [['Canales'], ...CANALES, ['Centros de negocio · Zona 1'], ...ZONAS['Zona 1'], 'Zona 1', ['Centros de negocio · Zona 2'], ...ZONAS['Zona 2'], 'Zona 2',
    ['Corporativo y consolidados'], CORP, CDN, TOTAL];
  const filas = orden.map((it) => {
    if (Array.isArray(it)) return `<tr class="zona"><td colspan="6">${esc(it[0])}</td></tr>`;
    const x = M.U[it];
    if (!x || !(x.meta || x.real)) return '';
    const r = ritmoDe(it), hoja = esHoja(it);
    return `<tr class="${it === TOTAL ? 'tot' : hoja ? '' : 'sub'}"><td data-et="Equipo"><a href="#" data-ficha="${esc(it)}">${esc(lbl(it))}</a></td>
      <td class="num" data-et="Falta para la meta">${x.meta ? (r.falta ? fC(r.falta) : '<span class="pos">meta cumplida</span>') : '—'}${r.faltaN ? ` <span class="muted small">· ${fN(r.faltaN)} cr.</span>` : ''}</td>
      <td class="num" data-et="Necesita por día hábil"><b>${r.nec != null && x.meta ? fC(r.nec) : '—'}</b>${r.necN ? ` <span class="muted small">· ${fN1(r.necN)} cr.</span>` : ''}</td>
      <td class="num" data-et="Ritmo del mes por día">${fC(r.ritmo)}${r.ritmoN ? ` <span class="muted small">· ${fN1(r.ritmoN)} cr.</span>` : ''}</td>
      <td class="num" data-et="Últimos ${RITMO_ULT} días hábiles">${fC(r.ult)}</td>
      <td class="num" data-et="Hay que acelerar">${x.meta && r.falta ? fAcel(r.acel) : '<span class="muted">—</span>'}</td></tr>`;
  }).join('');
  return `<div class="caja" id="mcRitmo"><div class="fm-cab"><h3>¿Cuánto falta por día hábil?</h3>
      <div class="der"><span class="small muted">Quedan <b>${fN1(T.resta)}</b> días hábiles del mes (datos al ${fFecha(M.hasta)})</span>
      <button type="button" class="btn lin mini" data-foto="mcRitmo" data-html2canvas-ignore title="Descargar como imagen">📷 Foto</button></div></div>
    <div class="cat-tiles">
      <div class="cat-t"><b>${fM(T.falta)}</b><span>Falta para la meta del país</span></div>
      <div class="cat-t info"><b>${fM(T.nec)}</b><span>Necesitamos por día hábil${T.necN ? ` · ${fN(T.necN)} créditos` : ''}</span></div>
      <div class="cat-t"><b>${fM(T.ritmo)}</b><span>Ritmo del mes por día hábil</span></div>
      <div class="cat-t ${T.acel == null ? '' : T.acel <= 0 ? 'ok' : T.acel <= 0.15 ? 'warn' : 'bad'}"><b>${T.acel == null ? '—' : (T.acel > 0 ? '+' : '−') + fP(Math.abs(T.acel), 0)}</b><span>${T.acel > 0 ? 'Hay que colocar más rápido que el ritmo del mes' : 'El ritmo del mes alcanza para la meta'}</span></div>
    </div>
    <div class="tabla-wrap"><table class="t resp fm tdia"><thead><tr><th>Equipo</th><th class="num">Falta para la meta</th><th class="num">Necesita por día hábil</th>
      <th class="num">Ritmo del mes por día</th><th class="num">Últimos ${RITMO_ULT} días hábiles</th><th class="num">Hay que acelerar</th></tr></thead><tbody>${filas}</tbody></table></div>
    <p class="small muted">Necesita por día = lo que falta para la meta del mes ÷ días hábiles que quedan. Ritmo del mes = lo colocado ÷ días hábiles transcurridos (el sábado cuenta medio día).
      Últimos ${RITMO_ULT} días: lo colocado por día hábil en los ${RITMO_ULT} días hábiles más recientes con datos, para ver si se está acelerando o frenando.
      Hay que acelerar = cuánto más rápido que el ritmo del mes hay que colocar: <span class="etq ok">verde</span> el ritmo alcanza · <span class="etq warn">amarillo</span> hasta 15% más · <span class="etq bad">rojo</span> más de 15%.</p></div>`;
}

function tablaResumen(eqs) {
  const M = S.M;
  const filas = eqs.filter((e) => M.U[e] && (M.U[e].meta || M.U[e].real)).map((e) => {
    const x = M.U[e];
    return `<tr class="${e === TOTAL ? 'total' : ''}"><td data-et="Equipo"><a href="#" data-ficha="${esc(e)}">${esc(e)}</a></td>
      <td class="num" data-et="Meta">${fC(x.meta)}</td><td class="num" data-et="Real">${fC(x.real)}</td>
      <td class="num" data-et="% mes">${sem(x.cumpl, M.esperado)}</td><td class="num" data-et="Debería llevar">${fC(x.deberia)}</td>
      <td class="num" data-et="% a la fecha">${fP(x.cumplFecha)}</td><td class="num" data-et="Créditos">${fN(x.creditos)}</td>
      <td class="num" data-et="Meta #">${x.metaN ? fN(x.metaN) : '—'}</td><td class="num" data-et="% #">${x.metaN ? sem(x.cumplN, M.esperado) : '—'}</td>
      <td class="num" data-et="Falta">${fC(x.falta)}</td><td class="num" data-et="Por día hábil">${fC(x.pendDiario)}</td></tr>`;
  }).join('');
  return `<div class="tabla-wrap"><table class="t resp"><thead><tr><th>Equipo</th><th class="num">Meta</th><th class="num">Real</th><th class="num">% mes</th>
    <th class="num">Debería llevar</th><th class="num">% a la fecha</th><th class="num">Créditos</th><th class="num">Meta #</th><th class="num">% #</th>
    <th class="num">Falta</th><th class="num">Por día hábil</th></tr></thead><tbody>${filas}</tbody></table></div>`;
}

// ------------------------------------------------------------------ ficha por equipo
function pintarFicha() {
  const M = S.M, eq = S.ficha, x = M.U[eq];
  let h = `${navEquipo(eq)}
    ${bandaFicha(eq)}
    <div class="kpis">
      <div class="kpi"><div class="et">Real del mes</div><div class="cifra">${fM(x.real)}</div><div class="small">de ${fC(x.meta)} · ${sem(x.cumpl, M.esperado)}</div></div>
      <div class="kpi"><div class="et">Debería llevar (${fP(M.esperado, 0)})</div><div class="cifra">${fM(x.deberia)}</div><div class="small">a la fecha ${semF(x)}</div></div>
      <div class="kpi"><div class="et">Créditos</div><div class="cifra">${fN(x.creditos)}</div><div class="small">de ${x.metaN ? fN(x.metaN) : '—'} · debería ${fN(x.deberiaN)}</div></div>
      <div class="kpi"><div class="et">Falta para la meta</div><div class="cifra">${fM(x.falta)}</div><div class="small">${fC(x.pendDiario)} por día hábil</div></div>
      <div class="kpi"><div class="et">Ticket promedio</div><div class="cifra">${fC(x.ticket)}</div></div>
    </div>
    <div class="dos"><div>${cajaCompromiso(eq)}</div><div>${cajaSemanas(eq)}</div></div>
    ${cajaMciSemana(eq)}
    ${eq.startsWith('Zona') ? `<div class="caja"><h3>CDN de ${esc(eq)}</h3>${tablaResumen(CDNS.filter((e) => zonaDe(e) === eq))}</div>` : ''}
    ${[TOTAL, CDN].includes(eq) ? `<div class="caja"><h3>Equipos</h3><p class="small muted">Use ▸ en CDN global y en cada zona para ver su detalle.</p>${tablaDet('fic', colsColocacion(), eq === CDN ? ['cdn'] : ['canales', 'cdn'])}</div>` : ''}
    <div class="dos"><div>${cajaEmbudo(eq)}</div><div>${cajaMedios(eq)}</div></div>
    ${cajaAsesores(eq)}`;
  $('vFicha').innerHTML = h;
  $('selFicha').onchange = (e) => { S.ficha = e.target.value; pintar(); };
  $('vFicha').querySelectorAll('[data-ficha]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); S.ficha = el.dataset.ficha; pintar(); }));
  conectarCompromiso(eq); conectarDetalle($('vFicha')); conectarBanda(eq);
  const sm = $('selMedio'); if (sm) sm.onchange = (e) => { S.medio = e.target.value; pintar(); };
}

// ------------------------------------------------------------------ ficha: banda del equipo y MCI semanal
const tipoEq = (e) => (CANALES.includes(e) ? 'Canal' : CDNS.includes(e) ? 'CDN' : e in ZONAS ? 'Zona' : e === CORP ? 'Corporativo'
  : e === CDN ? 'CDN global' : e === TOTAL ? 'País' : '');
const fN1 = (v) => (v == null || !isFinite(v) ? '—' : (Math.round(v * 10) / 10).toLocaleString('es-NI'));
// Ranking (como el tablero 4DX de referencia): CDN contra CDN, zona contra zona, y los canales con el CDN global
const PARES = [CDNS, Object.keys(ZONAS), [CDN, ...CANALES]];
const paresDe = (e) => PARES.find((p) => p.includes(e)) || null;
function rankDe(eq, valor) {
  const p = paresDe(eq); if (!p || p.length < 2) return null;
  const l = p.map((e) => valor(e)), mio = valor(eq);
  if (mio == null || !isFinite(mio)) return null;
  const v = l.filter((x) => x != null && isFinite(x));
  return { pos: 1 + v.filter((x) => x > mio + 1e-12).length, de: v.length };
}
// Una semana de un equipo: meta, real y créditos, meta de créditos (meta del mes × días hábiles de la semana) y lo esperado al corte
function semanaDe(eq, s) {
  const M = S.M, x = M.U[eq], w = x.sem[s] || { meta: 0, real: 0, creditos: 0 }, sm = M.semanas[s];
  const dhT = M.cal.filter((d) => d.semana === s && d.fecha <= M.hasta).reduce((a, d) => a + d.peso, 0);
  return { ...w, metaN: M.dhMes && sm ? (x.metaN * sm.dh) / M.dhMes : 0, esperado: sm?.dh ? dhT / sm.dh : 0, sm };
}
// Compromiso de la semana armado con el compromiso del día: suma de cada día hábil de la semana de los equipos que lo cargan.
// real / realN: lo colocado solo en esos equipos y días (mismo criterio que "Semana: real de lo comprometido" del compromiso del día)
function compDiaSemana(eq, s) {
  const M = S.M, dias = new Set(M.cal.filter((c) => c.semana === s && c.peso > 0).map((c) => c.fecha)), eqs = hojas(eq);
  let monto = 0, creditos = 0, n = 0, conN = 0, real = 0, realN = 0;
  for (const r of S.D.compDia) if (dias.has(r.fecha) && eqs.includes(r.equipo) && r.monto != null) {
    const d = r.fecha <= M.hasta ? M.U[r.equipo]?.dias[r.fecha] : null;
    monto += +r.monto; real += d?.real || 0; n++;
    if (r.creditos != null) { creditos += +r.creditos; realN += d?.creditos || 0; conN++; }
  }
  return n ? { monto, creditos: conN ? creditos : null, real, realN, n, de: dias.size * eqs.length, dias: dias.size, eqs: eqs.length } : null;
}

function bandaFicha(eq) {
  const M = S.M, x = M.U[eq], ss = M.semAct, c = compromiso(eq, ss), propio = ![TOTAL, CDN].includes(eq);
  let valid = '';
  if (propio && c?.monto != null) valid = `<span class="fb-chip ${c.validado ? 'ok' : ''}">${c.validado ? '✓ Validada' : 'Sin validar'}</span>
    ${esGerencia() ? `<button type="button" class="fb-validar" id="btnValidarFicha">${c.validado ? 'Quitar validación' : '✓ Validar ficha'}</button>` : ''}`;
  else if (propio) valid = `<span class="fb-chip" title="Se valida el compromiso semanal que carga el equipo">Sin compromiso S${ss}</span>`;
  const grupo = paresDe(eq) === CDNS ? 'los CDN' : eq in ZONAS ? 'las zonas' : 'los canales y el CDN global';
  const rk = (t, r) => {
    if (!r) return '';
    const ico = ['🥇', '🥈', '🥉'][r.pos - 1] || (r.pos === r.de ? '🔻' : '');
    return `<span class="fb-rank" title="Posición entre ${grupo} (${r.de})">${ico ? `<span aria-hidden="true">${ico}</span> ` : ''}${r.pos}° de ${r.de} · ${t}</span>`;
  };
  const ranks = paresDe(eq) ? [
    rk('alcance del mes', rankDe(eq, (e) => M.U[e].cumpl)),
    rk('semana', rankDe(eq, (e) => { const w = M.U[e].sem[ss]; return w?.meta ? w.real / w.meta : null; })),
    rk('aprobación', rankDe(eq, (e) => embudoDe(e).pAprob)),
    rk('formalización', rankDe(eq, (e) => embudoDe(e).pForm)),
  ].join('') : '';
  const ant = S.MA?.U[eq];
  const vs = ant?.real ? `<span class="fb-chip" title="${esc(nomAnt())} hasta el ${fFecha(S.MA.corte)}">vs ${nomAnt()} al mismo corte: ${fC(ant.real)} → ${fC(x.real)} · ${fVs(vsAnt(eq))}</span>` : '';
  return `<div class="fb fb-${semaforo(x.cumpl, M.esperado)}">
    <div class="fb-fila"><h2>${esc(nom(eq))}</h2>
      ${tipoEq(eq) ? `<span class="fb-chip">${tipoEq(eq)}</span>` : ''}
      <span class="fb-chip" title="Asesores activos con meta en el PPTO">HC ${fN(hcDe(eq))}</span>
      <span class="fb-chip">Ticket prom. ${fC(x.ticket)}</span>
      <span class="fb-chip" title="Lo que falta para la meta del mes ÷ días hábiles que quedan">Meta diaria necesaria ${fC(x.pendDiario)}</span>
      ${valid}</div>
    ${ranks || vs ? `<div class="fb-fila">${ranks}${vs}</div>` : ''}
  </div>`;
}

function cajaMciSemana(eq) {
  const M = S.M, x = M.U[eq], ss = M.semAct, w = semanaDe(eq, ss), cd = compDiaSemana(eq, ss), e = M.esperado;
  const resta = M.dhMes - M.dhTrans, faltaN = Math.max(x.metaN - x.creditos, 0);
  const filas = [
    { t: 'Colocación (C$)', f: fC, fs: fC, meta: w.meta, real: w.real, comp: cd?.monto ?? null, rc: cd?.real ?? 0, metaMes: x.meta, acum: x.real, deb: x.deberia, falta: x.falta, porDia: x.pendDiario },
    { t: '# Créditos colocados', f: fN, fs: fN1, meta: w.metaN, real: w.creditos, comp: cd?.creditos ?? null, rc: cd?.realN ?? 0, metaMes: x.metaN, acum: x.creditos, deb: x.deberiaN, falta: faltaN, porDia: resta > 0 ? faltaN / resta : null },
  ].map((r) => `<tr><td data-et="Indicador">${r.t}</td>
      <td class="num" data-et="Meta sem.">${r.meta ? r.fs(r.meta) : '—'}</td>
      <td class="num" data-et="Real sem.">${r.f(r.real)}</td>
      <td class="num" data-et="% cumpl. sem.">${r.meta ? sem(r.real / r.meta, w.esperado) : '—'}</td>
      <td class="num c" data-et="Compromiso">${r.comp != null ? r.f(r.comp) : '—'}</td>
      <td class="num c" data-et="% compromiso">${r.comp ? sem(r.rc / r.comp, w.esperado) : '—'}</td>
      <td class="num" data-et="Falta p/ compromiso">${r.comp == null ? '—' : r.rc >= r.comp ? '<span class="pos">✓ cumplido</span>' : r.f(r.comp - r.rc)}</td>
      <td class="num" data-et="Falta sem.">${!r.meta ? '—' : r.real >= r.meta ? '<span class="pos">✓ cumplida</span>' : r.fs(r.meta - r.real)}</td>
      <td class="num" data-et="Meta mes">${r.metaMes ? r.f(r.metaMes) : '—'}</td>
      <td class="num" data-et="Acum. mes">${r.f(r.acum)}</td>
      <td class="num" data-et="% alcance mes">${r.metaMes ? sem(r.acum / r.metaMes, e) : '—'}</td>
      <td class="num" data-et="Proyec. cierre">${e ? `${r.f(r.acum / e)}${r.metaMes ? ` <span class="muted small">(${fP(r.acum / e / r.metaMes, 0)})</span>` : ''}` : '—'}</td>
      <td class="num" data-et="Falta mes">${r.metaMes ? r.f(r.falta) : '—'}</td></tr>`).join('');
  const sa = M.semAnt >= 1 && M.semAnt !== ss ? M.semAnt : null, wa = sa ? semanaDe(eq, sa) : null, ca = sa ? compDiaSemana(eq, sa) : null;
  const cs = compromisoDe(eq, ss);
  return `<div class="caja" id="mciSem">
    <div class="fm-cab"><h3>MCI — meta semanal (foco) y control mensual <span class="muted small">S${ss} · ${rango(w.sm)}</span></h3>
      <div class="der"><span>Debería llevar: semana <b>${fP(w.esperado)}</b> (${fM(w.meta * w.esperado)}) · mes <b>${fP(e)}</b> (${fM(x.deberia)} · ${fN(x.deberiaN)} créditos)</span>
        <button type="button" class="btn lin mini" data-foto="mciSem" data-html2canvas-ignore title="Descargar esta tabla como imagen">📷 Foto</button></div></div>
    <div class="tabla-wrap"><table class="t resp fm"><thead><tr><th>Indicador</th><th class="num">Meta sem.</th><th class="num">Real sem.</th><th class="num">% cumpl. sem.</th>
      <th class="num c" title="Suma del compromiso del día de cada día hábil de la semana">Compromiso Σ días</th><th class="num c">% compromiso</th><th class="num">Falta p/ compromiso</th>
      <th class="num">Falta sem.</th><th class="num">Meta mes</th><th class="num">Acum. mes</th><th class="num">% alcance mes</th>
      <th class="num">Proyec. cierre</th><th class="num">Falta mes</th></tr></thead><tbody>${filas}</tbody></table></div>
    <p class="small muted">Compromiso = suma del compromiso del día de la S${ss}${cd ? `: ${cd.n} de ${cd.de} cargados (${cd.eqs > 1 ? `${cd.eqs} equipos × ` : ''}${cd.dias} días hábiles)` : ': todavía no se ha cargado ninguno'}.
      Sale de lo que cada equipo carga en la pestaña <a href="#" data-vista="compdia">Compromiso</a>. El % y lo que falta del compromiso cuentan solo lo colocado por los equipos en los días que se comprometieron.${cs?.monto != null ? ` Compromiso semanal declarado: ${fC(cs.monto)}${cd ? ` (${cd.monto >= cs.monto ? 'los días suman ' + fC(cd.monto - cs.monto) + ' más' : 'faltan ' + fC(cs.monto - cd.monto) + ' en los días'})` : ''}.` : ''}
      Los % de la semana se pintan contra lo esperado al corte de la semana; el % de alcance, contra lo esperado del mes.</p>
    ${sa ? `<div class="fm-ant"><b>Semana anterior (S${sa} · ${rango(wa.sm)})</b>
      ${ca ? `<span>Compromiso ${fC(ca.monto)} · real ${fC(ca.real)}</span> ${sem(ca.monto ? ca.real / ca.monto : null, 1)} <span>${ca.real >= ca.monto ? '✔ cumplió' : '✘ no cumplió'}</span>
        ${ca.eqs > 1 ? `<span class="muted small">(real de los equipos y días comprometidos; real de la semana ${fC(wa.real)})</span>` : ''}` : `<span class="muted">No se registró compromiso · real ${fC(wa.real)}</span>`}
      ${wa.meta ? `<span>· meta ${fC(wa.meta)}</span> ${sem(wa.real / wa.meta, 1)} <span>de la meta</span>` : ''}</div>` : ''}
  </div>`;
}

async function validarCompromiso(eq) {
  const M = S.M, c = compromiso(eq, M.semAct);
  if (!c) return;
  try {
    ok(await sb.from('tc_compromisos_semana').update({ validado: !c.validado }).match({ mes: S.D.mes, semana: M.semAct, equipo: eq }));
    toast(c.validado ? 'Validación quitada' : 'Compromiso validado'); await cargar();
  } catch (err) { toast('Error: ' + errMsg(err), 5000); }
}

// Foto: descarga la caja como PNG (html2canvas se carga solo cuando se usa)
async function foto(id, nombre) {
  try {
    if (!window.html2canvas) await new Promise((listo, mal) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
      s.onload = listo; s.onerror = () => mal(new Error('no se pudo cargar el generador de imágenes')); document.head.appendChild(s);
    });
    const el = $(id), ancho = Math.max(el.scrollWidth, ...[...el.querySelectorAll('table')].map((t) => t.scrollWidth + 40));
    const c = await window.html2canvas(el, { backgroundColor: getComputedStyle(document.body).backgroundColor, scale: 2, windowWidth: ancho + 100,
      onclone: (doc) => { const k = doc.getElementById(id); k.style.width = ancho + 'px'; k.querySelectorAll('.tabla-wrap').forEach((w) => { w.style.overflow = 'visible'; w.style.maxHeight = 'none'; }); } });
    const archivo = 'Tablero_' + nombre.replace(/[^\wáéíóúñÁÉÍÓÚÑ.\-]+/g, '_') + '.png';
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const file = new File([blob], archivo, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) { await navigator.share({ files: [file], title: 'Tablero Comercial Nicaragua' }); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = archivo; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
    toast('Imagen descargada: lista para WhatsApp');
  } catch (err) { if (err?.name !== 'AbortError') toast('No se pudo tomar la foto: ' + errMsg(err), 5000); }
}

function conectarBanda(eq) {
  $('vFicha').querySelectorAll('[data-vista]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); S.vista = el.dataset.vista; pintar(); }));
  const b = $('btnValidarFicha'); if (b) b.onclick = () => validarCompromiso(eq);
  $('vFicha').querySelectorAll('[data-foto]').forEach((el) => (el.onclick = () => foto(el.dataset.foto, `MCI_${eq}_S${S.M.semAct}_${S.M.hasta}`)));
}

const equiposDe = (eq) => {
  if (eq === TOTAL) return null;
  if (eq === CDN) return CDNS;
  if (eq in ZONAS) return CDNS.filter((e) => zonaDe(e) === eq);
  return [eq];
};
// equipos base que suman a esta unidad (para embudo, medios y asesores)
const baseDe = (eq) => {
  const todos = [...CDNS, CORP, ...CANALES, SIN];
  return todos.filter((b) => S.M.grupos(b).includes(eq));
};

function cajaCompromiso(eq) {
  if (eq === CDN || eq === TOTAL) {
    const M = S.M, s = M.semanas[M.semAct], t = eq === CDN ? compromisoDe(CDN, M.semAct) : sumaCompromisos(M.semAct);
    const de = (eq === CDN ? subCdn() : TARJETAS).map(nom);
    return `<div class="caja"><h3>Compromiso semana S${M.semAct} <span class="muted small">${s ? fFecha(s.desde) + ' al ' + fFecha(s.hasta) : ''}</span></h3>
      <p class="small muted">Meta de la semana: ${fC(M.U[eq].sem[M.semAct]?.meta || 0)}. Este compromiso es la suma de: ${de.join(', ')}.</p>
      <div class="kpi"><div class="et">Suma de compromisos</div><div class="cifra">${t?.monto ? fC(t.monto) : '—'}</div>
      <div class="small">${t?.monto ? fN(t.creditos) + ' créditos' : ''} ${t && t.n < t.de ? `<span class="etq warn">incompleto · ${t.n} de ${t.de}</span>` : ''}</div></div>
      <ul class="small">${de.map((e) => { const c = compromiso(e, M.semAct); return `<li>${esc(e)}: ${c?.monto != null ? fC(c.monto) + ' · ' + fN(c.creditos) + ' créditos' + (c.validado ? ' ✓' : '') : '<span class="muted">sin cargar</span>'}</li>`; }).join('')}</ul></div>`;
  }
  const M = S.M, c = compromiso(eq, M.semAct) || {}, ed = puedeEditar(eq) && !M.mesCerrado;
  const s = M.semanas[M.semAct], metaSem = M.U[eq].sem[M.semAct]?.meta || 0;
  const control = eq in ZONAS ? sumaCdnDeZona(eq, M.semAct) : null;
  const dis = ed ? '' : 'disabled';
  return `<div class="caja"><h3>Compromiso semana S${M.semAct} <span class="muted small">${s ? fFecha(s.desde) + ' al ' + fFecha(s.hasta) : ''}</span></h3>
    <p class="small muted">Meta de la semana: ${fC(metaSem)} (${s?.dh ?? 0} días hábiles)</p>
    <form id="fComp" class="form-grid">
      <label>Compromiso C$<input id="cMonto" type="number" min="0" step="100" value="${c.monto ?? ''}" ${dis}></label>
      <label># de créditos<input id="cCred" type="number" min="0" step="1" value="${c.creditos ?? ''}" ${dis}></label>
      <p class="ancho2 small muted" style="margin:0">Los hallazgos de la semana se escriben en la pestaña <a href="#" data-vista="hallazgos">Hallazgos</a>.</p>
      <div class="ancho2 fila">${ed ? '<button class="btn">Guardar compromiso</button>' : ''}
        ${c.validado ? '<span class="etq ok">Validado por Gerencia</span>' : c.monto != null ? '<span class="etq">Sin validar</span>' : ''}
        ${esGerencia() && c.monto != null ? `<button type="button" class="btn lin" id="btnValidar">${c.validado ? 'Quitar validación' : 'Validar'}</button>` : ''}</div>
    </form>
    ${control ? `<p class="small muted">Control: compromisos de sus CDN suman ${fC(control.monto)} · ${fN(control.creditos)} créditos (${control.n} de ${control.de} cargados)</p>` : ''}
    ${eq === TOTAL ? (() => { const t = sumaCompromisos(M.semAct); return `<p class="small">Suma de compromisos (zonas + canales): <b>${fC(t.monto)}</b> · ${fN(t.creditos)} créditos ${t.n < t.de ? `<span class="etq warn">incompleto · ${t.n} de ${t.de}</span>` : ''}</p>`; })() : ''}
  </div>`;
}

function conectarCompromiso(eq) {
  const f = $('fComp'); if (!f) return;
  const M = S.M;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const val = (id) => ($(id).value === '' ? null : +$(id).value);
    try {
      ok(await sb.from('tc_compromisos_semana').upsert({ mes: S.D.mes, semana: M.semAct, equipo: eq, monto: val('cMonto'), creditos: val('cCred') }));
      toast('Compromiso guardado'); await cargar();
    } catch (err) { toast('No se guardó: ' + errMsg(err), 5000); }
  };
  const bv = $('btnValidar');
  if (bv) bv.onclick = () => validarCompromiso(eq);
}

// ------------------------------------------------------------------ compromiso del día
// Equipos que cargan compromiso diario dentro de una unidad (CDN, Corporativo, canales)
function hojas(eq) {
  const todas = [...CDNS, CORP, ...CANALES];
  if (todas.includes(eq)) return [eq];
  if (eq === TOTAL) return todas;
  if (eq === CDN) return [...CDNS, CORP];
  if (eq in ZONAS) return CDNS.filter((e) => zonaDe(e) === eq);
  return [eq];
}

// ------------------------------------------------------------------ pestaña Compromiso del día
// Cada líder pone cuánto va a formalizar cada día; se guarda solo. Zonas, CDN global y total suman a sus equipos.
const NDIA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const cdDe = (f, e) => S.D.compDia.find((r) => r.fecha === f && r.equipo === e);
function sumaDia(f, eq) {
  const hs = hojas(eq); let monto = 0, creditos = 0, n = 0;
  for (const h of hs) { const r = cdDe(f, h); if (r?.monto != null) { monto += +r.monto; creditos += +(r.creditos || 0); n++; } }
  return { monto, creditos, n, de: hs.length };
}
// real solo de los equipos que se comprometieron ese día (compara peras con peras)
const realComp = (f, eq) => (f > S.M.hasta ? null : hojas(eq).filter((h) => cdDe(f, h)?.monto != null).reduce((a, h) => a + (S.M.U[h]?.dias[f]?.real || 0), 0));
const esHoja = (e) => hojas(e).length === 1 && hojas(e)[0] === e;
const soloNum = (v) => { const d = String(v ?? '').replace(/\D/g, ''); return d === '' ? null : +d; };
const ddmm = (f) => f.slice(8, 10) + '-' + f.slice(5, 7);

function pintarCompdia() {
  const M = S.M, hoy = hoyManagua(), hab = M.cal.filter((c) => c.peso > 0).map((c) => c.fecha);
  if (!hab.includes(S.dia)) S.dia = hab.find((x) => x >= hoy) || hab[hab.length - 1];
  const f = S.dia, peso = M.cal.find((c) => c.fecha === f)?.peso ?? 0, pasado = f < hoy;
  if (!S.nombres) {
    S.nombres = {};
    sb.from('tc_perfiles').select('id,nombre').then((r) => { for (const p of r.data || []) S.nombres[p.id] = p.nombre; if (S.vista === 'compdia') pintar(); });
  }
  const metaDia = (e) => M.U[e]?.dias[f]?.meta ?? null;
  const orden = [['Canales'], ...CANALES, ['Centros de negocio · Zona 1'], ...ZONAS['Zona 1'], 'Zona 1', ['Centros de negocio · Zona 2'], ...ZONAS['Zona 2'], 'Zona 2',
    ['Corporativo y consolidados'], CORP, CDN, TOTAL];
  const filas = orden.map((it) => {
    if (Array.isArray(it)) return `<tr class="zona"><td colspan="9">${esc(it[0])}</td></tr>`;
    const hoja = esHoja(it), s = sumaDia(f, it), r = cdDe(f, it) || {}, md = metaDia(it);
    const ed = hoja && puedeEditarDia(it) && (!pasado || esGerencia());
    const rd = f <= M.hasta ? M.U[it]?.dias[f]?.real || 0 : null, rc = s.n ? realComp(f, it) : null;
    const cM = hoja ? (ed ? `<input class="cd-in" data-c="monto" inputmode="numeric" placeholder="C$" value="${r.monto != null ? fN(r.monto) : ''}" aria-label="Compromiso C$ ${esc(nom(it))}">`
      : r.monto != null ? fC(r.monto) : '<span class="muted">sin compromiso</span>') : `<b>${s.n ? fC(s.monto) : '—'}</b> <span class="muted small">${s.n}/${s.de}</span>`;
    const cN = hoja ? (ed ? `<input class="cd-in q" data-c="creditos" inputmode="numeric" placeholder="#" value="${r.creditos != null ? fN(r.creditos) : ''}" aria-label="# créditos ${esc(nom(it))}">`
      : r.creditos != null ? fN(r.creditos) : '—') : s.creditos ? `<b>${fN(s.creditos)}</b>` : '—';
    const cC = hoja ? (ed ? `<input class="cd-com" data-c="comentario" maxlength="200" placeholder="¿De dónde sale? (clientes, aprobados, citas…)" value="${esc(r.comentario)}" aria-label="Comentario ${esc(nom(it))}">`
      : `<span class="small">${esc(r.comentario)}</span>`) : '';
    const quien = hoja && r.actualizado_por && S.nombres?.[r.actualizado_por] ? `<span class="small muted" title="Último cambio">${esc(S.nombres[r.actualizado_por])}</span>` : '';
    return `<tr class="${it === TOTAL ? 'tot' : hoja ? '' : 'sub'}" ${hoja ? `data-eq="${esc(it)}"` : ''}>
      <td data-et="Grupo">${esc(it in ZONAS ? 'Total ' + it : lbl(it))}</td>
      <td class="num" data-et="Meta del día">${md != null ? fC(md) : '—'}</td>
      <td class="num edit" data-et="Compromiso C$">${cM}</td><td class="num edit" data-et="# créditos">${cN}</td>
      <td class="num" data-et="% vs meta del día">${md && s.monto ? sem(s.monto / md, 1) : '—'}</td>
      <td class="num" data-et="Formalizado real">${rd != null ? fC(rd) : '<span class="muted">pendiente</span>'}</td>
      <td class="num" data-et="% cumplido" title="${rc != null && !hoja ? `Solo los que se comprometieron: ${fC(rc)} formalizado vs ${fC(s.monto)}` : ''}">${rc != null && s.monto ? sem(rc / s.monto, 1) : '—'}</td>
      <td class="edit ancho" data-et="Comentario">${cC}</td>
      <td class="estado">${hoja ? `<span class="small muted" data-est></span>${quien}` : ''}</td></tr>`;
  }).join('');
  const todas = hojas(TOTAL), compr = todas.filter((h) => cdDe(f, h)?.monto != null).length;
  const tot = sumaDia(f, TOTAL), mtot = metaDia(TOTAL);
  const fer = S.D.fer.find((x) => x.fecha === f);
  const aviso = pasado ? `<div class="aviso-dia">Este día ya pasó: el compromiso quedó cerrado${esGerencia() ? ' (usted puede corregirlo por ser Gerencia)' : ' (solo Gerencia puede corregirlo)'}.</div>`
    : peso < 1 ? `<div class="aviso-dia">${fer ? 'Medio día por feriado' : 'Sábado: medio día'} — la meta del día es la mitad.</div>` : '';
  $('vCompdia').innerHTML = `<div class="caja">
    <div class="fm-cab"><h3>Compromiso de formalización — ${NDIA[dia(f)]} ${ddmm(f)}</h3><span class="muted small">Cada líder pone cuánto va a formalizar ese día. Se guarda solo.</span></div>
    <div class="dia-bar">
      <button type="button" class="btn lin mini" data-dnav="-1" aria-label="Día anterior">◀</button>
      <input type="date" id="dFecha" value="${f}" min="${hab[0]}" max="${hab[hab.length - 1]}">
      <button type="button" class="btn lin mini" data-dnav="1" aria-label="Día siguiente">▶</button>
      <button type="button" class="btn lin mini" data-dset="hoy">Hoy</button><button type="button" class="btn lin mini" data-dset="man">Mañana</button>
      <span class="dia-tot"><b>${fC(tot.monto)}</b> comprometido${mtot ? ` · ${sem(tot.monto / mtot, 1)} de la meta del día (${fC(mtot)})` : ''}</span>
      <span class="dia-tot"><b>${compr}</b> de ${todas.length} con compromiso</span>
      ${compr < todas.length ? '<button type="button" class="btn lin mini" id="dRec">Copiar recordatorio</button>' : ''}
      ${compr ? '<button type="button" class="btn mini" id="dRes">Copiar resumen para WhatsApp</button>' : ''}
    </div>${aviso}
    <form id="fDia" onsubmit="return false"><div class="tabla-wrap"><table class="t resp fm tdia"><thead><tr><th>Grupo</th><th class="num">Meta del día</th>
      <th class="num c">Compromiso C$</th><th class="num c"># créditos</th><th class="num">% vs meta del día</th><th class="num">Formalizado real</th><th class="num">% cumplido</th>
      <th class="c">Comentario</th><th></th></tr></thead><tbody>${filas}</tbody></table></div></form>
    <p class="small muted">Meta del día = meta del mes repartida por días hábiles (sábado medio día). El real aparece cuando la carga incluye ese día (datos al ${fFecha(M.hasta)}).
      El % cumplido de zonas y totales solo cuenta a los equipos que se comprometieron. Un día que ya pasó solo lo corrige Gerencia.
      Lo comprometido suma al compromiso de la semana en la tabla MCI de cada ficha.</p></div>
    ${cajasSemanaDia(f)}`;
  conectarCompdia(hab);
}

// Secciones 2 y 3 de la pestaña: proyección de la semana del día elegido y cumplimiento día por día
function cajasSemanaDia(f) {
  const M = S.M, W = M.semDe[f], sm = M.semanas[W];
  if (!sm) return '';
  const diasW = M.cal.filter((c) => c.semana === W && c.peso > 0).map((c) => c.fecha);
  const futuros = diasW.filter((d) => d > M.hasta), pasada = !futuros.length;
  const orden = [TOTAL, ...CANALES, CDN, 'Zona 1', ...ZONAS['Zona 1'], 'Zona 2', ...ZONAS['Zona 2'], CORP];
  const cls = (e) => (e === TOTAL ? 'tot' : esHoja(e) ? '' : 'sub');
  const lab = (e) => esc(e in ZONAS ? 'Total ' + e : lbl(e));
  const pRows = orden.map((e) => {
    const x = M.U[e], w = x.sem[W] || { meta: 0, real: 0 }, realW = W <= M.semAct ? w.real : 0;
    const compF = futuros.reduce((a, d) => a + sumaDia(d, e).monto, 0);
    const diasCon = futuros.filter((d) => sumaDia(d, e).monto > 0).length;
    const metaFalt = futuros.reduce((a, d) => a + (x.dias[d]?.meta || 0), 0), proy = realW + compF;
    const alc = x.meta ? (x.real + (W >= M.semAct ? compF : 0)) / x.meta : null;
    return `<tr class="${cls(e)}"><td data-et="Grupo">${lab(e)}</td><td class="num" data-et="Real semana al corte">${fC(realW)}</td>
      <td class="num" data-et="Comprometido días que faltan">${futuros.length ? fC(compF) : '—'}</td><td class="num" data-et="Proyección semana"><b>${fC(proy)}</b></td>
      <td class="num" data-et="Meta semana">${fC(w.meta)}</td><td class="num" data-et="% proyectado">${w.meta ? sem(proy / w.meta, 1) : '—'}</td>
      <td class="num" data-et="Días con compromiso">${futuros.length ? `${diasCon} de ${futuros.length}` : '—'}</td>
      <td class="num" data-et="Compromiso vs meta de esos días">${metaFalt && compF ? sem(compF / metaFalt, 1) : '—'}</td>
      <td class="num" data-et="Alcance del mes si cumplen">${fP(alc)}</td></tr>`;
  }).join('');
  return `<div class="caja"><div class="fm-cab"><h3>Proyección de formalización — S${W} · ${rango(sm)}</h3>
      <span class="muted small">${pasada ? 'Semana con todos sus días ya cargados: todo es real.' : `Real al ${ddmm(M.hasta)} + lo comprometido para ${futuros.map(ddmm).join(', ')}`}</span></div>
    <div class="tabla-wrap"><table class="t resp fm tdia"><thead><tr><th>Grupo</th><th class="num">Real semana al corte</th><th class="num c">Comprometido días que faltan</th>
      <th class="num">Proyección semana</th><th class="num">Meta semana</th><th class="num">% proyectado</th><th class="num">Días con compromiso</th>
      <th class="num">Compromiso vs meta de esos días</th><th class="num">Alcance del mes si cumplen</th></tr></thead><tbody>${pRows}</tbody></table></div>
    <p class="small muted">Proyección = lo ya formalizado esta semana (según la última carga) + lo que cada líder comprometió para los días que todavía no tienen dato.
      Un día sin compromiso suma cero, así que si faltan compromisos la proyección se queda corta.</p></div>
  ${cajaCumpleDia(W)}`;
}

// ¿Cumplimos lo que comprometemos? Formalizado / comprometido por día de la semana W (Compromiso del día y Cumplimiento)
function cajaCumpleDia(W) {
  const M = S.M, sm = M.semanas[W]; if (!sm) return '';
  const diasW = M.cal.filter((c) => c.semana === W && c.peso > 0).map((c) => c.fecha);
  const orden = ORDEN_CUMP, cls = clsCump, lab = labCump;
  const nd = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const cRows = orden.filter((e) => e !== CDN).map((e) => {
    let sc = 0, sr = 0;
    const tds = diasW.map((d) => {
      const cm = sumaDia(d, e).monto, rTot = d <= M.hasta ? M.U[e].dias[d]?.real || 0 : null;
      const rd = cm ? realComp(d, e) : rTot, et = `${nd[dia(d)]} ${+d.slice(8)}`;
      if (!cm) return `<td class="num muted" data-et="${et}">${rd != null ? `<span class="c2">${fM(rd)}</span>sin comp.` : '—'}</td>`;
      if (rd == null) return `<td class="num" data-et="${et}"><span class="c2">${fM(cm)}</span><span class="muted small">comprometido</span></td>`;
      sc += cm; sr += rd;
      return `<td class="num" data-et="${et}" title="Comprometió ${fC(cm)} · formalizó ${fC(rd)}"><span class="c2">${fM(rd)} / ${fM(cm)}</span>${sem(rd / cm, 1)}</td>`;
    }).join('');
    return `<tr class="${cls(e)}"><td data-et="Grupo">${lab(e)}</td>${tds}<td class="num" data-et="Cumplimiento de la semana">${sc ? sem(sr / sc, 1) : '<span class="muted">—</span>'}</td></tr>`;
  }).join('');
  return `<div class="caja"><div class="fm-cab"><h3>¿Cumplimos lo que comprometemos? — S${W}</h3>
      <span class="muted small">Formalizado / comprometido por día${diasW.some((d) => d <= M.hasta) ? '' : ' · todavía no hay días con dato real'}</span></div>
    <div class="tabla-wrap"><table class="t resp fm tdia sxs"><thead><tr><th>Grupo</th>${diasW.map((d) => `<th class="num">${nd[dia(d)]} ${+d.slice(8)}</th>`).join('')}
      <th class="num">Cumplimiento de la semana</th></tr></thead><tbody>${cRows}</tbody></table></div>
    <p class="small muted">El cumplimiento solo cuenta los días que tienen compromiso y dato real (en zonas y totales, solo los equipos que se comprometieron).
      Un líder que siempre queda muy arriba o muy abajo de lo que compromete está calculando mal su día.</p></div>`;
}

function textoResumenDia(f) {
  const lin = (e) => { const s = sumaDia(f, e); return `• ${nom(e)}: ${s.n ? fC(s.monto) + (s.creditos ? ` (${fN(s.creditos)} créd.)` : '') : 'sin compromiso'}`; };
  const t = sumaDia(f, TOTAL), mt = S.M.U[TOTAL]?.dias[f]?.meta;
  return `📌 Compromiso de formalización · ${NDIA[dia(f)].toLowerCase()} ${ddmm(f)}\nTotal: ${fC(t.monto)}${mt ? ` (${fP(t.monto / mt)} de la meta del día ${fC(mt)})` : ''}\n\n`
    + `Canales\n${CANALES.map(lin).join('\n')}\n\n`
    + Object.keys(ZONAS).map((z) => `${z} — ${fC(sumaDia(f, z).monto)}\n${ZONAS[z].map(lin).join('\n')}`).join('\n\n')
    + `\n\n${lin(CORP)}\n\n¡A cumplirlo! 💪`;
}
function textoRecordatorioDia(f) {
  const faltan = [...CANALES, ...CDNS, CORP].filter((h) => cdDe(f, h)?.monto == null).map(nom);
  const lista = faltan.length > 1 ? faltan.slice(0, -1).join(', ') + ' y ' + faltan[faltan.length - 1] : faltan[0];
  return `Buenos días equipo ☀️ Falta el compromiso de formalización del ${ddmm(f)} de: ${lista}.\nCárguenlo en ${location.origin + location.pathname} → pestaña Compromiso. ¡Gracias!`;
}

const cdTimers = {};
function guardarDia(tr) {
  const eq = tr.dataset.eq, f = S.dia, v = (c) => tr.querySelector(`[data-c="${c}"]`)?.value ?? '';
  const row = { fecha: f, equipo: eq, monto: soloNum(v('monto')), creditos: soloNum(v('creditos')), comentario: v('comentario').trim() || null };
  // se actualiza ya en memoria para que los totales cambien al salir del campo
  const i = S.D.compDia.findIndex((r) => r.fecha === f && r.equipo === eq);
  if (i >= 0) S.D.compDia[i] = { ...S.D.compDia[i], ...row }; else S.D.compDia.push(row);
  clearTimeout(cdTimers[eq]);
  cdTimers[eq] = setTimeout(async () => {
    const est = () => $('vCompdia').querySelector(`tr[data-eq="${CSS.escape(eq)}"] [data-est]`);
    if (est()) est().textContent = 'guardando…';
    try {
      const [g] = ok(await sb.from('tc_compromisos_dia').upsert(row).select());
      const j = S.D.compDia.findIndex((r) => r.fecha === f && r.equipo === eq); if (j >= 0 && g) S.D.compDia[j] = g;
      const e2 = est(); if (e2) { e2.textContent = '✔ guardado'; setTimeout(() => { if (e2.textContent === '✔ guardado') e2.textContent = ''; }, 1800); }
    } catch (err) { toast('No se guardó: ' + errMsg(err), 5000); if (est()) est().textContent = 'no se guardó'; await cargar(); }
  }, 700);
}

function conectarCompdia(hab) {
  const v = $('vCompdia'), ir = (f) => { S.dia = f; pintar(); };
  const desde = (f, paso) => (paso > 0 ? hab.find((x) => x >= f) : [...hab].reverse().find((x) => x <= f)) || (paso > 0 ? hab[hab.length - 1] : hab[0]);
  v.querySelectorAll('[data-dnav]').forEach((b) => (b.onclick = () => { const i = hab.indexOf(S.dia) + +b.dataset.dnav; if (hab[i]) ir(hab[i]); }));
  v.querySelectorAll('[data-dset]').forEach((b) => (b.onclick = () => { const h = hoyManagua(); ir(desde(b.dataset.dset === 'hoy' ? h : sumar(h, 1), 1)); }));
  $('dFecha').onchange = (e) => { if (e.target.value) ir(desde(e.target.value, 1)); };
  for (const [id, txt, msg] of [['dRes', textoResumenDia, 'Resumen copiado: péguelo en el grupo'], ['dRec', textoRecordatorioDia, 'Recordatorio copiado']]) {
    const b = $(id); if (b) b.onclick = async () => {
      const t = txt(S.dia);
      try { await navigator.clipboard.writeText(t); toast(msg); } catch { prompt('Copie este texto:', t); }
    };
  }
  const f = $('fDia');
  f.addEventListener('input', (e) => { const tr = e.target.closest('tr[data-eq]'); if (tr && e.target.dataset.c) guardarDia(tr); });
  f.addEventListener('change', (e) => {
    const t = e.target; if (!t.dataset.c) return;
    if (t.dataset.c !== 'comentario') { const n = soloNum(t.value); t.value = n == null ? '' : fN(n); }
    // se vuelve a pintar para actualizar totales y % sin perder el campo donde está el cursor
    setTimeout(() => {
      const ae = document.activeElement, eq = ae?.closest?.('tr[data-eq]')?.dataset.eq, c = ae?.dataset?.c, pos = ae?.selectionStart;
      pintar();
      if (eq && c) { const n = $('vCompdia').querySelector(`tr[data-eq="${CSS.escape(eq)}"] [data-c="${c}"]`); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* number */ } } }
    }, 0);
  });
}

// ------------------------------------------------------------------ pestaña Números del equipo (tendencias)
// Mismo contenido que "Tendencias" del tablero 4DX de referencia, con filtro por país, canal/equipo o ejecutivo.
const DCORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const fK = (v) => (v == null || isNaN(v) ? '—' : !v ? 'C$0' : Math.abs(v) >= 1e6 ? 'C$' + +(v / 1e6).toFixed(2) + 'M' : 'C$' + fN(v / 1e3) + 'k');
function niceMax(v) { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; }

// Ejecutivos del mes: PPTO + colocación (cédula = nit). Equipo = donde suma (Corporativo con su CDN asignado)
function ejecutivos() {
  const E = {};
  for (const m of S.D.metasA) { const e = (E[m.nit] ||= { nit: m.nit, nombre: m.nombre, equipo: S.M.destino(m.equipo), meta: 0, metaN: 0 }); e.meta += +m.meta_monto; e.metaN += +m.meta_creditos; }
  for (const r of S.D.ases) E[r.nit] ||= { nit: r.nit, nombre: r.promotor, equipo: S.M.destino(r.equipo), meta: 0, metaN: 0 };
  const conReal = new Set(S.D.ases.filter((r) => +r.real > 0).map((r) => r.nit));
  return Object.values(E).filter((e) => !e.nit.startsWith('SIN NIT') || conReal.has(e.nit)).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
}
const porDiaDe = (filas) => { const d = {}; for (const r of filas) { const x = (d[r.fecha] ||= { real: 0, creditos: 0 }); x.real += +r.real; x.creditos += +r.creditos; } return d; };

// La unidad elegida: nombre, meta del mes y una función día -> {real, creditos, meta}, para este mes y el anterior
function unidadNum() {
  const M = S.M, MA = S.MA, F = S.num;
  if (F.nivel === 'ejecutivo') {
    const e = ejecutivos().find((x) => x.nit === F.nit);
    if (!e) return null;
    const act = porDiaDe(S.D.ases.filter((r) => r.nit === e.nit)), ant = MA ? porDiaDe(MA.ases.filter((r) => r.nit === e.nit)) : null;
    const peso = Object.fromEntries(M.cal.map((c) => [c.fecha, c.peso]));
    return { nombre: e.nombre, sub: `${tipoEq(e.equipo) || 'Equipo'} ${nom(e.equipo)}`, meta: e.meta, metaN: e.metaN,
      dia: (f) => ({ ...(act[f] || { real: 0, creditos: 0 }), meta: M.dhMes ? (e.meta * (peso[f] || 0)) / M.dhMes : 0 }),
      ant: ant && ((f) => ant[f] || { real: 0, creditos: 0 }) };
  }
  const eq = F.nivel === 'pais' ? TOTAL : F.eq, x = M.U[eq];
  if (!x) return null;
  return { nombre: lbl(eq), sub: tipoEq(eq), meta: x.meta, metaN: x.metaN, dia: (f) => x.dias[f] || { real: 0, creditos: 0, meta: 0 },
    ant: MA?.full?.U[eq] ? (f) => MA.full.U[eq].dias[f] || { real: 0, creditos: 0 } : null };
}

// ---- gráficas SVG (un solo eje, marcas finas, tooltip al pasar el mouse) ----
function svgBarras(items, aria, W = 820, H = 250) {
  const L = 58, R = 10, T = 12, B = 30;
  const max = niceMax(Math.max(1, ...items.map((i) => Math.max(i.value || 0, i.ref || 0))));
  const bw = (W - L - R) / Math.max(items.length, 1), y = (v) => T + (H - T - B) * (1 - v / max);
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = (max * k) / 4, yy = y(v); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="grid"/><text x="${L - 8}" y="${yy + 4}" class="ax" text-anchor="end">${fK(v)}</text>`; }
  const paso = Math.ceil(items.length / 16);
  const barras = items.map((it, i) => {
    const w = Math.max(2, Math.min(bw * 0.64, 34)), x = L + i * bw + (bw - w) / 2, yy = y(it.value || 0), h = Math.max(0, H - B - yy), r = Math.min(4, w / 2, h);
    const path = h > 0 ? `M${x},${H - B} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + w - r} Q${x + w},${yy} ${x + w},${yy + r} V${H - B} Z` : '';
    const ref = it.ref ? `<line x1="${L + i * bw + 3}" x2="${L + (i + 1) * bw - 3}" y1="${y(it.ref)}" y2="${y(it.ref)}" class="ref"/>` : '';
    const et = i % paso === 0 ? `<text x="${L + i * bw + bw / 2}" y="${H - B + 16}" class="ax" text-anchor="middle">${esc(it.label)}</text>` : '';
    return `<g class="hit" data-tip="${esc(it.tip)}"><rect x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent"/>${path ? `<path d="${path}" class="s1${it.bajo ? ' bajo' : ''}"/>` : ''}${ref}</g>${et}`;
  }).join('');
  return `<div class="chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${g}<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis"/>${barras}</svg><div class="tip" hidden></div></div>`;
}
function svgLineas(labels, series, aria) {
  const W = 820, H = 270, L = 58, R = 96, T = 12, B = 30, n = labels.length;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values).filter((v) => v != null)));
  const x = (i) => L + (W - L - R) * (n <= 1 ? 0 : i / (n - 1)), y = (v) => T + (H - T - B) * (1 - v / max);
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = (max * k) / 4, yy = y(v); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="grid"/><text x="${L - 8}" y="${yy + 4}" class="ax" text-anchor="end">${fK(v)}</text>`; }
  labels.forEach((l, i) => { if (i % Math.ceil(n / 12) === 0 || i === n - 1) g += `<text x="${x(i)}" y="${H - B + 16}" class="ax" text-anchor="middle">${esc(l)}</text>`; });
  // nombre al final de cada línea, sin encimarse
  const fin = series.map((s) => { let u = null; s.values.forEach((v, i) => { if (v != null) u = [x(i), y(v)]; }); return u; });
  const ys = fin.map((u) => u?.[1]);
  for (let a = 0; a < ys.length; a++) for (let b = 0; b < ys.length; b++) if (a !== b && ys[a] != null && ys[b] != null && Math.abs(ys[a] - ys[b]) < 13 && ys[a] >= ys[b]) ys[a] = ys[b] + 13;
  const lineas = series.map((s, k) => {
    let d = '';
    s.values.forEach((v, i) => { if (v != null) d += (d ? ' L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1); });
    const u = fin[k];
    return `<path d="${d}" class="ln ${s.cls}${s.dash ? ' dash' : ''}" fill="none"/>${u ? `<circle cx="${u[0]}" cy="${u[1]}" r="4" class="dot ${s.cls}"/><text x="${u[0] + 8}" y="${ys[k] + 4}" class="lab">${esc(s.name)}</text>` : ''}`;
  }).join('');
  const w = (W - L - R) / Math.max(n - 1, 1);
  const hits = labels.map((l, i) => `<g class="hit" data-x="${x(i)}" data-tip="${esc(`<b>${esc(l)}</b>` + series.map((s) => (s.values[i] != null ? `<br>${esc(s.name)}: ${fC(s.values[i])}` : '')).join(''))}">
    <rect x="${x(i) - w / 2}" y="${T}" width="${w}" height="${H - T - B}" fill="transparent"/></g>`).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${g}<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis"/>
    <line class="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>${lineas}${hits}</svg><div class="tip" hidden></div></div>
    <div class="chart-ley">${series.map((s) => `<span><i class="sw ${s.cls}${s.dash ? ' dash' : ''}"></i>${esc(s.name)}</span>`).join('')}</div>`;
}
function activarTips(root) {
  root.querySelectorAll('.chart').forEach((ch) => {
    const tip = ch.querySelector('.tip'), cross = ch.querySelector('.cross');
    const mostrar = (g, ev) => {
      tip.innerHTML = g.dataset.tip; tip.hidden = false;
      const r = ch.getBoundingClientRect(), p = ev.touches ? ev.touches[0] : ev;
      tip.style.left = Math.min(Math.max(p.clientX - r.left + 12, 4), r.width - tip.offsetWidth - 4) + 'px';
      tip.style.top = Math.max(p.clientY - r.top - tip.offsetHeight - 10, 4) + 'px';
      ch.querySelectorAll('.hit.on').forEach((h) => h.classList.remove('on')); g.classList.add('on');
      if (cross && g.dataset.x) { cross.setAttribute('x1', g.dataset.x); cross.setAttribute('x2', g.dataset.x); cross.setAttribute('visibility', 'visible'); }
    };
    ch.querySelectorAll('.hit').forEach((g) => { g.addEventListener('mousemove', (ev) => mostrar(g, ev)); g.addEventListener('touchstart', (ev) => mostrar(g, ev), { passive: true }); });
    ch.querySelector('svg').addEventListener('mouseleave', () => { tip.hidden = true; ch.querySelectorAll('.hit.on').forEach((h) => h.classList.remove('on')); if (cross) cross.setAttribute('visibility', 'hidden'); });
  });
}

function pintarNumeros() {
  const M = S.M, MA = S.MA, hoy = M.hasta;
  // filtro: país, canal/equipo o ejecutivo (un líder empieza en su equipo)
  const equipos = [CDN, 'Zona 1', 'Zona 2', ...CDNS, CORP, ...CANALES];
  if (!S.num) {
    const mio = equipos.find((e) => S.misEquipos.includes(e));
    S.num = { nivel: !esGerencia() && mio ? 'canal' : 'pais', eq: mio || CANALES[0], eqF: '', nit: '' };
  }
  const F = S.num, ejs = ejecutivos(), ejsF = F.eqF ? ejs.filter((e) => e.equipo === F.eqF || zonaDe(e.equipo) === F.eqF || (F.eqF === CDN && (CDNS.includes(e.equipo) || e.equipo === CORP))) : ejs;
  if (F.nivel === 'ejecutivo' && !ejsF.some((e) => e.nit === F.nit)) F.nit = ejsF[0]?.nit || '';
  const optEq = (sel, l) => l.map((e) => `<option value="${esc(e)}" ${e === sel ? 'selected' : ''}>${esc(lbl(e))}</option>`).join('');
  const grupos = (sel) => `<optgroup label="Consolidados">${optEq(sel, [CDN, 'Zona 1', 'Zona 2'])}</optgroup><optgroup label="Centros de negocio">${optEq(sel, [...CDNS, CORP])}</optgroup><optgroup label="Canales">${optEq(sel, CANALES)}</optgroup>`;
  const filtro = `<div class="mc-barra">
    <div class="seg" role="group" aria-label="Ver por"><span>Ver por</span>${[['pais', 'País'], ['canal', 'Canal / equipo'], ['ejecutivo', 'Ejecutivo']].map(([k, t]) => `<button type="button" data-nivel="${k}" class="${F.nivel === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${F.nivel === 'canal' ? `<label class="mc-sel">Equipo <select id="nEq">${grupos(F.eq)}</select></label>` : ''}
    ${F.nivel === 'ejecutivo' ? `<label class="mc-sel">Equipo <select id="nEqF"><option value="">Todos</option>${grupos(F.eqF)}</select></label>
      <label class="mc-sel">Ejecutivo <select id="nNit">${ejsF.map((e) => `<option value="${esc(e.nit)}" ${e.nit === F.nit ? 'selected' : ''}>${esc(e.nombre)} · ${esc(nom(e.equipo))}</option>`).join('') || '<option value="">Sin ejecutivos</option>'}</select></label>` : ''}
    <span class="chip">Datos al <b>${+hoy.slice(8, 10)}-${MESES[+hoy.slice(5, 7) - 1].slice(0, 3)}</b></span></div>`;
  const u = unidadNum();
  if (!u) { $('vNumeros').innerHTML = filtro + '<div class="caja"><p class="muted">No hay datos para esta selección.</p></div>'; conectarNumeros(); return; }

  const dias = M.cal.map((c) => c.fecha), conDato = M.cal.filter((c) => c.fecha <= hoy);
  const v = (f) => u.dia(f);
  const real = conDato.reduce((a, c) => a + v(c.fecha).real, 0), cred = conDato.reduce((a, c) => a + v(c.fecha).creditos, 0);
  // 1. acumulado vs meta vs mes anterior (alineado por día hábil, no por fecha)
  const antCal = MA?.full?.cal || [], prevAcum = [];
  if (u.ant) { let w = 0, a = 0; for (const c of antCal) { w += c.peso; a += u.ant(c.fecha).real; prevAcum.push([w, a]); } }
  const prevEn = (w) => { let r = null; for (const [pw, a] of prevAcum) { if (pw <= w + 1e-9) r = a; else break; } return r; };
  const dhAnt = antCal.reduce((a, c) => a + c.peso, 0);
  let w = 0, acum = 0, acumMeta = 0;
  const sAct = [], sMeta = [], sPrev = [], labs = [];
  for (const c of M.cal) {
    w += c.peso; acumMeta += v(c.fecha).meta || 0;
    if (c.fecha <= hoy) acum += v(c.fecha).real;
    labs.push(`${+c.fecha.slice(8)} ${MESES[+c.fecha.slice(5, 7) - 1].slice(0, 3)}`);
    sAct.push(c.fecha <= hoy ? acum : null); sMeta.push(u.meta ? acumMeta : null);
    sPrev.push(u.ant && w <= dhAnt + 1e-9 ? prevEn(w) : null);
  }
  const series = [{ name: 'Real', values: sAct, cls: 's1' }];
  if (u.ant && prevAcum.length) series.push({ name: MA.nombre.replace(/^./, (l) => l.toUpperCase()), values: sPrev, cls: 's2' });
  if (u.meta) series.push({ name: 'Meta', values: sMeta, cls: 'sm', dash: true });
  const antCorte = u.ant ? prevEn(M.dhTrans) : null, vs = antCorte ? real / antCorte - 1 : null;

  // 2. colocación por día (la raya es la meta del día)
  const habHasta = conDato.filter((c) => c.peso > 0 || v(c.fecha).real > 0).map((c) => c.fecha);
  const barrasDia = habHasta.map((f) => {
    const d = v(f), meta = d.meta || 0;
    return { label: `${DCORTO[dia(f)]} ${+f.slice(8)}`, value: d.real, ref: meta, bajo: meta && d.real < meta,
      tip: `<b>${DCORTO[dia(f)]} ${ddmm(f)}</b><br>${fC(d.real)} · ${fN(d.creditos)} créditos${meta ? `<br>Meta del día: ${fC(meta)} (${fP(d.real / meta)})` : ''}` };
  });
  // 3. mejores días
  const top = habHasta.map((f) => ({ f, d: v(f) })).filter((o) => o.d.real > 0).sort((a, b) => b.d.real - a.d.real).slice(0, 5);
  // 4. promedio por día de la semana (este mes y el anterior)
  const pd = Array.from({ length: 7 }, () => ({ m: 0, n: 0 }));
  for (const c of conDato) if (c.peso > 0) { pd[dia(c.fecha)].m += v(c.fecha).real; pd[dia(c.fecha)].n++; }
  if (u.ant) for (const c of antCal) if (c.peso > 0) { pd[dia(c.fecha)].m += u.ant(c.fecha).real; pd[dia(c.fecha)].n++; }
  const prom = [1, 2, 3, 4, 5, 6].map((k) => ({ label: DCORTO[k], value: pd[k].n ? pd[k].m / pd[k].n : 0,
    tip: `<b>${DCORTO[k]}</b><br>Promedio ${fC(pd[k].n ? pd[k].m / pd[k].n : 0)} por día<br>${pd[k].n} días con datos` }));
  const mejorDS = prom.reduce((a, b) => (b.value > a.value ? b : a), prom[0]);
  // 5. semanas
  const semRows = Object.values(M.semanas).map((s) => {
    const ds = M.cal.filter((c) => c.semana === s.semana), fut = s.desde > hoy;
    const meta = ds.reduce((a, c) => a + (v(c.fecha).meta || 0), 0), r = ds.filter((c) => c.fecha <= hoy).reduce((a, c) => a + v(c.fecha).real, 0);
    const n = ds.filter((c) => c.fecha <= hoy).reduce((a, c) => a + v(c.fecha).creditos, 0), dhT = ds.filter((c) => c.fecha <= hoy).reduce((a, c) => a + c.peso, 0);
    return { s, meta, r, n, fut, dhT, cerrada: s.hasta <= hoy, pct: fut || !meta ? null : r / meta, esp: s.dh ? dhT / s.dh : 0 };
  });
  const cerradas = semRows.filter((x) => x.cerrada && x.pct != null), mejor = cerradas.length ? cerradas.reduce((a, b) => (b.pct > a.pct ? b : a)) : null;
  const nomAntC = MA ? MA.nombre.replace(/^./, (l) => l.toUpperCase()) : '';

  $('vNumeros').innerHTML = filtro + `
    <div class="kpis">
      <div class="kpi"><div class="et">${esc(u.nombre)}${u.sub ? ` · <span class="muted">${esc(u.sub)}</span>` : ''}</div><div class="cifra">${fM(real)}</div><div class="small">${u.meta ? `de ${fC(u.meta)} · ${sem(real / u.meta, M.esperado)}` : 'sin meta en el PPTO'}</div></div>
      <div class="kpi"><div class="et">Créditos</div><div class="cifra">${fN(cred)}</div><div class="small">${u.metaN ? `de ${fN(u.metaN)} · ${sem(cred / u.metaN, M.esperado)}` : ''}</div></div>
      <div class="kpi"><div class="et">vs ${esc(nomAntC || 'mes anterior')} al mismo corte</div><div class="cifra">${vs != null ? fVs(vs) : '—'}</div><div class="small">${antCorte ? `${fC(antCorte)} → ${fC(real)}` : 'sin datos del mes anterior'}</div></div>
      <div class="kpi"><div class="et">Mejor día</div><div class="cifra">${top[0] ? fM(top[0].d.real) : '—'}</div><div class="small">${top[0] ? `${DCORTO[dia(top[0].f)]} ${ddmm(top[0].f)}` : ''}</div></div>
      <div class="kpi"><div class="et">Día de la semana más fuerte</div><div class="cifra">${mejorDS.value ? mejorDS.label : '—'}</div><div class="small">${mejorDS.value ? fC(mejorDS.value) + ' en promedio' : ''}</div></div>
    </div>
    <div class="caja"><div class="fm-cab"><h3>Avance acumulado del mes vs meta${series.some((s) => s.cls === 's2') ? ' y vs ' + esc(nomAntC) : ''}</h3>
      <span class="muted small">${esc(u.nombre)} · ${antCorte ? `al mismo corte de días hábiles: ${fVs(vs)} vs ${esc(nomAntC)}` : 'sin datos del mes anterior'}</span></div>
      ${svgLineas(labs, series, 'Colocación acumulada del mes')}
      <p class="small muted">Meta = meta del mes repartida por día hábil. ${u.ant ? esc(nomAntC) + ' va alineado por día hábil (no por fecha).' : ''}</p></div>
    <div class="caja"><div class="fm-cab"><h3>Colocación por día</h3><span class="muted small">La raya punteada es la meta del día (el sábado cuenta medio día) · barra más clara: abajo de la meta</span></div>
      ${barrasDia.length ? svgBarras(barrasDia, 'Colocación por día') : '<p class="muted">Sin días con datos todavía.</p>'}
      <details class="small"><summary>Ver los datos por día</summary><div class="tabla-wrap"><table class="t resp"><thead><tr><th>Día</th><th class="num">Colocación</th><th class="num">Créditos</th><th class="num">Meta del día</th><th class="num">% vs meta</th><th class="num">Acumulado</th></tr></thead><tbody>
      ${habHasta.map((f) => { const d = v(f); return `<tr><td data-et="Día">${DCORTO[dia(f)]} ${ddmm(f)}</td><td class="num" data-et="Colocación">${fC(d.real)}</td><td class="num" data-et="Créditos">${fN(d.creditos)}</td>
        <td class="num" data-et="Meta del día">${d.meta ? fC(d.meta) : '—'}</td><td class="num" data-et="% vs meta">${d.meta ? sem(d.real / d.meta, 1) : '—'}</td><td class="num" data-et="Acumulado">${fC(sAct[dias.indexOf(f)])}</td></tr>`; }).join('')}
      </tbody></table></div></details></div>
    <div class="dos">
      <div class="caja"><h3>Mejores días del mes</h3><div class="tabla-wrap"><table class="t resp"><thead><tr><th>Día</th><th class="num">Colocación</th><th class="num">Créditos</th><th class="num">% vs meta del día</th></tr></thead><tbody>
        ${top.map((o, i) => `<tr><td data-et="Día">${i === 0 ? '🏆 ' : ''}${DCORTO[dia(o.f)]} ${ddmm(o.f)}</td><td class="num" data-et="Colocación">${fC(o.d.real)}</td><td class="num" data-et="Créditos">${fN(o.d.creditos)}</td>
          <td class="num" data-et="% vs meta del día">${o.d.meta ? sem(o.d.real / o.d.meta, 1) : '—'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Sin colocación todavía</td></tr>'}
      </tbody></table></div></div>
      <div class="caja"><div class="fm-cab"><h3>¿Qué día de la semana colocamos más?</h3><span class="muted small">Promedio por día${u.ant ? `, ${esc(nomAntC)} y ${esc(MESES[+S.D.mes.slice(5, 7) - 1])}` : ''}</span></div>
        ${svgBarras(prom, 'Promedio por día de la semana', 460, 240)}
        <p class="small">${mejorDS.value ? `El día más fuerte es el <b>${mejorDS.label}</b> (${fC(mejorDS.value)} en promedio).` : 'Sin datos todavía.'}</p></div>
    </div>
    <div class="caja"><div class="fm-cab"><h3>Semanas del mes</h3><span class="muted small">${mejor ? `Mejor semana cerrada: <b>S${mejor.s.semana}</b> (${fP(mejor.pct)})` : 'Todavía no hay semanas cerradas'}</span></div>
      <div class="tabla-wrap"><table class="t resp"><thead><tr><th>Semana</th><th class="num">Días háb.</th><th class="num">Meta</th><th class="num">Real</th><th class="num">% vs meta</th><th class="num">Créditos</th><th class="num">Promedio por día hábil</th></tr></thead><tbody>
      ${semRows.map((x) => `<tr class="${x.s.semana === M.semAct ? 'total' : ''}"><td data-et="Semana">${mejor === x ? '⭐ ' : ''}S${x.s.semana} · ${rango(x.s)}</td><td class="num" data-et="Días háb.">${fN1(x.s.dh)}</td>
        <td class="num" data-et="Meta">${x.meta ? fC(x.meta) : '—'}</td><td class="num" data-et="Real">${x.fut ? '—' : fC(x.r)}</td><td class="num" data-et="% vs meta">${x.pct == null ? '—' : sem(x.pct, x.cerrada ? 1 : x.esp)}</td>
        <td class="num" data-et="Créditos">${x.fut ? '—' : fN(x.n)}</td><td class="num" data-et="Promedio por día hábil">${x.fut || !x.dhT ? '—' : fC(x.r / x.dhT)}</td></tr>`).join('')}
      </tbody></table></div></div>
    ${cajaResumenCanal()}`;
  activarTips($('vNumeros'));
  conectarNumeros();
}
function conectarNumeros() {
  const V = $('vNumeros'), F = S.num;
  V.querySelectorAll('[data-nivel]').forEach((b) => (b.onclick = () => { F.nivel = b.dataset.nivel; pintar(); }));
  const on = (id, fn) => { const el = $(id); if (el) el.onchange = (e) => { fn(e.target.value); pintar(); }; };
  on('nEq', (x) => (F.eq = x)); on('nEqF', (x) => { F.eqF = x; F.nit = ''; }); on('nNit', (x) => (F.nit = x));
  V.querySelectorAll('[data-rmodo]').forEach((b) => (b.onclick = () => { S.resModo = b.dataset.rmodo; pintar(); }));
}

function cajaSemanas(eq) {
  const M = S.M, x = M.U[eq];
  const filas = Object.values(M.semanas).map((s) => {
    const r = x.sem[s.semana] || { meta: 0, real: 0, creditos: 0 }, c = compromisoDe(eq, s.semana);
    const futura = s.desde > M.hasta;
    return `<tr><td data-et="Semana"><b>S${s.semana}</b> <span class="muted small">${fFecha(s.desde).slice(0, 5)}–${fFecha(s.hasta).slice(0, 5)}</span></td>
      <td class="num" data-et="Meta">${fC(r.meta)}</td><td class="num" data-et="Compromiso">${c?.monto != null ? fC(c.monto) : '—'}</td>
      <td class="num" data-et="Real">${futura ? '—' : fC(r.real)}</td><td class="num" data-et="% meta">${futura || !r.meta ? '—' : fP(r.real / r.meta, 0)}</td>
      <td class="num" data-et="% compromiso">${futura || !c?.monto ? '—' : fP(r.real / c.monto, 0)}</td><td class="num" data-et="Créditos">${futura ? '—' : fN(r.creditos)}</td></tr>`;
  }).join('');
  return `<div class="caja"><h3>Semana a semana</h3><div class="tabla-wrap"><table class="t resp"><thead><tr><th>Semana</th><th class="num">Meta</th>
    <th class="num">Compromiso</th><th class="num">Real</th><th class="num">% meta</th><th class="num">% compr.</th><th class="num">Créditos</th></tr></thead>
    <tbody>${filas}</tbody></table></div><p class="small muted">La semana en curso tiene datos hasta el ${fFecha(M.hasta)}.</p></div>`;
}

// ------------------------------------------------------------------ pestaña Hallazgos (paso 3 de la Agenda)
// Tipo de crédito, cuánta gente está colocando, hallazgos de la semana y acciones; usa el mismo equipo que la ficha.
const opcionesEquipo = () => Object.keys(S.M.U).filter((e) => S.M.U[e].meta || S.M.U[e].real || TARJETAS.includes(e));
function navEquipo(eq) {
  const op = opcionesEquipo(), i = op.indexOf(eq), ir = (d) => op[(i + d + op.length) % op.length];
  return `<div class="fb-nav"><button type="button" class="btn lin" data-ficha="${esc(ir(-1))}" title="${esc(ir(-1))}" aria-label="Equipo anterior">◀</button>
    <select id="selFicha">${op.map((e) => `<option value="${esc(e)}" ${e === eq ? 'selected' : ''}>${puedeEditar(e) ? '✎ ' : ''}${esc(e)}${tipoEq(e) ? ' — ' + tipoEq(e) : ''}</option>`).join('')}</select>
    <button type="button" class="btn lin" data-ficha="${esc(ir(1))}" title="${esc(ir(1))}" aria-label="Equipo siguiente">▶</button>
    <span class="fb-permiso ${puedeEditar(eq) ? 'si' : ''}">${puedeEditar(eq) ? '✎ Puede llenar esta ficha' : '👁 Solo lectura: no tiene asignada esta ficha'}</span></div>`;
}
// filas de un equipo base que entran en la unidad (Corporativo entra a la zona que le asignó el administrador)
const entraEn = (eq) => { const bases = baseDe(eq); return (equipo, nit) => bases.includes(equipo) || (equipo === CORP && S.D.corpZonas[nit] === eq); };

// ---- 1. tipo de crédito
const TIPO_COLS = [['monto', 'C$ formalizado'], ['formalizados', 'Formalizados'], ['solicitudes', 'Solicitudes'], ['aprobados', 'Aprobados'],
  ['rechazados', 'Rechazados'], ['tud', 'TUD'], ['en_analisis', 'En análisis']];
const tipoNom = (t) => String(t).toLowerCase().replace(/(^|\s)\S/g, (l) => l.toUpperCase()).replace(/\bPymes\b/, 'PYMES').replace(/\bNfra\b/, 'NFRA');
function sumaTipo(rows) {
  const o = { solicitudes: 0, en_analisis: 0, pre_analisis: 0, tud: 0, rechazados: 0, aprobados_sin_formalizar: 0, formalizados: 0, monto: 0 };
  for (const r of rows) for (const k in o) o[k] += +(r[k] || 0);
  o.aprobados = o.formalizados + o.aprobados_sin_formalizar + o.pre_analisis + o.tud;
  return o;
}
// ---- tiempos del proceso (tabla tc_tiempos): créditos formalizados en el mes por tiempo de cada etapa
// Etapa 1: solicitud -> aprobación, en días hábiles (la solicitud no trae hora en Genesis). Etapa 2: aprobación -> formalización.
const TM_A = [['a0', 'Mismo día', (d) => d === 0, 'ok'], ['a1', '1 día', (d) => d === 1, 'info'], ['a2', '2 a 3 días', (d) => d >= 2 && d <= 3, 'warn'], ['a3', '4 días o más', (d) => d >= 4, 'bad']];
const TM_F = [['f0', 'Menos de 2 h', 0, 'ok'], ['f1', 'Mismo día, 2 h o más', 1, 'info'], ['f2', 'Día hábil siguiente', 2, 'warn'], ['f3', '2 días hábiles o más', 3, 'bad']];
function sumaTiempos(rows) {
  const o = { n: 0, hist: {} };
  for (const k of [...TM_A, ...TM_F]) o[k[0]] = 0;
  for (const r of rows) {
    const n = +r.n, d = +r.d_aprob;
    o.n += n; o.hist[d] = (o.hist[d] || 0) + n;
    for (const [k, , f] of TM_A) if (f(d)) o[k] += n;
    for (const [k, , e] of TM_F) if (+r.e_form === e) o[k] += n;
  }
  // mediana de días hábiles hasta la aprobación (la mitad de los créditos se aprobó en ese tiempo o menos)
  let acum = 0; o.med = null;
  for (const d of Object.keys(o.hist).map(Number).sort((a, b) => a - b)) { acum += o.hist[d]; if (acum >= o.n / 2) { o.med = d; break; } }
  o.mismoF = o.n ? (o.f0 + o.f1) / o.n : null;
  return o;
}
const fDias = (d) => (d == null ? '—' : d === 0 ? 'mismo día' : d >= 10 ? '10+ días' : `${d} día${d === 1 ? '' : 's'}`);
function barraTiempos(o, ks) {
  return `<div class="emb-bar tm-bar" role="img" aria-label="${ks.map((k) => `${k[1]} ${o[k[0]]}`).join(', ')}">${ks.filter((k) => o[k[0]]).map((k) =>
    `<i class="${k[3]}" style="flex:${o[k[0]]}" title="${k[1]}: ${o[k[0]]} (${fP(o[k[0]] / o.n, 0)})"></i>`).join('')}</div>
    <div class="emb-ley">${ks.map((k) => `<span><i class="tm ${k[3]}"></i>${k[1]} <b>${fP(o.n ? o[k[0]] / o.n : null, 0)}</b></span>`).join('')}</div>`;
}
function cajaTiempos(eq) {
  const cab = `<div class="fm-cab"><h3>⏱️ Tiempos del proceso — créditos formalizados en el mes</h3><span class="muted small">De la solicitud a la aprobación y de la aprobación al desembolso</span></div>`;
  if (!S.D.tiempos) return `<div class="caja">${cab}<p class="muted">Falta activar los tiempos del proceso: hay que correr <b>supabase/2026-12-16_tiempos_proceso.sql</b> en Supabase y volver a hacer la carga.</p></div>`;
  const ok_ = entraEn(eq), rows = S.D.tiempos.filter((r) => ok_(r.equipo, r.nit));
  if (!rows.length) return `<div class="caja">${cab}<p class="muted">${S.D.tiempos.length ? 'Sin créditos formalizados en el mes para este equipo.' : 'Los tiempos aparecen con la próxima carga diaria.'}</p></div>`;
  const T = sumaTiempos(rows), P = sumaTiempos(S.D.tiempos);
  const subs = eq === TOTAL ? [...CANALES, ...ZONAS['Zona 1'], ...ZONAS['Zona 2'], CORP] : eq === CDN ? [...CDNS, CORP] : eq in ZONAS ? ZONAS[eq] : [];
  const vista = S.tmVista && (S.tmVista !== 'equipo' || subs.length) ? S.tmVista : subs.length ? 'equipo' : 'persona';
  const grupos = vista === 'equipo' ? subs.map((e) => ({ k: lbl(e), eq: e, o: sumaTiempos(rows.filter((r) => entraEn(e)(r.equipo, r.nit))) }))
    : (() => { const G = {}; for (const r of rows) (G[vista === 'persona' ? r.nit : r.tipo] ||= []).push(r);
      return Object.entries(G).map(([k, l]) => ({ k: vista === 'persona' ? l[0].promotor : tipoNom(k), eq: vista === 'persona' && subs.length ? l[0].equipo : null, sin: k.startsWith('(sin'), o: sumaTiempos(l) })); })();
  const L = grupos.filter((g) => g.o.n).sort((a, b) => (vista === 'equipo' ? 0 : a.sin - b.sin || b.o.n - a.o.n));
  // % aprobado en 0-1 días y % formalizado el mismo día: verde/rojo contra el total del equipo elegido
  const vs = (v, ref) => (v == null ? '—' : `<span class="${ref == null ? '' : v >= ref + 0.005 ? 'pos' : v <= ref - 0.005 ? 'neg' : ''}">${fP(v, 0)}</span>`);
  const rap = (o) => (o.n ? (o.a0 + o.a1) / o.n : null);
  const celdas = (o, ref) => `<td class="num" data-et="Créditos"><b>${fN(o.n)}</b></td>
    ${TM_A.map(([k, t]) => `<td class="num" data-et="${t}">${o[k] ? fP(o[k] / o.n, 0) : '<span class="muted">—</span>'}</td>`).join('')}
    <td class="num" data-et="Aprobado en 0 a 1 día">${ref ? vs(rap(o), rap(ref)) : `<b>${fP(rap(o), 0)}</b>`}</td>
    <td class="num" data-et="Típico (mediana)">${fDias(o.med)}</td>
    <td class="num c" data-et="Formalizado el mismo día">${ref ? vs(o.mismoF, ref.mismoF) : `<b>${fP(o.mismoF, 0)}</b>`}</td>
    <td class="num" data-et="Menos de 2 h">${o.f0 ? fP(o.f0 / o.n, 0) : '<span class="muted">—</span>'}</td>
    <td class="num" data-et="2 días hábiles o más">${o.f3 ? fP(o.f3 / o.n, 0) : '<span class="muted">—</span>'}</td>`;
  const nomCol = { equipo: 'Equipo', persona: 'Asesor', producto: 'Producto' }[vista];
  const tabla = `<table class="t resp tdia tm-t"><thead><tr><th>${nomCol}</th><th class="num">Créditos</th>
      ${TM_A.map(([, t]) => `<th class="num">${t}<div class="th-sub">a aprobar</div></th>`).join('')}<th class="num">0 a 1 día<div class="th-sub">a aprobar</div></th><th class="num">Típico<div class="th-sub">a aprobar</div></th>
      <th class="num c">Mismo día<div class="th-sub">a formalizar</div></th><th class="num">Menos de 2 h<div class="th-sub">a formalizar</div></th><th class="num">2+ días<div class="th-sub">a formalizar</div></th></tr></thead><tbody>
    ${L.map((g, i) => `<tr class="${g.sin ? 'salio' : ''}"><td data-et="${nomCol}">${vista === 'equipo' ? `<a href="#" data-ficha="${esc(g.eq)}">${esc(g.k)}</a>` : `<span class="muted">${i + 1}.</span> ${esc(g.k)}${g.eq ? ` <span class="muted small">· ${esc(nom(g.eq))}</span>` : ''}`}</td>${celdas(g.o, T)}</tr>`).join('')}
    <tr class="tot"><td data-et="${nomCol}">${esc(eq in ZONAS ? 'Total ' + eq : lbl(eq))}</td>${celdas(T, null)}</tr></tbody></table>`;
  const ctrl = `<div class="fila tipo-ctrl"><div class="seg" role="group" aria-label="Ver"><span>Ver</span>
    ${[...(subs.length ? [['equipo', 'Por equipo']] : []), ['persona', 'Por persona'], ['producto', 'Por producto']].map(([k, t]) => `<button type="button" data-tmvista="${k}" class="${vista === k ? 'on' : ''}" aria-pressed="${vista === k}">${t}</button>`).join('')}</div></div>`;
  const ref = eq !== TOTAL ? ` <span class="muted small">· país: ${fDias(P.med)}</span>` : '';
  return `<div class="caja">${cab}
    <div class="dos tm-dos">
      <div><h4>1 · De la solicitud a la aprobación</h4>
        <div class="tm-cifra"><b>${fDias(T.med)}</b><span>típico (la mitad se aprueba en ese tiempo o menos)${ref}</span></div>
        ${barraTiempos(T, TM_A)}</div>
      <div><h4>2 · De la aprobación a la formalización</h4>
        <div class="tm-cifra"><b>${fP(T.mismoF, 0)}</b><span>se formaliza el mismo día que se aprueba${eq !== TOTAL ? ` <span class="muted small">· país: ${fP(P.mismoF, 0)}</span>` : ''}</span></div>
        ${barraTiempos(T, TM_F)}</div>
    </div>
    ${ctrl}<div class="tabla-wrap">${tabla}</div>
    <p class="small muted">Créditos formalizados en el mes según la bitácora de Genesis (${fN(T.n)} de este equipo). Días hábiles: lunes a sábado, sin domingos ni feriados.
      La solicitud no trae hora en Genesis, por eso la primera etapa se mide en días y no en horas. En verde o rojo: mejor o peor que el total ${esc(eq in ZONAS ? 'de la zona' : eq === TOTAL ? 'del país' : 'del equipo')}.</p></div>`;
}

// ---- rechazos del mes (tabla tc_rechazos): solicitudes creadas en el mes y rechazadas, con las reglas del motor
const RC_CATS = ['resc', 'manchas', 'mult', 'no', 'sd', 'analista'];
const RC_COLS = RC_CATS.filter((c) => c !== 'sd'); // "sin detalle" es mínimo: solo en los recuadros
function sumaRech(rows) {
  const o = { n: 0, motor: 0, cat: {}, regla: {}, causa: {} };
  for (const r of rows) {
    const n = +r.n;
    if (r.clase === 'cat') { o.n += n; o.cat[r.valor] = (o.cat[r.valor] || 0) + n; if (r.valor !== 'analista') o.motor += n; }
    else if (r.clase === 'regla') o.regla[r.valor] = (o.regla[r.valor] || 0) + n;
    else if (r.clase.startsWith('causa_')) { const k = r.clase.slice(6) + '|' + r.valor; o.causa[k] = (o.causa[k] || 0) + n; }
  }
  o.top = Object.entries(o.regla).sort((a, b) => b[1] - a[1])[0] || null;
  return o;
}
function cajaRechazos(eq) {
  const cab = `<div class="fm-cab"><h3>🚫 Rechazos del mes — solicitudes creadas en el mes</h3><span class="muted small">Por qué se rechaza, según las reglas del motor</span></div>`;
  if (!S.D.rech) return `<div class="caja">${cab}<p class="muted">Falta activar los rechazos del mes: hay que correr <b>supabase/2026-12-16_rechazos_mes.sql</b> en Supabase y volver a hacer la carga.</p></div>`;
  const ok_ = entraEn(eq), rows = S.D.rech.filter((r) => ok_(r.equipo, r.nit));
  if (!rows.length) return `<div class="caja">${cab}<p class="muted">${S.D.rech.length ? 'Sin rechazos en el mes para este equipo.' : 'Los rechazos aparecen con la próxima carga diaria.'}</p></div>`;
  const solDe = (f) => (S.D.tipos ? S.D.tipos.filter((r) => f(r.equipo, r.nit)).reduce((a, r) => a + +r.solicitudes, 0) : null);
  const T = sumaRech(rows), solT = solDe(ok_);
  const subs = eq === TOTAL ? [...CANALES, ...ZONAS['Zona 1'], ...ZONAS['Zona 2'], CORP] : eq === CDN ? [...CDNS, CORP] : eq in ZONAS ? ZONAS[eq] : [];
  const vista = S.rcVista === 'persona' || !subs.length ? 'persona' : 'equipo';
  const L = vista === 'equipo'
    ? subs.map((e) => { const f = entraEn(e); return { k: lbl(e), eq: e, o: sumaRech(rows.filter((r) => f(r.equipo, r.nit))), sol: solDe(f) }; })
    : Object.values(rows.reduce((G, r) => ((G[r.nit] ||= []).push(r), G), {})).map((l) => ({ k: l[0].promotor, eq: subs.length ? l[0].equipo : null, sin: l[0].nit.startsWith('(sin'),
      o: sumaRech(l), sol: solDe((e, n) => n === l[0].nit && ok_(e, n)) })).sort((a, b) => a.sin - b.sin || b.o.n - a.o.n);
  const tasa = (o, sol) => (sol ? o.n / sol : null), tT = tasa(T, solT);
  const vsT = (v) => (v == null ? '—' : `<span class="${tT == null ? '' : v > tT + 0.005 ? 'neg' : v < tT - 0.005 ? 'pos' : ''}">${fP(v, 0)}</span>`);
  const nC = (o, c) => (o.cat[c] ? fN(o.cat[c]) : '<span class="muted">—</span>');
  const fila = (g, tot) => `<td class="num" data-et="Solicitudes">${g.sol != null ? fN(g.sol) : '—'}</td>
    <td class="num" data-et="Rechazadas"><b>${fN(g.o.n)}</b> <span class="small">· ${tot ? fP(tasa(g.o, g.sol), 0) : vsT(tasa(g.o, g.sol))}</span></td>
    ${RC_COLS.map((c) => `<td class="num" data-et="${esc(VIVO_CAT[c][0])}">${nC(g.o, c)}</td>`).join('')}
    <td data-et="Regla más frecuente" class="small">${g.o.top ? `${esc(g.o.top[0])} <span class="muted">· ${fN(g.o.top[1])}</span>` : '<span class="muted">—</span>'}</td>`;
  const nomCol = vista === 'equipo' ? 'Equipo' : 'Asesor';
  const tabla = `<table class="t resp tdia rc-t"><thead><tr><th>${nomCol}</th><th class="num">Solicitudes</th><th class="num">Rechazadas<div class="th-sub"># · % de solicitudes</div></th>
      ${RC_COLS.map((c) => `<th class="num">${esc(VIVO_CAT[c][0])}</th>`).join('')}<th class="rc-regla">Regla más frecuente</th></tr></thead><tbody>
    ${L.filter((g) => g.o.n).map((g, i) => `<tr class="${g.sin ? 'salio' : ''}"><td data-et="${nomCol}">${vista === 'equipo' ? `<a href="#" data-ficha="${esc(g.eq)}">${esc(g.k)}</a>` : `<span class="muted">${i + 1}.</span> ${esc(g.k)}${g.eq ? ` <span class="muted small">· ${esc(nom(g.eq))}</span>` : ''}`}</td>${fila(g, false)}</tr>`).join('')}
    <tr class="tot"><td data-et="${nomCol}">${esc(eq in ZONAS ? 'Total ' + eq : lbl(eq))}</td>${fila({ o: T, sol: solT }, true)}</tr></tbody></table>`;
  const reglas = Object.entries(T.regla).sort((a, b) => b[1] - a[1]).slice(0, 12), maxR = reglas[0]?.[1] || 1;
  const causas = Object.entries(T.causa).sort((a, b) => b[1] - a[1]).slice(0, 10), maxC = causas[0]?.[1] || 1;
  const ctrl = subs.length ? `<div class="fila tipo-ctrl"><div class="seg" role="group" aria-label="Ver"><span>Ver</span>
    ${[['equipo', 'Por equipo'], ['persona', 'Por persona']].map(([k, t]) => `<button type="button" data-rcvista="${k}" class="${vista === k ? 'on' : ''}" aria-pressed="${vista === k}">${t}</button>`).join('')}</div></div>` : '';
  return `<div class="caja" id="hRech">${cab}
    <div class="cat-tiles">
      <div class="cat-t"><b>${fN(T.n)}</b><span>Rechazadas${tT != null ? ` · ${fP(tT, 0)} de ${fN(solT)} solicitudes` : ''}</span></div>
      ${RC_CATS.map((c) => `<div class="cat-t ${VIVO_CAT[c][1] || 'gris'}"><b>${fN(T.cat[c] || 0)}</b><span>${esc(VIVO_CAT[c][0])}${T.n ? ` · ${fP((T.cat[c] || 0) / T.n, 0)}` : ''}</span></div>`).join('')}
    </div>
    <div class="dos">
      <div><h4>Reglas del motor que más rechazan</h4>${reglas.length ? `<div class="barras-c rc-reglas">${reglas.map(([r, n]) => `<div class="bc"><span class="bc-n" title="${esc(r)}">${esc(r)}</span>
        <span class="bc-b"><i class="bad" style="width:${((n / maxR) * 100).toFixed(1)}%"></i></span><b>${fN(n)}<span class="rc-pct">${fP(T.motor ? n / T.motor : null, 0)}</span></b></div>`).join('')}</div>
        <p class="small muted">% de las ${fN(T.motor)} solicitudes rechazadas por el motor en las que aparece la regla. Una solicitud puede tener varias reglas.</p>` : '<p class="muted small">Sin detalle del motor.</p>'}</div>
      <div><h4>Cuando rechaza una sola regla</h4>${causas.length ? `<div class="barras-c">${causas.map(([k, n]) => { const [c, t] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
        return `<div class="bc"><span class="bc-n" title="${esc(t)}">${esc(t)}</span><span class="bc-b"><i class="${VIVO_CAT[c]?.[1] || 'gris'}" style="width:${((n / maxC) * 100).toFixed(1)}%"></i></span><b>${fN(n)}</b></div>`; }).join('')}</div>
        <ul class="small como-lee"><li>${etqCat('resc')} puede volver a aplicar cuando cambie el dato (edad, ingreso, estabilidad, disponible, mora, pagos).</li><li>${etqCat('manchas')} revisar en el cuadro de manchas.</li><li>${etqCat('no')} no cambia pronto.</li></ul>` : '<p class="muted small">Ninguna solicitud rechazada por una sola regla.</p>'}</div>
    </div>
    ${ctrl}<div class="tabla-wrap">${tabla}</div>
    <p class="small muted">Solicitudes creadas en el mes y rechazadas, según la bitácora de Genesis; la causa sale de las reglas del motor (sin las informativas), igual que en el Seguimiento del día.
      "${esc(VIVO_CAT.analista[0])}" incluye los rechazos del analista y del asesor. % de solicitudes en verde o rojo: menos o más rechazo que el total ${esc(eq in ZONAS ? 'de la zona' : eq === TOTAL ? 'del país' : 'del equipo')}.</p></div>`;
}

// ---- uso del monto disponible (tabla tc_disponible): Asalariado y Personal gobierno contra el disponible del motor
const DP_T = [['completo', 'Usaron todo', 'ok'], ['t75', '75% a 99%', 'info'], ['t50', '50% a 75%', 'warn'], ['t0', 'Menos de la mitad', 'bad'],
  ['mas', 'Más que el disponible', 'gris'], ['sd', 'Sin dato del motor', 'gris']];
function sumaDisp(rows) {
  const o = { n: 0, no: 0, t: {} };
  for (const [k] of DP_T) o.t[k] = 0;
  for (const r of rows) { o.n += +r.n; o.no += +r.no_usado; o.t[r.tramo] = (o.t[r.tramo] || 0) + +r.n; }
  o.comp = o.t.completo + o.t.t75 + o.t.t50 + o.t.t0;  // con dato comparable
  o.abajo = o.t.t75 + o.t.t50 + o.t.t0;
  o.pTodo = o.comp ? o.t.completo / o.comp : null;
  return o;
}
function cajaDisponible(eq) {
  const cab = `<div class="fm-cab"><h3>💰 Uso del monto disponible — Asalariado y Personal gobierno</h3><span class="muted small">Cuánto del disponible del cliente se le colocó</span></div>`;
  if (!S.D.disp) return `<div class="caja">${cab}<p class="muted">Falta activar el uso del monto disponible: hay que correr <b>supabase/2026-12-16_uso_disponible.sql</b> en Supabase y volver a hacer la carga.</p></div>`;
  const ok_ = entraEn(eq), rows = S.D.disp.filter((r) => ok_(r.equipo, r.nit));
  if (!rows.length) return `<div class="caja">${cab}<p class="muted">${S.D.disp.length ? 'Sin créditos de Asalariado ni Personal gobierno en el mes para este equipo.' : 'El uso del disponible aparece con la próxima carga diaria.'}</p></div>`;
  const T = sumaDisp(rows);
  const subs = eq === TOTAL ? [...CANALES, ...ZONAS['Zona 1'], ...ZONAS['Zona 2'], CORP] : eq === CDN ? [...CDNS, CORP] : eq in ZONAS ? ZONAS[eq] : [];
  const vista = S.dpVista === 'persona' || !subs.length ? 'persona' : 'equipo';
  const L = (vista === 'equipo'
    ? subs.map((e) => { const f = entraEn(e); return { k: lbl(e), eq: e, o: sumaDisp(rows.filter((r) => f(r.equipo, r.nit))) }; })
    : Object.values(rows.reduce((G, r) => ((G[r.nit] ||= []).push(r), G), {})).map((l) => ({ k: l[0].promotor, eq: subs.length ? l[0].equipo : null, sin: l[0].nit.startsWith('(sin'), o: sumaDisp(l) }))
      .sort((a, b) => a.sin - b.sin || b.o.no - a.o.no || b.o.n - a.o.n)).filter((g) => g.o.n);
  const vsT = (v) => (v == null ? '—' : `<span class="${T.pTodo == null ? '' : v >= T.pTodo + 0.005 ? 'pos' : v <= T.pTodo - 0.005 ? 'neg' : ''}">${fP(v, 0)}</span>`);
  const n0 = (v) => (v ? fN(v) : '<span class="muted">—</span>');
  const fila = (o, tot) => `<td class="num" data-et="Créditos"><b>${fN(o.n)}</b></td>
    <td class="num" data-et="Usaron todo">${o.comp ? `${fN(o.t.completo)} <span class="small">· ${tot ? fP(o.pTodo, 0) : vsT(o.pTodo)}</span>` : '<span class="muted">—</span>'}</td>
    <td class="num" data-et="Quedaron abajo">${n0(o.abajo)}</td><td class="num" data-et="Menos de la mitad">${n0(o.t.t0)}</td>
    <td class="num c" data-et="Disponible sin usar">${o.no ? `<b>${fC(o.no)}</b>` : '<span class="muted">—</span>'}</td>
    <td class="num" data-et="Más que el disponible">${n0(o.t.mas)}</td><td class="num" data-et="Sin dato del motor">${n0(o.t.sd)}</td>`;
  const nomCol = vista === 'equipo' ? 'Equipo' : 'Asesor';
  const tabla = `<table class="t resp tdia"><thead><tr><th>${nomCol}</th><th class="num">Créditos</th><th class="num">Usaron todo<div class="th-sub"># · % de los que tienen dato</div></th>
      <th class="num">Quedaron abajo</th><th class="num">Menos de la mitad</th><th class="num c">Disponible sin usar</th><th class="num">Más que el disponible</th><th class="num">Sin dato del motor</th></tr></thead><tbody>
    ${L.map((g, i) => `<tr class="${g.sin ? 'salio' : ''}"><td data-et="${nomCol}">${vista === 'equipo' ? `<a href="#" data-ficha="${esc(g.eq)}">${esc(g.k)}</a>` : `<span class="muted">${i + 1}.</span> ${esc(g.k)}${g.eq ? ` <span class="muted small">· ${esc(nom(g.eq))}</span>` : ''}`}</td>${fila(g.o, false)}</tr>`).join('')}
    <tr class="tot"><td data-et="${nomCol}">${esc(eq in ZONAS ? 'Total ' + eq : lbl(eq))}</td>${fila(T, true)}</tr></tbody></table>`;
  const ctrl = subs.length ? `<div class="fila tipo-ctrl"><div class="seg" role="group" aria-label="Ver"><span>Ver</span>
    ${[['equipo', 'Por equipo'], ['persona', 'Por persona']].map(([k, t]) => `<button type="button" data-dpvista="${k}" class="${vista === k ? 'on' : ''}" aria-pressed="${vista === k}">${t}</button>`).join('')}</div></div>` : '';
  const barra = `<div class="emb-bar tm-bar" role="img" aria-label="${DP_T.map(([k, t]) => `${t} ${T.t[k]}`).join(', ')}">${DP_T.filter(([k]) => T.t[k]).map(([k, t, c]) =>
    `<i class="${c}" style="flex:${T.t[k]}" title="${t}: ${T.t[k]}"></i>`).join('')}</div>
    <div class="emb-ley">${DP_T.map(([k, t, c]) => `<span><i class="tm ${c}"></i>${t} <b>${fN(T.t[k])}</b></span>`).join('')}</div>`;
  return `<div class="caja">${cab}
    <div class="cat-tiles">
      <div class="cat-t bad"><b>${fM(T.no)}</b><span>Disponible sin usar · ${fN(T.abajo)} créditos quedaron abajo</span></div>
      <div class="cat-t ok"><b>${fP(T.pTodo, 0)}</b><span>Usaron todo el disponible · ${fN(T.t.completo)} de ${fN(T.comp)}</span></div>
      <div class="cat-t"><b>${fN(T.n)}</b><span>Créditos de Asalariado y Personal gobierno</span></div>
    </div>
    ${barra}
    ${ctrl}<div class="tabla-wrap">${tabla}</div>
    <p class="small muted">Créditos del mes (CIT) de Asalariado y Personal gobierno: lo desembolsado contra el monto disponible del cliente según el motor (regla 406), que en esos productos es lo máximo que se le puede ofrecer.
      Usaron todo: desembolso entre 99% y 101% del disponible. Disponible sin usar: lo que faltó para llegar al disponible en los que quedaron abajo.
      "Más que el disponible" y "sin dato del motor" no entran en el % (vale la pena revisarlos). % en verde o rojo: más o menos que el total ${esc(eq in ZONAS ? 'de la zona' : eq === TOTAL ? 'del país' : 'del equipo')}.</p></div>`;
}

function cajaTipos(eq) {
  const cab = `<div class="fm-cab"><h3>🧾 Tipo de crédito — aporte por producto</h3><span class="muted small">El % es cuánto pesa cada producto en el total de cada etapa</span></div>`;
  if (!S.D.tipos) return `<div class="caja">${cab}<p class="muted">Falta activar el tipo de crédito: hay que correr <b>supabase/2026-12-15_tipos_credito.sql</b> en Supabase y volver a hacer la carga.</p></div>`;
  const ok_ = entraEn(eq), rows = S.D.tipos.filter((r) => ok_(r.equipo, r.nit));
  if (!rows.length) return `<div class="caja">${cab}<p class="muted">${S.D.tipos.length ? 'Sin solicitudes ni colocación en el mes para este equipo.' : 'Los tipos de crédito aparecen con la próxima carga.'}</p></div>`;
  const ord = S.tipoOrden || 'monto', vista = S.tipoVista || 'producto';
  const fmt = (k, v) => (k === 'monto' ? fM(v) : fN(v));
  const porTipo = {};
  for (const r of rows) (porTipo[r.tipo] ||= []).push(r);
  const L = Object.entries(porTipo).map(([t, rs]) => ({ t, ...sumaTipo(rs) })).sort((a, b) => b[ord] - a[ord] || b.formalizados - a.formalizados);
  const tot = sumaTipo(rows);
  const ctrl = `<div class="fila tipo-ctrl"><div class="seg" role="group" aria-label="Ver"><span>Ver</span>
      <button type="button" data-tvista="producto" class="${vista === 'producto' ? 'on' : ''}">Por producto</button><button type="button" data-tvista="persona" class="${vista === 'persona' ? 'on' : ''}">Por persona</button></div>
    <label class="mc-sel">${vista === 'persona' ? 'Medir' : 'Ordenar por'} <select id="tipoOrd">${TIPO_COLS.map(([k, l]) => `<option value="${k}" ${k === ord ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>`;
  let tabla;
  if (vista === 'producto') {
    const celdas = (o, pct) => TIPO_COLS.map(([k]) => (o[k] ? `<td class="num ${k === ord ? 'col-ord' : ''}" data-et="${TIPO_COLS.find((c) => c[0] === k)[1]}"><b>${fmt(k, o[k])}</b>${pct && tot[k] ? `<span class="c2">${fP(o[k] / tot[k])}</span>` : ''}</td>` : `<td class="num muted" data-et="${TIPO_COLS.find((c) => c[0] === k)[1]}">—</td>`)).join('')
      + `<td class="num" data-et="% aprobación">${o.solicitudes ? fP(o.aprobados / o.solicitudes) : '—'}</td><td class="num" data-et="% formalización">${o.aprobados ? fP(o.formalizados / o.aprobados) : '—'}</td>`;
    tabla = `<table class="t resp tdia tipos"><thead><tr><th>Producto</th>${TIPO_COLS.map(([k, l]) => `<th class="num ${k === ord ? 'col-ord' : ''}">${l}<div class="th-sub"># · % del total</div></th>`).join('')}<th class="num">% aprobación</th><th class="num">% formalización</th></tr></thead>
      <tbody>${L.map((x, i) => `<tr class="${x.t === 'SIN TIPO' ? 'salio' : ''}"><td data-et="Producto"><span class="muted">${i + 1}.</span> ${esc(tipoNom(x.t))}</td>${celdas(x, true)}</tr>`).join('')}
      <tr class="tot"><td data-et="Producto">Total</td>${celdas(tot, false)}</tr></tbody></table>`;
  } else {
    // por persona: cada celda es lo que esa persona hizo en ese producto y qué % es de su propio total
    const P = {};
    for (const r of rows) { const p = (P[r.nit] ||= { n: r.promotor, nit: r.nit, rs: [] }); p.rs.push(r); }
    const val = (o) => (o ? o[ord] : 0), dos = ord === 'monto' || ord === 'formalizados';
    const gente = Object.values(P).map((p) => { const t = sumaTipo(p.rs), m = {}; for (const x of L) m[x.t] = sumaTipo(p.rs.filter((r) => r.tipo === x.t)); return { ...p, t, m }; })
      .filter((p) => val(p.t) > 0).sort((a, b) => a.nit.startsWith('(sin') - b.nit.startsWith('(sin') || val(b.t) - val(a.t));
    const cols = L.filter((x) => gente.some((p) => val(p.m[x.t]) > 0)), totG = gente.reduce((a, p) => a + val(p.t), 0);
    const par = (o) => (ord === 'monto' ? `<b>${fM(o.monto)}</b><span class="c2">${fN(o.formalizados)} créd.</span>` : `<b>${fN(o.formalizados)} créd.</b><span class="c2">${fM(o.monto)}</span>`);
    const nomOrd = TIPO_COLS.find((c) => c[0] === ord)[1];
    tabla = gente.length ? `<table class="t resp tdia tipos"><thead><tr><th>Asesor</th><th class="num col-ord">Total<div class="th-sub">${dos ? 'C$ · # créditos' : esc(nomOrd)} · % del equipo</div></th>
      ${cols.map((x) => `<th class="num">${esc(tipoNom(x.t))}<div class="th-sub">${dos ? 'C$ · # · ' : ''}% de su total</div></th>`).join('')}</tr></thead><tbody>
      ${gente.map((p, i) => `<tr class="${p.nit.startsWith('(sin') ? 'salio' : ''}"><td data-et="Asesor"><span class="muted">${i + 1}.</span> ${esc(p.n)}</td>
        <td class="num col-ord" data-et="Total">${dos ? par(p.t) : `<b>${fmt(ord, val(p.t))}</b>`}<span class="c2">${fP(totG ? val(p.t) / totG : null)} del equipo</span></td>
        ${cols.map((x) => { const o = p.m[x.t], v = val(o); return v ? `<td class="num" data-et="${esc(tipoNom(x.t))}">${dos ? par(o) : `<b>${fmt(ord, v)}</b>`}<span class="c2">${fP(v / val(p.t))}</span></td>` : `<td class="num muted" data-et="${esc(tipoNom(x.t))}">—</td>`; }).join('')}</tr>`).join('')}
      <tr class="tot"><td>Total (${gente.length} personas)</td><td class="num">${dos ? par(sumaTipo(rows)) : fmt(ord, totG)}</td>${cols.map((x) => { const o = sumaTipo(rows.filter((r) => r.tipo === x.t)); return `<td class="num">${dos ? par(o) : fmt(ord, val(o))}</td>`; }).join('')}</tr>
      </tbody></table>` : `<p class="muted">Nadie tiene ${esc(nomOrd.toLowerCase())} en el mes.</p>`;
  }
  return `<div class="caja">${cab}${ctrl}<div class="tabla-wrap">${tabla}</div>
    <p class="small muted">${vista === 'persona' ? 'Las solicitudes, aprobados y rechazos salen del asesor de la bitácora; los formalizados y el C$, del promotor de la colocación.'
      : 'Aprobados = formalizados + aprobados sin formalizar + pre-análisis + TUD. Formalizados y C$ salen de la colocación del mes; las solicitudes, de las creadas en el mes.'}</p></div>`;
}

// ---- 2. ¿cuánta gente está colocando?
const RITMO = { diario: ['Casi todos los días', 'ok'], cada2: ['Cada 2 días', 'info'], cada3: ['Cada 3 días o más', 'warn'], sin: ['Sin colocar', 'bad'] };
// Constancia de la gente de una unidad: quién colocó y cada cuánto (semana en curso o mes). Si la semana no tiene días con datos, usa el mes.
function gente(eq, modoPedido) {
  const M = S.M, ok_ = entraEn(eq), sal = Object.fromEntries(S.D.sal.map((s) => [s.nit, s]));
  const habMes = M.cal.filter((c) => c.peso > 0 && c.fecha <= M.hasta).map((c) => c.fecha);
  const habSem = habMes.filter((f) => M.semDe[f] === M.semAct);
  let modo = modoPedido;
  const sinDiasSem = modo === 'semana' && !habSem.length;
  if (sinDiasSem) modo = 'mes';
  const per = modo === 'semana' ? new Set(habSem) : new Set(habMes), D = per.size;
  const A = {};
  for (const m of S.D.metasA) if (ok_(m.equipo, m.nit)) A[m.nit] = { nit: m.nit, nombre: m.nombre, equipo: M.destino(m.equipo), meta: +m.meta_monto, dias: new Set(), diasMes: new Set(), real: 0, n: 0, realMes: 0, nMes: 0 };
  for (const r of S.D.ases) if (ok_(r.equipo, r.nit)) {
    const a = (A[r.nit] ||= { nit: r.nit, nombre: r.promotor, equipo: M.destino(r.equipo), meta: 0, dias: new Set(), diasMes: new Set(), real: 0, n: 0, realMes: 0, nMes: 0 });
    a.realMes += +r.real; a.nMes += +r.creditos; if (+r.real > 0) a.diasMes.add(r.fecha);
    if (per.has(r.fecha) || (modo === 'mes')) { a.real += +r.real; a.n += +r.creditos; if (+r.real > 0 && per.has(r.fecha)) a.dias.add(r.fecha); }
  }
  const L = Object.values(A).filter((a) => !a.nit.startsWith('SIN NIT') || a.realMes);
  for (const a of L) {
    a.fuera = !!sal[a.nit] || a.nit.startsWith('SIN NIT');
    const n = a.dias.size;
    a.ritmo = !n ? 'sin' : D / n <= 1.15 ? 'diario' : D / n <= 2.3 ? 'cada2' : 'cada3';
  }
  L.sort((a, b) => a.fuera - b.fuera || b.dias.size - a.dias.size || b.real - a.real);
  return { L, act: L.filter((a) => !a.fuera), D, modo, sinDiasSem, sal };
}
function cajaGente(eq) {
  const M = S.M, { L, act, D, modo, sinDiasSem, sal } = gente(eq, S.hallModo || 'semana'), cuenta = (k) => act.filter((a) => a.ritmo === k).length;
  const prom = act.length ? act.reduce((s, a) => s + a.dias.size, 0) / act.length : 0;
  const tile = (k) => `<div class="tile r-${RITMO[k][1]}"><div class="big">${fN(cuenta(k))}</div><div class="t">${RITMO[k][0]}</div></div>`;
  const conMeta = L.some((a) => a.meta);
  const tabla = `<table class="t resp tdia"><thead><tr><th>Persona</th>${eq in ZONAS || [TOTAL, CDN].includes(eq) ? '<th>Equipo</th>' : ''}<th>Días con colocación</th><th>Ritmo</th>
      <th class="num">C$ ${modo === 'semana' ? 'semana' : 'mes'}</th><th class="num"># ${modo === 'semana' ? 'semana' : 'mes'}</th>${modo === 'semana' ? '<th class="num">C$ mes</th>' : ''}
      ${conMeta ? '<th class="num">Meta mes</th><th class="num">% de la meta</th>' : ''}</tr></thead><tbody>
    ${L.map((a) => `<tr class="${a.fuera ? 'salio' : ''}"><td data-et="Persona">${esc(a.nombre)}${sal[a.nit] ? ` <span class="etq">salió ${fFecha(sal[a.nit].fecha_salida)}</span>` : a.nit.startsWith('SIN NIT') ? ' <span class="etq">ya no está</span>' : ''}</td>
      ${eq in ZONAS || [TOTAL, CDN].includes(eq) ? `<td data-et="Equipo">${esc(nom(a.equipo))}</td>` : ''}
      <td data-et="Días con colocación"><span class="minibar"><i style="width:${D ? Math.min(100, (a.dias.size / D) * 100) : 0}%"></i></span> ${a.dias.size} de ${D}</td>
      <td data-et="Ritmo">${a.fuera ? '<span class="etq">salió</span>' : `<span class="etq ${RITMO[a.ritmo][1]}">${RITMO[a.ritmo][0]}</span>`}</td>
      <td class="num" data-et="C$">${fC(a.real)}</td><td class="num" data-et="#">${fN(a.n)}</td>${modo === 'semana' ? `<td class="num" data-et="C$ mes">${fC(a.realMes)}</td>` : ''}
      ${conMeta ? `<td class="num" data-et="Meta mes">${a.meta ? fC(a.meta) : '—'}</td><td class="num" data-et="% de la meta">${a.meta ? sem(a.realMes / a.meta, M.esperado) : '—'}</td>` : ''}</tr>`).join('')}
    </tbody></table>`;
  return `<div class="caja"><div class="fm-cab"><h3>Números — ¿cuánta gente está colocando?</h3>
      <div class="der"><div class="seg" role="group" aria-label="Período"><span>Ver</span>${[['semana', `Semana S${M.semAct}`], ['mes', 'Mes']].map(([k, t]) => `<button type="button" data-hmodo="${k}" class="${(S.hallModo || 'semana') === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      <span>${D} ${D === 1 ? 'día hábil' : 'días hábiles'} con datos${modo === 'semana' ? ' esta semana' : ' en el mes'}</span></div></div>
    ${sinDiasSem ? '<p class="small muted">La semana todavía no tiene días con datos: abajo, la constancia del mes.</p>' : ''}
    <div class="tiles">${tile('diario')}${tile('cada2')}${tile('cada3')}${tile('sin')}
      <div class="tile r-navy"><div class="big">${fN1(prom)}</div><div class="t">días con colocación en promedio (de ${D})</div></div></div>
    ${!L.length ? '<p class="muted">Sin personas con meta o colocación en el mes.</p>' : L.length > 15 ? `<details class="gente"><summary>Ver las ${L.length} personas</summary><div class="tabla-wrap">${tabla}</div></details>` : `<div class="tabla-wrap">${tabla}</div>`}
    <p class="small muted">Ritmo = días hábiles con datos ÷ días que colocó: casi todos los días (hasta 1.15), cada 2 días (hasta 2.3), cada 3 o más. Las personas que salieron no cuentan en los totales.</p></div>`;
}

// ---- 3. hallazgos de la semana
const hijosHall = (eq) => (eq === TOTAL ? [...TARJETAS, ...CDNS] : eq === CDN ? ['Zona 1', 'Zona 2', ...CDNS] : eq in ZONAS ? CDNS.filter((e) => zonaDe(e) === eq) : []);
function cajaHallazgos(eq) {
  const M = S.M, c = compromiso(eq, M.semAct) || {}, propio = ![TOTAL, CDN].includes(eq), ed = propio && puedeEditar(eq) && !M.mesCerrado, dis = ed ? '' : 'disabled';
  const quien = (x) => (x?.actualizado_por && S.nombres?.[x.actualizado_por] ? `${esc(S.nombres[x.actualizado_por])} · ` : '') + (x?.actualizado_en ? new Date(x.actualizado_en).toLocaleString('es-NI', { dateStyle: 'short', timeStyle: 'short' }) : '');
  const hs = hijosHall(eq), items = hs.map((h) => [h, compromiso(h, M.semAct)]).filter(([, x]) => x && (x.hallazgo1 || x.hallazgo2 || x.hallazgo3));
  const sin = hs.filter((h) => !items.some(([e]) => e === h)).map(nom);
  return `<div class="caja"><div class="fm-cab"><h3>Hallazgos de la semana S${M.semAct}</h3><span class="muted small">${propio ? (ed ? '✎ Lo llena el equipo' : 'Solo lectura') : 'Lo que reportan sus equipos'}</span></div>
    ${propio ? `<form id="fHall" class="hall">
      <p class="small muted">Máximo 3. ¿Por qué se dio el resultado? No el número: la causa.</p>
      ${[1, 2, 3].map((i) => `<label class="hall-fila"><span class="k">${i}</span><textarea id="h${i}" rows="2" maxlength="300" placeholder="${i === 1 ? 'Ej.: bajó la formalización porque…' : ''}" ${dis}>${esc(c['hallazgo' + i])}</textarea></label>`).join('')}
      <div class="fila">${ed ? '<button class="btn">Guardar hallazgos</button>' : ''}${c.actualizado_en ? `<span class="small muted">Último cambio: ${quien(c)}</span>` : ''}
        ${c.validado ? '<span class="etq ok">Ficha validada: si cambia algo, la validación se quita</span>' : ''}</div></form>` : ''}
    ${hs.length ? `<div class="hall-hijos"><h4>${propio ? 'Lo que reportan sus CDN' : 'Por equipo'}</h4>
      ${items.length ? items.map(([h, x]) => `<div class="hh"><b><a href="#" data-ficha="${esc(h)}">${esc(nom(h))}</a></b><ol>${[x.hallazgo1, x.hallazgo2, x.hallazgo3].filter(Boolean).map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
        <small class="muted">${quien(x)}</small></div>`).join('') : '<p class="muted small">Todavía ninguno cargó hallazgos esta semana.</p>'}
      ${sin.length && items.length ? `<p class="muted small">Sin hallazgos: ${esc(sin.join(', '))}</p>` : ''}</div>` : ''}</div>`;
}

function pintarHallazgos() {
  if (!S.M.U[S.ficha]) S.ficha = TOTAL;
  const eq = S.ficha;
  if (!S.nombres) { S.nombres = {}; sb.from('tc_perfiles').select('id,nombre').then((r) => { for (const p of r.data || []) S.nombres[p.id] = p.nombre; if (S.vista === 'hallazgos') pintar(); }); }
  const V = $('vHallazgos');
  V.innerHTML = `${navEquipo(eq)}
    ${cajaTipos(eq)}
    ${cajaTiempos(eq)}
    ${cajaRechazos(eq)}
    ${cajaDisponible(eq)}
    ${cajaGente(eq)}
    ${cajaHallazgos(eq)}
    ${cajaAcciones(eq).replace('<h3>Acciones</h3>', `<div class="fm-cab"><h3>Acciones y seguimiento</h3><span class="muted small">${puedeEditar(eq) ? '✎ Agregue todas las que necesiten' : ''}</span></div>`)}`;
  $('selFicha').onchange = (e) => { S.ficha = e.target.value; pintar(); };
  V.querySelectorAll('[data-ficha]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); S.ficha = el.dataset.ficha; pintar(); }));
  V.querySelectorAll('[data-tvista]').forEach((b) => (b.onclick = () => { S.tipoVista = b.dataset.tvista; pintar(); }));
  V.querySelectorAll('[data-tmvista]').forEach((b) => (b.onclick = () => { S.tmVista = b.dataset.tmvista; pintar(); }));
  V.querySelectorAll('[data-rcvista]').forEach((b) => (b.onclick = () => { S.rcVista = b.dataset.rcvista; pintar(); }));
  V.querySelectorAll('[data-dpvista]').forEach((b) => (b.onclick = () => { S.dpVista = b.dataset.dpvista; pintar(); }));
  V.querySelectorAll('[data-hmodo]').forEach((b) => (b.onclick = () => { S.hallModo = b.dataset.hmodo; pintar(); }));
  const to = $('tipoOrd'); if (to) to.onchange = (e) => { S.tipoOrden = e.target.value; pintar(); };
  const f = $('fHall');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const t = (i) => $('h' + i).value.trim() || null;
    try {
      ok(await sb.from('tc_compromisos_semana').upsert({ mes: S.D.mes, semana: S.M.semAct, equipo: eq, hallazgo1: t(1), hallazgo2: t(2), hallazgo3: t(3) }));
      toast('Hallazgos guardados'); await cargar();
    } catch (err) { toast('No se guardó: ' + errMsg(err), 5000); }
  };
  conectarAcciones(eq, V);
}


function cajaEmbudo(eq) {
  const bases = baseDe(eq), M = S.M;
  const e = embudoDe(eq), aprob = e.aprobados;
  const pasos = [['Solicitudes', e.solicitudes], ['Aprobados', aprob], ['· Formalizados', e.formalizados], ['· Aprobados sin formalizar', e.aprobados_sin_formalizar],
    ['· Pre-análisis', e.pre_analisis], ['· TUD', e.tud], ['Rechazados', e.rechazados], ['En análisis', e.en_analisis]];
  const max = Math.max(1, ...pasos.map((p) => p[1]));
  return `<div class="caja"><h3>Embudo de solicitudes</h3><div class="embudo">${pasos.map(([t, v]) =>
    `<div class="paso"><span>${t}</span><div class="b" style="width:${(v / max) * 100}%"></div><span class="num">${fN(v)}</span></div>`).join('')}</div>
    <p class="small"><b>% formalización: ${fP(aprob ? e.formalizados / aprob : null)}</b> <span class="muted">(formalizados ÷ aprobados; los aprobados incluyen formalizados, sin formalizar, pre-análisis y TUD)</span></p></div>`;
}

function cajaMedios(eq) {
  const bases = baseDe(eq), m = {};
  for (const r of S.D.med) if (bases.includes(r.equipo)) {
    const x = (m[r.medio] ||= { medio: r.medio, solicitudes: 0, formalizados: 0, monto: 0 });
    x.solicitudes += +r.solicitudes; x.formalizados += +r.formalizados; x.monto += +r.monto;
  }
  const todos = Object.values(m).sort((a, b) => b.monto - a.monto);
  const l = S.medio ? todos.filter((x) => x.medio === S.medio) : todos;
  return `<div class="caja"><h3>Medios de captación</h3>
    <select id="selMedio" style="max-width:300px;margin-bottom:8px"><option value="">Todos los medios</option>${todos.map((x) => `<option ${x.medio === S.medio ? 'selected' : ''}>${esc(x.medio)}</option>`).join('')}</select>
    <div class="tabla-wrap" style="max-height:340px"><table class="t resp"><thead><tr><th>Medio</th><th class="num">Solicitudes</th><th class="num">Formalizados</th><th class="num">Monto</th><th class="num">% conversión</th></tr></thead>
    <tbody>${l.map((x) => `<tr><td data-et="Medio">${esc(x.medio)}</td><td class="num" data-et="Solicitudes">${fN(x.solicitudes)}</td><td class="num" data-et="Formalizados">${fN(x.formalizados)}</td>
      <td class="num" data-et="Monto">${fC(x.monto)}</td><td class="num" data-et="% conversión">${x.solicitudes ? fP(x.formalizados / x.solicitudes) : '—'}</td></tr>`).join('')}</tbody></table></div>
    <p class="small muted">"SIN MEDIO": solicitudes sin medio registrado en Genesis. El medio suele llenarse cuando la solicitud avanza, por eso la conversión de los medios con nombre sale alta.</p></div>`;
}

function cajaAcciones(eq) {
  const ed = puedeEditar(eq), l = accionesDe(eq);
  const fila = (a) => `<tr><td data-et="Acción">${a.principal ? `<span class="etq ok">#${a.principal}</span> ` : ''}${esc(a.texto)} ${etqVenc(a.venc)}${a.comentario ? `<div class="small muted">${esc(a.comentario)}</div>` : ''}</td>
    <td data-et="Responsable">${esc(a.responsable)}</td><td data-et="Inicio – fin" class="num">${fFecha(a.fecha_inicio)} – ${fFecha(a.fecha_fin)}</td>
    <td data-et="Estado">${esc(a.estado)}</td><td class="num" data-et="Meta">${fN(a.meta)}</td><td class="num" data-et="Real">${fN(a.real)}</td>
    <td>${ed ? `<button class="btn lin mini" data-acc="${a.id}">Editar</button>` : ''}</td></tr>`;
  return `<div class="caja"><h3>Acciones</h3>
    ${l.length ? `<div class="tabla-wrap"><table class="t resp"><thead><tr><th>Acción</th><th>Responsable</th><th class="num">Inicio – fin</th><th>Estado</th><th class="num">Meta</th><th class="num">Real</th><th></th></tr></thead>
    <tbody>${l.map(fila).join('')}</tbody></table></div>` : '<p class="small muted">Sin acciones registradas.</p>'}
    ${ed ? `<details id="detAcc" style="margin-top:10px"><summary class="btn lin mini" style="display:inline-block">+ Nueva acción</summary>
      <form id="fAcc" class="form-grid" style="margin-top:10px"><input type="hidden" id="aId">
        <label class="ancho2">Acción<input id="aTexto" required maxlength="300"></label>
        <label>Responsable<input id="aResp" maxlength="120"></label>
        <label>Fecha de inicio<input id="aIni" type="date"></label><label>Fecha de fin<input id="aFin" type="date"></label>
        <label>Estado<select id="aEst"><option>pendiente</option><option>en curso</option><option>hecha</option><option>no se hizo</option></select></label>
        <label>Meta<input id="aMeta" type="number" step="any"></label><label>Real<input id="aReal" type="number" step="any"></label>
        <label>Principal en el marcador<select id="aPrin"><option value="">No</option><option>1</option><option>2</option><option>3</option></select></label>
        <label class="ancho2">Comentario<input id="aCom" maxlength="300"></label>
        <div class="ancho2 fila"><button class="btn">Guardar acción</button><button type="button" class="btn lin" id="aBorrar" hidden>Borrar</button></div>
      </form></details>` : ''}</div>`;
}

function conectarAcciones(eq, cont = $('vHallazgos')) {
  const f = $('fAcc'); if (!f) return;
  const campos = { aTexto: 'texto', aResp: 'responsable', aIni: 'fecha_inicio', aFin: 'fecha_fin', aEst: 'estado', aMeta: 'meta', aReal: 'real', aPrin: 'principal', aCom: 'comentario' };
  cont.querySelectorAll('[data-acc]').forEach((b) => (b.onclick = () => {
    const a = S.D.acc.find((x) => x.id === +b.dataset.acc);
    $('aId').value = a.id; for (const [id, k] of Object.entries(campos)) $(id).value = a[k] ?? '';
    $('aBorrar').hidden = false; $('detAcc').open = true; $('aTexto').focus();
  }));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const row = { equipo: eq };
    for (const [id, k] of Object.entries(campos)) { const v = $(id).value.trim(); row[k] = v === '' ? null : ['meta', 'real', 'principal'].includes(k) ? +v : v; }
    try {
      // una sola acción por número de "principal" en el equipo
      if (row.principal) for (const o of S.D.acc.filter((x) => x.equipo === eq && x.principal === row.principal && x.id !== +$('aId').value))
        ok(await sb.from('tc_acciones').update({ principal: null }).eq('id', o.id));
      if ($('aId').value) ok(await sb.from('tc_acciones').update(row).eq('id', +$('aId').value));
      else ok(await sb.from('tc_acciones').insert(row));
      toast('Acción guardada'); await cargar();
    } catch (err) { toast('No se guardó: ' + errMsg(err), 5000); }
  };
  $('aBorrar').onclick = async () => {
    if (!confirm('¿Borrar esta acción?')) return;
    try { ok(await sb.from('tc_acciones').delete().eq('id', +$('aId').value)); toast('Acción borrada'); await cargar(); } catch (err) { toast('Error: ' + errMsg(err), 5000); }
  };
}

function cajaAsesores(eq) {
  const M = S.M, bases = baseDe(eq), A = {};
  const entra = (equipo, nit) => bases.includes(equipo) || (equipo === CORP && S.D.corpZonas[nit] === eq);
  const salidas = Object.fromEntries(S.D.sal.map((s) => [s.nit, s]));
  for (const m of S.D.metasA) if (entra(m.equipo, m.nit)) A[m.nit] = { nit: m.nit, nombre: m.nombre, equipo: M.destino(m.equipo), meta: +m.meta_monto, metaN: +m.meta_creditos, real: 0, creditos: 0, dias: new Set() };
  for (const r of S.D.ases) if (entra(r.equipo, r.nit)) {
    const a = (A[r.nit] ||= { nit: r.nit, nombre: r.promotor, equipo: M.destino(r.equipo), meta: 0, metaN: 0, real: 0, creditos: 0, dias: new Set() });
    a.real += +r.real; a.creditos += +r.creditos; if (+r.real > 0) a.dias.add(r.fecha);
  }
  // Sin cédula en el PPTO ("PEDIR NIT") = ya no está; su meta sigue sumando al equipo
  for (const a of Object.values(A)) a.fuera = a.nit.startsWith('SIN NIT');
  const l = Object.values(A).sort((a, b) => a.fuera - b.fuera || b.real - a.real);
  l.filter((a) => !a.fuera).forEach((a, i) => (a.rank = i + 1));
  const e = M.esperado;
  return `<div class="caja"><h3>Números del equipo (${l.filter((a) => !a.fuera).length} asesores)</h3><div class="tabla-wrap"><table class="t resp"><thead><tr>
    <th>#</th><th>Asesor</th>${eq in ZONAS || [TOTAL, CDN].includes(eq) ? '<th>Equipo</th>' : ''}<th class="num">Colocación</th><th class="num">Meta</th><th class="num">% mes</th><th class="num">% a la fecha</th>
    <th class="num">Debería llevar</th><th class="num">Créditos</th><th class="num">Meta #</th><th class="num">% # mes</th><th class="num">% # a la fecha</th><th class="num">Días que colocó</th></tr></thead><tbody>
    ${l.map((a) => { const s = salidas[a.nit]; return `<tr class="${s || a.fuera ? 'salio' : ''}"><td data-et="Ranking">${a.rank ?? '—'}</td>
      <td data-et="Asesor">${esc(a.nombre)}${s ? ` <span class="etq">salió ${fFecha(s.fecha_salida)}</span>` : a.fuera ? ' <span class="etq">ya no está</span>' : ''}</td>
      ${eq in ZONAS || [TOTAL, CDN].includes(eq) ? `<td data-et="Equipo">${esc(a.equipo)}</td>` : ''}
      <td class="num" data-et="Colocación">${fC(a.real)}</td><td class="num" data-et="Meta">${a.meta ? fC(a.meta) : '—'}</td>
      <td class="num" data-et="% mes">${a.meta ? sem(a.real / a.meta, e) : '—'}</td><td class="num" data-et="% a la fecha">${a.meta ? fP(a.real / (a.meta * e)) : '—'}</td>
      <td class="num" data-et="Debería llevar">${a.meta ? fC(a.meta * e) : '—'}</td><td class="num" data-et="Créditos">${fN(a.creditos)}</td>
      <td class="num" data-et="Meta #">${a.metaN ? fN(a.metaN) : '—'}</td><td class="num" data-et="% # mes">${a.metaN ? sem(a.creditos / a.metaN, e) : '—'}</td>
      <td class="num" data-et="% # a la fecha">${a.metaN ? fP(a.creditos / (a.metaN * e)) : '—'}</td><td class="num" data-et="Días que colocó">${a.dias.size}</td></tr>`; }).join('')}
    </tbody></table></div>${S.D.metasA.length ? '' : '<p class="small muted">Las metas por asesor aparecen cuando el administrador sube el Excel de PPTO del mes.</p>'}</div>`;
}

// ------------------------------------------------------------------ cumplimiento de compromiso
// El compromiso de la semana es la suma del compromiso del día (pestaña Compromiso del día), como en la tabla MCI de la ficha.
// "Real de lo comprometido" cuenta solo a los equipos y días que se comprometieron y ya tienen dato (peras con peras).
const ORDEN_CUMP = [TOTAL, ...CANALES, CDN, 'Zona 1', ...ZONAS['Zona 1'], 'Zona 2', ...ZONAS['Zona 2'], CORP];
const labCump = (e) => esc(e in ZONAS ? 'Total ' + e : lbl(e));
const clsCump = (e) => (e === TOTAL ? 'tot' : esHoja(e) ? '' : 'sub');
function cumpleSemana(eq, s) {
  const M = S.M, sm = M.semanas[s]; if (!sm) return null;
  const dias = M.cal.filter((c) => c.semana === s && c.peso > 0).map((c) => c.fecha);
  let comp = 0, compN = 0, compCorte = 0, compNCorte = 0, real = 0, realN = 0, n = 0;
  for (const d of dias) for (const h of hojas(eq)) {
    const r = cdDe(d, h); if (r?.monto == null) continue;
    n++; comp += +r.monto; compN += +(r.creditos || 0);
    if (d <= M.hasta) { const x = M.U[h]?.dias[d]; compCorte += +r.monto; compNCorte += +(r.creditos || 0); real += x?.real || 0; realN += x?.creditos || 0; }
  }
  const w = semanaDe(eq, s), empezo = sm.desde <= M.hasta, cerrada = dias.every((d) => d <= M.hasta);
  return { s, sm, meta: w.meta, metaN: w.metaN, esperado: cerrada ? 1 : w.esperado, realSem: empezo ? w.real : null, credSem: empezo ? w.creditos : null,
    comp: n ? comp : null, compN: n && compN ? compN : null, compCorte, compNCorte, real, realN, n, cerrada, empezo,
    pctComp: compCorte ? real / compCorte : null, pctCompN: compNCorte ? realN / compNCorte : null,
    pctMeta: empezo && w.meta ? w.real / w.meta : null, pctMetaN: empezo && w.metaN ? w.creditos / w.metaN : null,
    cumplio: n && cerrada && compCorte ? real >= compCorte : null, validado: !!compromiso(eq, s)?.validado };
}
const marcaCump = (x) => (!x.n ? '<span class="muted">sin compromiso</span>' : !x.cerrada ? '<span class="etq info">en curso</span>'
  : x.cumplio ? '<span class="etq ok">✔ Cumplió</span>' : '<span class="etq bad">✘ No cumplió</span>');
// Resumen de una semana: cuántos equipos cumplieron (entre los que no son totales) y % de la meta del país
function resumenCump(eqs, s) {
  const X = eqs.filter((e) => e !== TOTAL).map((e) => cumpleSemana(e, s)), t = cumpleSemana(TOTAL, s);
  return { con: X.filter((x) => x.n).length, cumplen: X.filter((x) => x.cumplio).length, de: X.length, pctMeta: t?.pctMeta, t };
}
function tablaCumpSemana(eqs, s) {
  const filas = eqs.map((e) => {
    const x = cumpleSemana(e, s); if (!x) return '';
    return `<tr class="${clsCump(e)}"><td data-et="Equipo">${labCump(e)}${x.validado ? ' <span class="etq ok" title="Compromiso semanal validado por Gerencia">✓</span>' : ''}</td>
      <td class="num" data-et="Meta semana">${fC(x.meta)}</td>
      <td class="num c" data-et="Compromiso">${x.n ? fC(x.comp) : '<span class="muted">—</span>'}${x.n && !x.cerrada && x.compCorte !== x.comp ? `<div class="small muted">${fC(x.compCorte)} con dato</div>` : ''}</td>
      <td class="num" data-et="Real de lo comprometido">${x.n ? fC(x.real) : '—'}</td>
      <td class="num c" data-et="% del compromiso">${x.pctComp != null ? sem(x.pctComp, 1) : '—'}</td>
      <td data-et="¿Cumplió?">${marcaCump(x)}</td>
      <td class="num" data-et="Real de la semana">${x.realSem != null ? fC(x.realSem) : '—'}</td>
      <td class="num" data-et="% de la meta">${x.pctMeta != null ? sem(x.pctMeta, x.esperado) : '—'}</td>
      <td class="num" data-et="Créditos real / meta">${x.credSem != null ? `${fN(x.credSem)} / ${fN1(x.metaN)}` : '—'}</td>
      <td class="num" data-et="% meta créditos">${x.pctMetaN != null ? sem(x.pctMetaN, x.esperado) : '—'}</td>
      <td class="num" data-et="Créditos comprometidos">${x.compN ? `${fN(x.compN)}${x.pctCompN != null ? ' · ' + sem(x.pctCompN, 1) : ''}` : '—'}</td></tr>`;
  }).join('');
  return `<div class="tabla-wrap"><table class="t resp fm tdia"><thead><tr><th>Equipo</th><th class="num">Meta semana</th><th class="num c">Compromiso Σ días</th>
    <th class="num">Real de lo comprometido</th><th class="num c">% del compromiso</th><th>¿Cumplió?</th><th class="num">Real de la semana</th><th class="num">% de la meta</th>
    <th class="num">Créditos real / meta</th><th class="num">% meta créditos</th><th class="num">Créditos comprometidos · %</th></tr></thead><tbody>${filas}</tbody></table></div>`;
}
const notaCump = `<p class="small muted">Compromiso = suma de lo que cada equipo comprometió en la pestaña Compromiso. % del compromiso = lo colocado por los equipos en los días que se comprometieron ÷ lo comprometido para esos días.
  % de la meta = todo lo colocado en la semana ÷ meta de la semana. ✓ junto al nombre: compromiso semanal validado por Gerencia.</p>`;

// Marcador: semana anterior en una tabla (como el tablero 4DX de referencia)
function detSemAnt(ss) {
  const M = S.M, s = ss === M.semAct ? M.semAnt : ss - 1;
  if (!s || s < 1 || !M.semanas[s]) return '';
  const r = resumenCump(TARJETAS, s);
  return `<details class="caja det" id="detSemAnt" ${S.semAntAbierta ? 'open' : ''}><summary><b>Semana anterior S${s} · ${rango(M.semanas[s])}:</b>
      ${r.con ? `${r.cumplen} de ${r.de} equipos cumplieron su compromiso` : 'ningún equipo cargó compromiso del día'} · ${fP(r.pctMeta)} de la meta del país</summary>
    ${tablaCumpSemana([TOTAL, ...TARJETAS], s)}${notaCump}
    <p class="small"><a href="#" data-vista="cumplimiento">Ver el detalle por CDN en la pestaña Cumplimiento →</a></p></details>`;
}

function pintarCumplimiento() {
  const M = S.M, empezadas = Object.values(M.semanas).filter((w) => w.desde <= M.hasta).map((w) => w.semana);
  if (!empezadas.includes(S.cumpSem)) S.cumpSem = M.semAnt >= 1 && empezadas.includes(M.semAnt) ? M.semAnt : empezadas[empezadas.length - 1];
  const s = S.cumpSem, sm = M.semanas[s], r = resumenCump(ORDEN_CUMP.filter((e) => esHoja(e)).concat(TOTAL), s);
  const barra = `<div class="mc-barra"><div class="seg" role="group" aria-label="Semana"><span>Semana</span>${empezadas.map((w) => `<button type="button" data-csem="${w}" class="${w === s ? 'on' : ''}">S${w}${w === M.semAct && !M.mesCerrado ? ' (en curso)' : ''}</button>`).join('')}</div>
    <span class="chip">Datos al <b>${fFecha(M.hasta)}</b></span></div>`;
  const t = r.t;
  $('vCumplimiento').innerHTML = barra + `
    <div class="kpis">
      <div class="kpi"><div class="et">Equipos que cumplieron · S${s}</div><div class="cifra">${t?.cerrada && r.con ? `${r.cumplen} <small>de ${r.con}</small>` : '—'}</div><div class="small">${!r.con ? 'ningún equipo cargó compromiso del día' : t?.cerrada ? `de los que se comprometieron (${r.con} de ${r.de} equipos)` : 'la semana sigue en curso'}</div></div>
      <div class="kpi"><div class="et">Compromiso del país</div><div class="cifra">${t?.n ? fM(t.comp) : '—'}</div><div class="small">${t?.n ? `${fN(t.n)} compromisos diarios cargados` : 'sin compromisos'}</div></div>
      <div class="kpi"><div class="et">% del compromiso cumplido</div><div class="cifra">${t?.pctComp != null ? sem(t.pctComp, 1) : '—'}</div><div class="small">${t?.n ? `${fC(t.real)} de ${fC(t.compCorte)} con dato` : ''}</div></div>
      <div class="kpi"><div class="et">% de la meta de la semana</div><div class="cifra">${t?.pctMeta != null ? sem(t.pctMeta, t.esperado) : '—'}</div><div class="small">${t ? `${fC(t.realSem)} de ${fC(t.meta)}` : ''}</div></div>
    </div>
    <div class="caja" id="cumpSem"><div class="fm-cab"><h3>¿Cumplió su compromiso? — S${s} · ${rango(sm)}</h3>
      <div class="der"><span class="muted small">${t?.cerrada ? 'Semana completa' : `En curso: se compara lo comprometido hasta el ${fFecha(M.hasta)}`}</span>
      <button type="button" class="btn lin mini" data-foto="cumpSem" data-html2canvas-ignore title="Descargar esta tabla como imagen">📷 Foto</button></div></div>
      ${tablaCumpSemana(ORDEN_CUMP, s)}${notaCump}</div>
    ${cajaHistorialCump()}
    ${cajaCumpleDia(s)}
    ${cajaAccionesSemana(s)}`;
  const V = $('vCumplimiento');
  V.querySelectorAll('[data-csem]').forEach((b) => (b.onclick = () => { S.cumpSem = +b.dataset.csem; pintar(); }));
  V.querySelectorAll('[data-foto]').forEach((b) => (b.onclick = () => foto(b.dataset.foto, `Cumplimiento_S${s}_${M.hasta}`)));
  V.querySelectorAll('[data-ficha]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); S.ficha = el.dataset.ficha; S.vista = 'ficha'; pintar(); }));
}

// 2. Historial del mes: cada equipo semana por semana, compromiso contra lo logrado
function cajaHistorialCump() {
  const M = S.M, ws = Object.values(M.semanas).filter((w) => w.desde <= M.hasta).map((w) => w.semana);
  const filas = ORDEN_CUMP.map((e) => {
    let sc = 0, sr = 0, cum = 0, cer = 0;
    const tds = ws.map((s) => {
      const x = cumpleSemana(e, s), et = `S${s}`;
      if (!x.n) return `<td class="num muted" data-et="${et}"><span class="c2">${fM(x.realSem)}</span>sin comp.</td>`;
      sc += x.compCorte; sr += x.real;
      if (x.cerrada) { cer++; if (x.cumplio) cum++; }
      return `<td class="num" data-et="${et}" title="Comprometió ${fC(x.comp)} · real de lo comprometido ${fC(x.real)}"><span class="c2">${fM(x.real)} / ${fM(x.compCorte)}</span>${x.pctComp != null ? sem(x.pctComp, 1) : ''}${x.cerrada ? (x.cumplio ? ' ✔' : ' ✘') : ''}</td>`;
    }).join('');
    return `<tr class="${clsCump(e)}"><td data-et="Equipo"><a href="#" data-ficha="${esc(e)}">${labCump(e)}</a></td>${tds}
      <td class="num" data-et="Semanas cumplidas">${cer ? `<b>${cum}</b> de ${cer}` : '—'}</td><td class="num" data-et="% del compromiso del mes">${sc ? sem(sr / sc, 1) : '—'}</td></tr>`;
  }).join('');
  return `<div class="caja"><div class="fm-cab"><h3>Historial del mes — compromiso vs real, semana a semana</h3><span class="muted small">Cada celda: real de lo comprometido / comprometido (con dato) · ✔ cumplió · ✘ no cumplió</span></div>
    <div class="tabla-wrap"><table class="t resp fm tdia sxs"><thead><tr><th>Equipo</th>${ws.map((s) => `<th class="num">S${s}<div class="th-sub">${rango(M.semanas[s])}</div></th>`).join('')}
      <th class="num">Semanas cumplidas</th><th class="num">% del compromiso del mes</th></tr></thead><tbody>${filas}</tbody></table></div>
    <p class="small muted">Sirve para ver quién cumple de forma constante. Una semana en curso no cuenta como cumplida ni como no cumplida.</p></div>`;
}

// 4. Acciones de la semana: las que vencían en esa semana, cómo terminaron
function cajaAccionesSemana(s) {
  const M = S.M, sm = M.semanas[s], hoy = hoyManagua();
  const L = S.D.acc.filter((a) => a.fecha_fin && a.fecha_fin >= sm.desde && a.fecha_fin <= sm.hasta);
  const abierta = (a) => !['hecha', 'no se hizo'].includes(a.estado);
  const por = {};
  for (const a of L) (por[a.equipo] ||= []).push(a);
  const pos = (e) => { const i = ORDEN_CUMP.indexOf(e); return i < 0 ? 99 : i; };
  const eqs = Object.keys(por).sort((a, b) => pos(a) - pos(b) || a.localeCompare(b));
  const cuenta = (l) => ({ n: l.length, hechas: l.filter((a) => a.estado === 'hecha').length, nose: l.filter((a) => a.estado === 'no se hizo').length,
    venc: l.filter((a) => abierta(a) && a.fecha_fin < hoy).length, abiertas: l.filter((a) => abierta(a) && a.fecha_fin >= hoy).length });
  const fila = (t, c, cls = '') => `<tr class="${cls}"><td data-et="Equipo">${t}</td><td class="num" data-et="Vencían en la semana">${fN(c.n)}</td>
    <td class="num" data-et="Hechas"><b class="pos">${fN(c.hechas)}</b></td><td class="num" data-et="No se hicieron">${c.nose ? `<b class="neg">${fN(c.nose)}</b>` : '0'}</td>
    <td class="num" data-et="Vencidas sin cerrar">${c.venc ? `<span class="etq bad">${fN(c.venc)}</span>` : '0'}</td><td class="num" data-et="Abiertas a tiempo">${fN(c.abiertas)}</td>
    <td class="num" data-et="% hechas">${c.n ? sem(c.hechas / c.n, 1) : '—'}</td></tr>`;
  const pend = L.filter((a) => abierta(a) && a.fecha_fin < hoy || a.estado === 'no se hizo').sort((a, b) => pos(a.equipo) - pos(b.equipo));
  return `<div class="caja"><div class="fm-cab"><h3>Acciones de la semana S${s} · ${rango(sm)}</h3><span class="muted small">Acciones cuya fecha de fin caía en la semana</span></div>
    ${L.length ? `<div class="tabla-wrap"><table class="t resp fm tdia"><thead><tr><th>Equipo</th><th class="num">Vencían en la semana</th><th class="num">Hechas</th><th class="num">No se hicieron</th>
      <th class="num">Vencidas sin cerrar</th><th class="num">Abiertas a tiempo</th><th class="num">% hechas</th></tr></thead><tbody>
      ${eqs.map((e) => fila(`<a href="#" data-ficha="${esc(e)}">${labCump(e)}</a>`, cuenta(por[e]))).join('')}${fila('Total', cuenta(L), 'tot')}</tbody></table></div>
      ${pend.length ? `<h4 class="small" style="margin:12px 0 4px">Para revisar en la reunión (vencidas sin cerrar o que no se hicieron)</h4><ul class="small">${pend.map((a) => `<li><b>${esc(nom(a.equipo))}</b>: ${esc(a.texto)}${a.responsable ? ` · ${esc(a.responsable)}` : ''} · vencía ${fFecha(a.fecha_fin)} · <span class="etq ${a.estado === 'no se hizo' ? 'bad' : 'warn'}">${a.estado === 'no se hizo' ? 'no se hizo' : 'vencida · ' + esc(a.estado)}</span></li>`).join('')}</ul>` : '<p class="small pos">Todas las acciones de la semana se cerraron.</p>'}`
      : '<p class="muted">Ninguna acción tenía fecha de fin en esta semana.</p>'}
    <p class="small muted">Las acciones se registran en la pestaña Hallazgos. Una acción abierta después de su fecha de fin cuenta como vencida.</p></div>`;
}

// ------------------------------------------------------------------ seguimiento del día
// ---- en vivo: corte intradía de la bitácora y el motor (tabla tc_seguimiento, cada 30 minutos)
const VIVO_G = { form: 'Formalizado', apr: 'Aprobado sin formalizar', motor: 'Aprobado por motor (falta análisis)', pre: 'Pre análisis', ana: 'En análisis', tud: 'TUD', rech: 'Rechazado', otro: 'Otro estado' };
const VIVO_CAT = { resc: ['Rescatable', 'ok'], manchas: ['Cuadro de manchas', 'warn'], mult: ['Múltiples variables', 'bad'], no: ['No rescatable', 'bad'], analista: ['Rechazado en análisis', 'info'], sd: ['Sin detalle del motor', ''] };
const etqCat = (c) => `<span class="etq ${VIVO_CAT[c]?.[1] || ''}">${esc(VIVO_CAT[c]?.[0] || c || '')}</span>`;
async function cargarVivo(f) {
  S.vivo ||= {};
  if (f in S.vivo) return;
  S.vivo[f] = null;
  try {
    const r = await sb.from('tc_seguimiento').select('*').eq('fecha', f).maybeSingle();
    S.vivo[f] = r.error ? { error: r.error.message } : r.data || false;
  } catch (err) { S.vivo[f] = { error: errMsg(err) }; }
  // el histórico de aprobado informa toma este corte para su día
  const H = S.aiHist?.[f.slice(0, 7)], V = S.vivo[f];
  if (Array.isArray(H) && V?.filas) { const i = H.findIndex((d) => d.fecha === f), d = { fecha: f, actualizado: V.actualizado, filas: V.filas }; if (i < 0) H.push(d); else H[i] = d; }
  if (S.vista === 'seguimiento') pintar();
}
// Proyección de cierre: formalizado + aprobado informa (obligación ya creada: entra completo) + el resto del aprobado × % histórico
const proyVivo = (o, pct) => o.form + o.ai + (o.apr - o.ai) * pct;
function sumaVivo(filas, eq) {
  const ok_ = entraEn(eq), o = { form: 0, formN: 0, apr: 0, aprN: 0, ai: 0, aiN: 0, motor: 0, motorN: 0, pre: 0, ana: 0, tud: 0, rech: 0, resc: 0, manchas: 0, n: 0 };
  for (const r of filas) {
    if (!ok_(r.eq, r.nit)) continue;
    o.n++;
    if (r.g === 'form') { o.form += +r.m; o.formN++; }
    else if (r.g === 'apr') { o.apr += +r.m; o.aprN++; if (esAI(r)) { o.ai += +r.m; o.aiN++; } }
    else if (r.g === 'motor') { o.motor += +r.m; o.motorN++; }
    else if (r.g in o) o[r.g]++;
    if (r.g === 'rech' && r.cat === 'resc') o.resc++;
    if (r.g === 'rech' && r.cat === 'manchas') o.manchas++;
  }
  return o;
}
// ---- aprobados sin formalizar vigentes, por antigüedad (meta.pend del corte en vivo; sql/seg_pendientes.sql)
const PEND_T = [['t0', '0 a 2 días', 2, 'ok'], ['t1', '3 a 7 días', 7, 'info'], ['t2', '8 a 15 días', 15, 'warn'], ['t3', '16 días o más', Infinity, 'bad']];
const tramoDe = (d) => PEND_T.find((t) => d <= t[2])[0];
function sumaPend(lista) {
  const o = { m: 0, n: 0 };
  for (const t of PEND_T) o[t[0]] = { m: 0, n: 0 };
  for (const r of lista) { const t = o[tramoDe(r.d)]; t.m += +r.m; t.n++; o.m += +r.m; o.n++; }
  return o;
}
function cajaPend(V, eqSel) {
  const P = V.meta?.pend;
  if (P === undefined) return '';  // corte anterior a esta vista
  const nomSel = eqSel in ZONAS ? 'Total ' + eqSel : lbl(eqSel), ok_ = entraEn(eqSel);
  const hora = new Date(V.actualizado).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Managua' });
  const cab = `<div class="fm-cab"><h3>Aprobados sin formalizar · ${esc(nomSel)}</h3>
    <div class="der"><span class="small muted">al corte de las ${esc(hora)}</span>
    ${P ? `<button type="button" class="btn lin mini" id="sPendRes" data-html2canvas-ignore>Copiar para WhatsApp</button>
    <button type="button" class="btn lin mini" data-foto="segPend" data-html2canvas-ignore title="Descargar como imagen">📷 Foto</button>` : ''}</div></div>`;
  if (P === null) return `<div class="caja" id="segPend">${cab}<p class="muted small">No se pudieron leer los aprobados sin formalizar en este corte. Se vuelve a intentar en el próximo (cada 30 minutos).</p></div>`;
  const mias = P.filter((r) => ok_(r.eq, r.nit)), T = sumaPend(mias), varios = eqSel in ZONAS || [TOTAL, CDN].includes(eqSel);
  const celda = (x) => (x.n ? `${x.m ? fC(x.m) : '<span class="muted" title="sin monto en Genesis">s/m</span>'} <span class="muted small">· ${x.n}</span>` : '<span class="muted">—</span>');
  const dias = (d) => `${d} día${d === 1 ? '' : 's'}`;
  const thT = PEND_T.map((t) => `<th class="num">${t[1]}</th>`).join('');
  const filasT = (o) => PEND_T.map((t) => `<td class="num" data-et="${t[1]}">${celda(o[t[0]])}</td>`).join('');
  // por equipo (solo en zonas y totales) y por asesor
  const agrupa = (k) => { const G = {}; for (const r of mias) (G[k(r)] ||= []).push(r); return G; };
  const porEq = Object.entries(agrupa((r) => r.eq)).map(([eq, l]) => ({ eq, ...sumaPend(l), ai: sumaPend(l.filter((r) => /INFORMA/.test(r.est || ''))), max: Math.max(...l.map((r) => r.d)) })).sort((a, b) => b.m - a.m);
  const porAs = Object.values(agrupa((r) => r.nit || r.prom || '(sin asesor)')).map((l) => ({ nombre: l[0].prom || '(sin asesor)', eq: l[0].eq, ...sumaPend(l), ai: sumaPend(l.filter((r) => /INFORMA/.test(r.est || ''))), max: Math.max(...l.map((r) => r.d)) }))
    .sort((a, b) => b.m - a.m);
  const pt = S.seg.pt || 'todos', lista = mias.filter((r) => pt === 'todos' || tramoDe(r.d) === pt);
  const tablaEq = varios && porEq.length > 1 ? `<h4 class="vivo-sub">Por equipo</h4><div class="tabla-wrap"><table class="t resp tdia"><thead><tr><th>Equipo</th>${thT}<th class="num">Total</th><th class="num" title="De ese total, los que están en APROBADO INFORMA">Aprob. informa · #</th><th class="num">Más antiguo</th></tr></thead><tbody>
    ${porEq.map((e) => `<tr><td data-et="Equipo"><a href="#" data-seq="${esc(e.eq)}">${esc(nom(e.eq))}</a></td>${filasT(e)}<td class="num" data-et="Total"><b>${fC(e.m)}</b> <span class="muted small">· ${e.n}</span></td><td class="num ai-c" data-et="Aprobado informa">${e.ai.n ? `${fC(e.ai.m)} <span class="muted small">· ${e.ai.n}</span>` : '<span class="muted">—</span>'}</td><td class="num" data-et="Más antiguo">${dias(e.max)}</td></tr>`).join('')}</tbody></table></div>` : '';
  const tablaAs = porAs.length ? `<h4 class="vivo-sub">Por asesor</h4><div class="tabla-wrap corta"><table class="t resp tdia"><thead><tr><th>Asesor</th>${varios ? '<th>Equipo</th>' : ''}${thT}<th class="num">Total</th><th class="num" title="De ese total, los que están en APROBADO INFORMA">Aprob. informa · #</th><th class="num">Más antiguo</th></tr></thead><tbody>
    ${porAs.map((a) => `<tr><td data-et="Asesor">${esc(a.nombre)}</td>${varios ? `<td data-et="Equipo">${esc(nom(a.eq))}</td>` : ''}${filasT(a)}<td class="num" data-et="Total"><b>${fC(a.m)}</b> <span class="muted small">· ${a.n}</span></td><td class="num ai-c" data-et="Aprobado informa">${a.ai.n ? `${fC(a.ai.m)} <span class="muted small">· ${a.ai.n}</span>` : '<span class="muted">—</span>'}</td><td class="num" data-et="Más antiguo">${dias(a.max)}</td></tr>`).join('')}</tbody></table></div>` : '';
  const detalle = mias.length ? `<details class="caja det" ${S.seg.ptAbierto ? 'open' : ''} id="sPendDet"><summary>Solicitudes para darles seguimiento (${mias.length})</summary>
    <div class="fm-cab vivo-sub"><span class="muted small">De la más antigua a la más reciente</span>
      <div class="seg" role="group" aria-label="Filtrar por antigüedad">${[['todos', 'Todas'], ...PEND_T.map((t) => [t[0], t[1]])].map(([k, t]) => `<button type="button" class="${pt === k ? 'on' : ''}" aria-pressed="${pt === k}" data-pt="${k}">${t}</button>`).join('')}</div></div>
    <div class="tabla-wrap corta"><table class="t resp"><thead><tr><th>Solicitud</th><th>Asesor</th>${varios ? '<th>Equipo</th>' : ''}<th>Tipo de crédito</th><th>Estado</th><th class="num">Monto</th><th>Aprobado</th><th class="num">Días</th></tr></thead><tbody>
    ${lista.map((r) => `<tr><td data-et="Solicitud" class="nowrap">${r.s}</td><td data-et="Asesor">${r.prom ? esc(r.prom) : '<span class="muted">—</span>'}</td>${varios ? `<td data-et="Equipo">${esc(nom(r.eq))}</td>` : ''}
      <td data-et="Tipo" class="small">${esc(tipoNom(r.tipo))}</td><td data-et="Estado" class="small">${esc(r.motor ? 'Aprobado solo por motor' : r.est)}</td>
      <td class="num" data-et="Monto">${+r.m ? fC(r.m) : '<span class="muted">—</span>'}</td><td data-et="Aprobado" class="small">${fFecha(r.fa)}</td>
      <td class="num" data-et="Días"><span class="etq ${PEND_T.find((t) => t[0] === tramoDe(r.d))[3]}">${r.d}</span></td></tr>`).join('')}</tbody></table></div></details>` : '';
  return `<div class="caja" id="segPend">${cab}
    <p class="small muted">Solicitudes aprobadas en Genesis que todavía no se formalizan, de hoy y de días anteriores. Si no se formalizan, pasan solas a VENCIDO cerca de los 30 días. Días = días de calendario desde la aprobación.</p>
    ${mias.length ? `<div class="cat-tiles"><div class="cat-t"><b>${fM(T.m)}</b><span>Total por formalizar · ${fN(T.n)}</span></div>${PEND_T.map((t) => `<div class="cat-t ${t[3]}"><b>${fM(T[t[0]].m)}</b><span>${t[1]} · ${fN(T[t[0]].n)}</span></div>`).join('')}</div>
    ${tablaEq}${tablaAs}${detalle}` : '<p class="small pos">No hay aprobados pendientes de formalizar.</p>'}</div>`;
}
function conectarPend(V, eqSel) {
  const W = $('vSeguimiento');
  W.querySelectorAll('[data-pt]').forEach((b) => (b.onclick = () => { S.seg.pt = b.dataset.pt; S.seg.ptAbierto = true; pintar(); }));
  const det = $('sPendDet');
  if (det) det.ontoggle = () => { S.seg.ptAbierto = det.open; };
  const b = $('sPendRes'), P = V?.meta?.pend;
  if (!b || !P) return;
  b.onclick = async () => {
    const ok_ = entraEn(eqSel), mias = P.filter((r) => ok_(r.eq, r.nit)), T = sumaPend(mias), varios = eqSel in ZONAS || [TOTAL, CDN].includes(eqSel);
    const hora = new Date(V.actualizado).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Managua' });
    const G = {};
    for (const r of mias) (G[r.nit || r.prom || '(sin asesor)'] ||= []).push(r);
    const ases = Object.values(G).map((l) => ({ nombre: l[0].prom || '(sin asesor)', eq: l[0].eq, ...sumaPend(l), ai: sumaPend(l.filter((r) => /INFORMA/.test(r.est || ''))), max: Math.max(...l.map((r) => r.d)) })).sort((a, b) => b.m - a.m);
    const aiT = sumaPend(mias.filter((r) => /INFORMA/.test(r.est || '')));
    const txt = `📌 Aprobados sin formalizar · ${eqSel in ZONAS ? 'Total ' + eqSel : lbl(eqSel)} · ${ddmm(S.seg.f)} ${hora}\n`
      + `Total: ${fC(T.m)} (${T.n})${aiT.n ? ` · aprob. informa ${fC(aiT.m)} (${aiT.n})` : ''}\n` + PEND_T.map((t) => `${t[1]}: ${fC(T[t[0]].m)} (${T[t[0]].n})`).join('\n')
      + (ases.length ? `\n\nPor asesor\n${ases.map((a) => `• ${a.nombre}${varios ? ` (${nom(a.eq)})` : ''}: ${fC(a.m)} (${a.n})${a.ai.n ? ` · aprob. informa ${fC(a.ai.m)} (${a.ai.n})` : ''} · el más antiguo ${a.max} día${a.max === 1 ? '' : 's'}`).join('\n')}` : '');
    try { await navigator.clipboard.writeText(txt); toast('Aprobados copiados: péguelo en WhatsApp'); } catch { toast('No se pudo copiar'); }
  };
}
// ---- ya colocados en el CIT y sin pasar a formalizado en Genesis (meta.porform del corte en vivo; sql/seg_pendientes.sql)
const PF_T = [['f0', '0 a 1 día', 1, 'ok'], ['f1', '2 a 3 días', 3, 'warn'], ['f2', 'Más de 3 días', Infinity, 'bad']];
const tramoPF = (d) => PF_T.find((t) => (d ?? 0) <= t[2])[0];
function sumaPF(lista) {
  const o = { m: 0, n: 0, max: 0 };
  for (const t of PF_T) o[t[0]] = { m: 0, n: 0 };
  for (const r of lista) { const t = o[tramoPF(r.d)]; t.m += +r.m; t.n++; o.m += +r.m; o.n++; o.max = Math.max(o.max, r.d ?? 0); }
  return o;
}
const diasH = (d) => `${d ?? 0} día${d === 1 ? '' : 's'}`;
function cajaPorForm(V, eqSel) {
  const P = V.meta?.porform;
  if (P === undefined || P === null) return '';  // corte anterior a esta vista o no se pudo leer (lo avisa la caja de aprobados)
  const nomSel = eqSel in ZONAS ? 'Total ' + eqSel : lbl(eqSel), ok_ = entraEn(eqSel), varios = eqSel in ZONAS || [TOTAL, CDN].includes(eqSel);
  const mias = P.filter((r) => ok_(r.eq, r.nit)), T = sumaPF(mias);
  const foto = V.meta?.foto_cit;
  const cab = `<div class="fm-cab"><h3>Ya colocados sin pasar a formalizado · ${esc(nomSel)}</h3>
    <div class="der">${foto ? `<span class="small muted">CIT al ${esc(fFecha(foto))}</span>` : ''}
    ${mias.length ? `<button type="button" class="btn lin mini" id="sPFRes" data-html2canvas-ignore>Copiar para WhatsApp</button>
    <button type="button" class="btn lin mini" id="sPFX" data-html2canvas-ignore title="Descargar el detalle en Excel">⬇ Excel</button>
    <button type="button" class="btn lin mini" data-foto="segPF" data-html2canvas-ignore title="Descargar como imagen">📷 Foto</button>` : ''}</div></div>`;
  const G = {};
  for (const r of mias) (G[r.nit || r.prom || '(sin asesor)'] ||= []).push(r);
  const porAs = Object.values(G).map((l) => ({ nombre: l[0].prom || '(sin asesor)', eq: l[0].eq, ...sumaPF(l) })).sort((a, b) => b.max - a.max || b.m - a.m);
  const etqD = (d) => `<span class="etq ${PF_T.find((t) => t[0] === tramoPF(d))[3]}">${d ?? 0}</span>`;
  const tablaAs = porAs.length ? `<h4 class="vivo-sub">Por asesor</h4><div class="tabla-wrap corta"><table class="t resp tdia"><thead><tr><th>Asesor</th>${varios ? '<th>Equipo</th>' : ''}<th class="num">Créditos</th><th class="num">Monto</th><th class="num">Más antiguo</th></tr></thead><tbody>
    ${porAs.map((a) => `<tr><td data-et="Asesor">${esc(a.nombre)}</td>${varios ? `<td data-et="Equipo">${esc(nom(a.eq))}</td>` : ''}<td class="num" data-et="Créditos">${fN(a.n)}</td><td class="num" data-et="Monto">${fC(a.m)}</td><td class="num" data-et="Más antiguo">${etqD(a.max)} <span class="muted small">${a.max === 1 ? 'día' : 'días'}</span></td></tr>`).join('')}</tbody></table></div>` : '';
  const detalle = mias.length ? `<details class="caja det" ${S.seg.pfAbierto ? 'open' : ''} id="sPFDet"><summary>Créditos para pasar a formalizado (${mias.length})</summary>
    <div class="tabla-wrap corta"><table class="t resp"><thead><tr><th>Crédito</th><th>Solicitud</th><th>Asesor</th>${varios ? '<th>Equipo</th>' : ''}<th>Tipo de crédito</th><th>Estado en Genesis</th><th class="num">Monto</th><th>En el CIT</th><th class="num">Días</th></tr></thead><tbody>
    ${mias.map((r) => `<tr><td data-et="Crédito" class="nowrap">${esc(r.ll || '—')}</td><td data-et="Solicitud" class="nowrap">${r.s}</td><td data-et="Asesor">${r.prom ? esc(r.prom) : '<span class="muted">—</span>'}</td>${varios ? `<td data-et="Equipo">${esc(nom(r.eq))}</td>` : ''}
      <td data-et="Tipo" class="small">${esc(tipoNom(r.tipo))}</td><td data-et="Estado" class="small">${esc(r.est)}</td>
      <td class="num" data-et="Monto">${+r.m ? fC(r.m) : '<span class="muted">—</span>'}</td><td data-et="En el CIT" class="small">${r.fc ? fFecha(r.fc) : '—'}</td>
      <td class="num" data-et="Días">${etqD(r.d)}</td></tr>`).join('')}</tbody></table></div></details>` : '';
  return `<div class="caja" id="segPF">${cab}
    <p class="small muted">Créditos que ya cuentan en la colocación del CIT (la obligación está creada en Genesis, p. ej. "APROBADO INFORMA") pero el ejecutivo todavía no los pasa a formalizado. Ya suman a la meta; no van en la lista de aprobados sin formalizar. Días = días hábiles (lunes a sábado) desde la fecha del crédito en el CIT; lo normal es pasarlo en 3 días o menos.</p>
    ${mias.length ? `<div class="cat-tiles"><div class="cat-t"><b>${fM(T.m)}</b><span>Por pasar a formalizado · ${fN(T.n)}</span></div>${PF_T.map((t) => `<div class="cat-t ${t[3]}"><b>${fM(T[t[0]].m)}</b><span>${t[1]} · ${fN(T[t[0]].n)}</span></div>`).join('')}</div>
    ${tablaAs}${detalle}` : '<p class="small pos">No hay créditos colocados pendientes de pasar a formalizado.</p>'}</div>`;
}
function conectarPorForm(V, eqSel) {
  const det = $('sPFDet');
  if (det) det.ontoggle = () => { S.seg.pfAbierto = det.open; };
  const b = $('sPFRes'), P = V?.meta?.porform;
  const bx = $('sPFX');
  if (bx && P) bx.onclick = () => {
    const ok_ = entraEn(eqSel), mias = P.filter((r) => ok_(r.eq, r.nit)).sort((a, b) => (b.d ?? 0) - (a.d ?? 0) || b.m - a.m);
    excel(`Aprobado_informa_${nomArch(eqSel)}_${S.seg.f}.xlsx`, 'Aprobado informa', mias.map((r) => ({
      'Crédito': r.ll || '', 'Solicitud': r.s, 'Asesor': r.prom || '', 'Equipo': nom(r.eq), 'Tipo de crédito': tipoNom(r.tipo),
      'Estado en Genesis': r.est || '', 'Monto C$': +r.m || 0, 'Fecha en el CIT': r.fc || '', 'Días hábiles': r.d ?? 0, 'Antigüedad': PF_T.find((t) => t[0] === tramoPF(r.d))[1] })));
  };
  if (!b || !P) return;
  b.onclick = async () => {
    const ok_ = entraEn(eqSel), mias = P.filter((r) => ok_(r.eq, r.nit)), T = sumaPF(mias), varios = eqSel in ZONAS || [TOTAL, CDN].includes(eqSel);
    const G = {};
    for (const r of mias) (G[r.nit || r.prom || '(sin asesor)'] ||= []).push(r);
    const ases = Object.values(G).sort((a, b) => Math.max(...b.map((r) => r.d ?? 0)) - Math.max(...a.map((r) => r.d ?? 0)));
    const txt = `📝 Pasar a formalizado en Genesis (ya colocados en el CIT) · ${eqSel in ZONAS ? 'Total ' + eqSel : lbl(eqSel)} · ${ddmm(S.seg.f)}\n`
      + `Total: ${fC(T.m)} (${T.n}) · más de 3 días: ${T.f2.n}\n`
      + ases.map((l) => `\n${l[0].prom || '(sin asesor)'}${varios ? ` (${nom(l[0].eq)})` : ''}\n`
        + l.map((r) => `• ${r.ll || 'sol. ' + r.s} · ${fC(r.m)} · ${r.est} · ${diasH(r.d)}`).join('\n')).join('\n');
    try { await navigator.clipboard.writeText(txt); toast('Lista copiada: péguela en WhatsApp'); } catch { toast('No se pudo copiar'); }
  };
}
// ---- aprobado informa por día: cada día queda como cerró en su último corte en vivo (tc_seguimiento)
const esAI = (r) => r.g === 'apr' && /INFORMA/.test(r.est || '');
function sumaAI(lista) {
  const o = { m: 0, n: 0 };
  for (const r of lista) if (esAI(r)) { o.m += +r.m; o.n++; }
  return o;
}
async function cargarAIHist(mes) {
  S.aiHist ||= {};
  if (mes in S.aiHist) return;
  S.aiHist[mes] = null;
  const [y, m] = mes.split('-').map(Number), fin = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  try {
    const r = await sb.from('tc_seguimiento').select('fecha,actualizado,filas').gte('fecha', `${mes}-01`).lt('fecha', fin).order('fecha');
    S.aiHist[mes] = r.error ? { error: r.error.message } : r.data || [];
  } catch (err) { S.aiHist[mes] = { error: errMsg(err) }; }
  if (S.vista === 'seguimiento') pintar();
}
// días del mes hasta f; el día f toma el corte en vivo que está en pantalla (el más reciente)
function diasAI(f) {
  const H = S.aiHist?.[f.slice(0, 7)];
  if (!Array.isArray(H)) return [];
  const L = H.filter((d) => d.fecha <= f && d.fecha !== f), V = S.vivo?.[f];
  if (V?.filas) L.push({ fecha: f, actualizado: V.actualizado, filas: V.filas });
  else { const d = H.find((x) => x.fecha === f); if (d) L.push(d); }
  return L.sort((a, b) => b.fecha.localeCompare(a.fecha));
}
function cajaAIHist(f, eqSel) {
  const mes = f.slice(0, 7), H = S.aiHist?.[mes];
  if (H === undefined) { cargarAIHist(mes); return ''; }
  if (H === null) return '<div class="caja"><p class="muted small">Leyendo el aprobado informa por día…</p></div>';
  if (H.error) return `<div class="aviso-dia">No se pudo leer el aprobado informa por día: ${esc(H.error)}</div>`;
  const ok_ = entraEn(eqSel), nomSel = eqSel in ZONAS ? 'Total ' + eqSel : lbl(eqSel), hoy = hoyManagua();
  const meta = (d) => S.M.U[eqSel]?.dias[d]?.meta || 0;
  const hora = (t) => (t ? new Date(t).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Managua' }) : '');
  const D = diasAI(f).map((d) => {
    const mias = d.filas.filter((r) => ok_(r.eq, r.nit)), ai = sumaAI(mias), fo = { m: 0, n: 0 };
    for (const r of mias) if (r.g === 'form') { fo.m += +r.m; fo.n++; }
    return { fecha: d.fecha, ai, fo, md: meta(d.fecha), hora: hora(d.actualizado) };
  });
  if (!D.length) return '';
  const tot = D.reduce((a, d) => ({ ai: a.ai + d.ai.m, aiN: a.aiN + d.ai.n, fo: a.fo + d.fo.m, foN: a.foN + d.fo.n, md: a.md + d.md }), { ai: 0, aiN: 0, fo: 0, foN: 0, md: 0 });
  const celda = (m, n) => (n ? `${fC(m)} <span class="muted small">· ${n}</span>` : '<span class="muted">—</span>');
  return `<div class="caja" id="segAI"><div class="fm-cab"><h3>Aprobado informa por día · ${esc(nomSel)}</h3>
    <div class="der"><span class="small muted">cada día como quedó en su último corte</span>
    ${tot.aiN ? '<button type="button" class="btn lin mini" id="sAIX" data-html2canvas-ignore title="Descargar el detalle del mes en Excel">⬇ Excel</button>' : ''}
    <button type="button" class="btn lin mini" data-foto="segAI" data-html2canvas-ignore title="Descargar como imagen">📷 Foto</button></div></div>
    <div class="tabla-wrap corta"><table class="t resp tdia"><thead><tr><th>Día</th><th class="num">Aprobado informa · #</th><th class="num">Formalizado · #</th>
      <th class="num">Formalizado + informa</th><th class="num">Meta del día</th><th class="num">% de la meta</th><th class="num">Último corte</th></tr></thead><tbody>
    ${D.map((d) => `<tr class="${d.fecha === f ? 'sel' : ''}"><td data-et="Día">${NDIA[dia(d.fecha)]} ${ddmm(d.fecha)}${d.fecha === hoy ? ' <span class="etq info">hoy, en curso</span>' : ''}</td>
      <td class="num ai-c" data-et="Aprobado informa">${celda(d.ai.m, d.ai.n)}</td><td class="num" data-et="Formalizado">${celda(d.fo.m, d.fo.n)}</td>
      <td class="num" data-et="Formalizado + informa"><b>${fC(d.fo.m + d.ai.m)}</b></td><td class="num" data-et="Meta del día">${d.md ? fC(d.md) : '—'}</td>
      <td class="num" data-et="% de la meta">${d.md ? sem((d.fo.m + d.ai.m) / d.md, 1) : '—'}</td><td class="num small muted" data-et="Último corte">${esc(d.hora)}</td></tr>`).join('')}
    <tr class="tot"><td data-et="Día">Mes al ${ddmm(f)}</td><td class="num ai-c" data-et="Aprobado informa">${celda(tot.ai, tot.aiN)}</td><td class="num" data-et="Formalizado">${celda(tot.fo, tot.foN)}</td>
      <td class="num" data-et="Formalizado + informa"><b>${fC(tot.fo + tot.ai)}</b></td><td class="num" data-et="Meta del día">${tot.md ? fC(tot.md) : '—'}</td>
      <td class="num" data-et="% de la meta">${tot.md ? sem((tot.fo + tot.ai) / tot.md, 1) : '—'}</td><td></td></tr></tbody></table></div>
    <p class="small muted">Aprobado informa = solicitudes del día en estado APROBADO INFORMA: la obligación ya está creada, pero falta pasarla a formalizado en Genesis. Al día siguiente aparecen en la colocación del CIT. Solo hay datos de los días con corte en vivo.</p></div>`;
}
function cajaVivo(f, eqSel) {
  const V = S.vivo?.[f];
  if (V === undefined || V === null) return f === hoyManagua() ? '<div class="caja"><p class="muted small">Leyendo el avance en vivo…</p></div>' : '';
  if (V === false) return f === hoyManagua() ? `<div class="aviso-dia">Todavía no hay corte en vivo de hoy. El proceso lo sube cada 30 minutos de 7:00 a 19:00 (lunes a sábado) desde la computadora con VPN.</div>` : '';
  if (V.error) return `<div class="aviso-dia">No se pudo leer el avance en vivo: ${esc(V.error)}</div>`;
  const M = S.M, filas = V.filas || [], H = V.meta?.hist || {}, pct = H.pct ?? 0;
  const meta = (e) => M.U[e]?.dias[f]?.meta || 0;
  const hora = new Date(V.actualizado).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Managua' });
  const proy = (o) => proyVivo(o, pct), maxi = (o) => o.form + o.apr + o.motor;
  const nomSel = eqSel in ZONAS ? 'Total ' + eqSel : lbl(eqSel);
  // barra de avance: formalizado (sólido), proyección (claro) y máximo (marca), contra la meta del día
  const avance = (o, md, grande) => {
    if (!md) return '<span class="muted small">sin meta</span>';
    const tope = Math.max(md, maxi(o)) * (grande ? 1.04 : 1), w = (v) => Math.min(100, (v / tope) * 100).toFixed(1);
    return `<div class="av${grande ? ' grande' : ''}" title="Formalizado ${fC(o.form)}${o.ai ? ` · aprobado informa ${fC(o.ai)}` : ''} · proyección ${fC(proy(o))} · máximo ${fC(maxi(o))} · meta ${fC(md)}">
      <i class="av-p" style="width:${w(proy(o))}%"></i>${o.ai ? `<i class="av-i" style="width:${w(o.form + o.ai)}%"></i>` : ''}<i class="av-f" style="width:${w(o.form)}%"></i>
      <b class="av-m" style="left:${w(md)}%"></b>${maxi(o) > proy(o) ? `<b class="av-x" style="left:${w(maxi(o))}%"></b>` : ''}</div>`;
  };
  const conComp = hojas(TOTAL).some((h) => cdDe(f, h)?.monto != null);
  const orden = [['Canales'], ...CANALES, ['Centros de negocio · Zona 1'], ...ZONAS['Zona 1'], 'Zona 1', ['Centros de negocio · Zona 2'], ...ZONAS['Zona 2'], 'Zona 2',
    ['Corporativo y consolidados'], CORP, CDN, TOTAL];
  const nCol = conComp ? 11 : 10;
  const tabla = orden.map((it) => {
    if (Array.isArray(it)) return `<tr class="zona"><td colspan="${nCol}">${esc(it[0])}</td></tr>`;
    const o = sumaVivo(filas, it), md = meta(it), s = sumaDia(f, it), hoja = esHoja(it);
    return `<tr class="${it === TOTAL ? 'tot' : hoja ? '' : 'sub'}${it === eqSel ? ' sel' : ''}"><td data-et="Grupo"><a href="#" data-seq="${esc(it)}">${esc(it in ZONAS ? 'Total ' + it : lbl(it))}</a></td>
      <td class="num" data-et="Formalizado"><b>${fC(o.form)}</b> <span class="muted small">· ${fN(o.formN)}</span></td>
      <td class="num ai-c" data-et="Aprobado informa">${(() => { const ai = sumaAI(filas.filter((r) => entraEn(it)(r.eq, r.nit))); return ai.n ? `${fC(ai.m)} <span class="muted small">· ${ai.n}</span>` : '<span class="muted">—</span>'; })()}</td>
      <td class="num" data-et="Meta del día">${md ? fC(md) : '—'}</td>
      ${conComp ? `<td class="num c" data-et="Compromiso">${s.n ? fC(s.monto) : '<span class="muted">—</span>'}</td>` : ''}
      <td data-et="Avance vs meta" class="av-cel">${avance(o, md)}</td>
      <td class="num" data-et="Proyección" title="Máximo si se formaliza todo: ${fC(maxi(o))}">${fC(proy(o))}</td>
      <td class="num" data-et="Proy. vs meta">${md ? sem(proy(o) / md, 1) : '—'}</td>
      <td class="num" data-et="Aprobado sin formalizar">${o.aprN + o.motorN ? `${fC(o.apr + o.motor)} <span class="muted small">· ${o.aprN + o.motorN}</span>` : '<span class="muted">—</span>'}</td>
      <td class="num" data-et="Análisis · TUD">${fN(o.pre + o.ana)} <span class="muted small">· ${fN(o.tud)}</span></td>
      <td class="num" data-et="Rechazados">${fN(o.rech)}${o.resc ? ` <span class="etq ok" title="Rescatables">${o.resc}</span>` : ''}</td></tr>`;
  }).join('');
  // equipo elegido
  const ok_ = entraEn(eqSel), mias = filas.filter((r) => ok_(r.eq, r.nit)), T = sumaVivo(filas, eqSel), mT = meta(eqSel), sT = sumaDia(f, eqSel);
  const varios = eqSel in ZONAS || [TOTAL, CDN].includes(eqSel);
  // aprobado informa del día: solicitudes del día en estado APROBADO INFORMA (obligación creada, falta pasarla a formalizado)
  const aiT = sumaAI(mias);
  // embudo del día: en qué estado están las solicitudes del día
  const EMB = [['form', 'Formalizadas', T.formN], ['apr', 'Aprobadas sin formalizar', T.aprN + T.motorN], ['ana', 'En análisis', T.pre + T.ana], ['tud', 'TUD', T.tud], ['rech', 'Rechazadas', T.rech]];
  const nEmb = EMB.reduce((a, x) => a + x[2], 0) || 1;
  const embudo = `<div class="emb-bar" role="img" aria-label="${EMB.map((x) => `${x[1]} ${x[2]}`).join(', ')}">${EMB.filter((x) => x[2]).map((x) => `<i class="e-${x[0]}" style="flex:${x[2]}" title="${x[1]}: ${x[2]} (${fP(x[2] / nEmb, 0)})"></i>`).join('')}</div>
    <div class="emb-ley">${EMB.map((x) => `<span><i class="e-${x[0]}"></i>${x[1]} <b>${fN(x[2])}</b></span>`).join('')}</div>`;
  const rech = mias.filter((r) => r.g === 'rech'), porCat = {};
  for (const r of rech) porCat[r.cat] = (porCat[r.cat] || 0) + 1;
  const causas = {};
  for (const r of rech) { const k = r.cat === 'mult' ? 'Múltiples variables' : r.causa; (causas[k] ||= { causa: k, cat: r.cat, n: 0 }).n++; }
  const topC = Object.values(causas).sort((a, b) => b.n - a.n).slice(0, 12), maxC = topC[0]?.n || 1;
  const rf = S.seg.rf || 'todos';
  const rescT = rech.filter((r) => ['resc', 'manchas'].includes(r.cat)).sort((a, b) => (a.cat === b.cat ? String(a.fr || '9').localeCompare(String(b.fr || '9')) || a.causa.localeCompare(b.causa) : a.cat === 'resc' ? -1 : 1));
  const resc = rescT.filter((r) => rf === 'todos' || r.cat === rf);
  const mult = rech.filter((r) => r.cat === 'mult');
  const aprob = mias.filter((r) => ['apr', 'motor'].includes(r.g)).sort((a, b) => b.m - a.m);
  const asesor = (r) => (r.prom && !r.prom.startsWith('(') ? esc(r.prom) : '<span class="muted">—</span>');
  // por asesor (solo solicitudes con asesor asignado)
  const A = {};
  for (const r of mias) {
    if (!r.prom || r.prom.startsWith('(')) continue;
    const a = (A[r.nit || r.prom] ||= { nombre: r.prom, eq: r.eq, n: 0, form: 0, formN: 0, apr: 0, aprN: 0, ai: 0, aiN: 0, ana: 0, tud: 0, rech: 0, resc: 0 });
    a.n++;
    if (r.g === 'form') { a.form += +r.m; a.formN++; } else if (r.g === 'apr' || r.g === 'motor') { a.apr += +r.m; a.aprN++; if (esAI(r)) { a.ai += +r.m; a.aiN++; } }
    else if (r.g === 'pre' || r.g === 'ana') a.ana++; else if (r.g === 'tud') a.tud++;
    else if (r.g === 'rech') { a.rech++; if (r.cat === 'resc' || r.cat === 'manchas') a.resc++; }
  }
  const ases = Object.values(A).sort((a, b) => b.form - a.form || b.apr - a.apr || b.n - a.n);
  const colEq = (r) => (varios ? `<td data-et="Equipo">${esc(nom(r.eq))}</td>` : '');
  const thEq = varios ? '<th>Equipo</th>' : '';
  return `<div class="caja vivo" id="segVivo">
    <div class="fm-cab"><h3><span class="punto-vivo" aria-hidden="true"></span> En vivo · ${esc(nomSel)}</h3>
      <div class="der"><span class="small">Actualizado <b>${esc(hora)}</b>${V.meta?.ult_form ? ` · última formalización ${esc(V.meta.ult_form)}` : ''}</span>
      <button type="button" class="btn lin mini" id="sVivoRec" data-html2canvas-ignore title="Volver a leer el último corte">↻ Actualizar</button>
      <button type="button" class="btn lin mini" id="sVivoRes" data-html2canvas-ignore>Copiar para WhatsApp</button>
      <button type="button" class="btn lin mini" data-foto="segVivo" data-html2canvas-ignore title="Descargar como imagen">📷 Foto</button></div></div>
    <div class="vivo-hero">
      <div class="vh-av">
        <div class="vh-cifras${aiT ? ' c4' : ''}">
          <div><div class="et">Formalizado</div><div class="cifra">${fM(T.form)}</div><div class="small muted">${fN(T.formN)} créditos${mT ? ` · ${fP(T.form / mT, 0)} de la meta` : ''}</div></div>
          ${aiT ? `<div class="vh-ai" title="Solicitudes del día en estado APROBADO INFORMA: la obligación ya está creada pero falta pasarla a formalizado. Mañana aparecen en el CIT. Son parte del aprobado sin formalizar."><div class="et">Aprobado informa hoy</div><div class="cifra ai">${fM(aiT.m)}</div><div class="small muted">${fN(aiT.n)} crédito${aiT.n === 1 ? '' : 's'}${mT ? ` · ${fP(aiT.m / mT, 0)} de la meta` : ''}</div></div>` : ''}
          <div><div class="et">Proyección de cierre</div><div class="cifra pr">${fM(proy(T))}</div><div class="small">${mT ? `${sem(proy(T) / mT, 1)} de la meta` : ''}</div></div>
          <div><div class="et">Meta del día</div><div class="cifra mt">${mT ? fM(mT) : '—'}</div><div class="small muted">${sT.n ? `comprometido ${fM(sT.monto)}` : 'sin compromiso cargado'}</div></div>
        </div>
        ${avance(T, mT, true)}
        <div class="av-ley"><span><i class="av-f"></i>Formalizado</span><span><i class="av-i"></i>Aprobado informa</span><span><i class="av-p"></i>Proyección</span><span><b class="av-m"></b>Meta</span><span><b class="av-x"></b>Máximo ${fM(maxi(T))}</span></div>
        <details class="como"><summary>¿Cómo se calcula?</summary><p class="small muted">Según la bitácora de Genesis, cada 30 minutos de 7:00 a 19:00. <b>Proyección</b> = formalizado + aprobado informa (la obligación ya está creada, entra completo) + el resto del aprobado sin formalizar × ${fP(pct, 0)}, que es lo que se colocó el mismo día de lo aprobado (pasado a formalizado o ya en el CIT con fecha de ese día) en los últimos ${H.dias || 0} días hábiles${H.desde ? ` (${fFecha(H.desde)} a ${fFecha(H.hasta)})` : ''}. <b>Máximo</b>: si se formaliza todo lo aprobado, incluso lo aprobado solo por el motor. La cifra oficial es la del CIT en la carga de mañana.</p></details>
      </div>
      <div class="vh-emb"><div class="et">Las ${fN(T.n)} solicitudes del día</div>${embudo}
        <div class="vh-mini">
          <div><span class="et">Aprobado sin formalizar</span><b>${fM(T.apr + T.motor)}</b><span class="small muted">${fN(T.aprN)} aprobados${T.motorN ? ` + ${fN(T.motorN)} solo por motor` : ''}${aiT.n ? ` · ${fN(aiT.n)} en aprobado informa` : ''}</span></div>
          <div><span class="et">Rechazos rescatables</span><b class="pos">${fN(T.resc)}</b><span class="small muted">${T.manchas ? `${fN(T.manchas)} a cuadro de manchas` : `de ${fN(T.rech)} rechazos`}</span></div>
        </div></div>
    </div>
    <h4 class="vivo-sub">Por equipo <span class="muted small">· toque un equipo para filtrar</span></h4>
    <div class="tabla-wrap"><table class="t resp fm tdia tvivo"><thead><tr><th>Grupo</th><th class="num">Formalizado · #</th><th class="num" title="Solicitudes del día en APROBADO INFORMA (parte del aprobado s/f)">Aprob. informa · #</th><th class="num">Meta del día</th>${conComp ? '<th class="num c">Compromiso</th>' : ''}
      <th>Avance vs meta</th><th class="num">Proyección</th><th class="num">Proy. vs meta</th><th class="num">Aprobado s/f · #</th><th class="num">Análisis · TUD</th><th class="num">Rechazos</th></tr></thead><tbody>${tabla}</tbody></table></div>
  </div>
  ${cajaAIHist(f, eqSel)}
  ${cajaPend(V, eqSel)}
  ${cajaPorForm(V, eqSel)}
  <div class="caja" id="segRech"><div class="fm-cab"><h3>Rechazos de hoy · ${esc(nomSel)}</h3><span class="muted small">${fN(rech.length)} rechazados</span></div>
    <div class="cat-tiles">${Object.keys(VIVO_CAT).map((c) => `<div class="cat-t ${VIVO_CAT[c][1] || 'gris'}"><b>${fN(porCat[c] || 0)}</b><span>${esc(VIVO_CAT[c][0])}</span></div>`).join('')}</div>
    <div class="dos"><div><h4>Causas más frecuentes</h4>${topC.length ? `<div class="barras-c">${topC.map((c) => `<div class="bc"><span class="bc-n" title="${esc(c.causa)}">${esc(c.causa)}</span>
        <span class="bc-b"><i class="${VIVO_CAT[c.cat]?.[1] || 'gris'}" style="width:${((c.n / maxC) * 100).toFixed(1)}%"></i></span><b>${fN(c.n)}</b></div>`).join('')}</div>` : '<p class="muted small">Sin rechazos.</p>'}</div>
      <div><h4>Cómo se lee</h4><ul class="small como-lee">
        <li>${etqCat('resc')} una sola regla que puede cambiar: edad menor a la mínima, ingreso, estabilidad laboral, monto disponible, mora actual o pagos. Abajo dice cuándo.</li>
        <li>${etqCat('manchas')} una referencia del sector financiero (RSF) o comercial (RSC): revisar en el cuadro de manchas cuándo puede volver a aplicar.</li>
        <li>${etqCat('mult')} el motor rechazó por varias reglas a la vez.</li>
        <li>${etqCat('no')} una sola regla que no cambia pronto (capacidad de pago, listas, mora Instacredit, zona de riesgo…).</li>
        <li>No cuentan las reglas informativas del motor.</li></ul></div></div>
    <div class="fm-cab vivo-sub"><h4>Para rescatar (${rescT.length})</h4>
      <div class="der"><div class="seg" role="group" aria-label="Filtrar">${[['todos', 'Todos'], ['resc', 'Rescatables'], ['manchas', 'Cuadro de manchas']].map(([k, t]) => `<button type="button" class="${rf === k ? 'on' : ''}" aria-pressed="${rf === k}" data-rf="${k}">${t}</button>`).join('')}</div>
      ${resc.length ? `<button type="button" class="btn lin mini" id="sRescX" data-html2canvas-ignore title="Descargar el detalle en Excel">⬇ Excel</button>` : ''}</div></div>
    ${resc.length ? `<div class="tabla-wrap corta"><table class="t resp"><thead><tr><th>Solicitud</th><th>Asesor</th>${thEq}<th>Tipo</th><th>Causa</th><th>¿Cuándo se puede rescatar?</th></tr></thead><tbody>
      ${resc.map((r) => `<tr><td data-et="Solicitud" class="nowrap">${r.s}</td><td data-et="Asesor">${asesor(r)}</td>${colEq(r)}<td data-et="Tipo">${etqCat(r.cat)}</td><td data-et="Causa">${esc(r.causa)}</td><td data-et="¿Cuándo?" class="small">${esc(r.resc || '')}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted small">Ningún rechazo rescatable por ahora.</p>'}
    ${mult.length ? `<details class="caja det"><summary>Rechazados por múltiples variables (${mult.length})</summary><div class="tabla-wrap corta"><table class="t resp"><thead><tr><th>Solicitud</th><th>Asesor</th>${thEq}<th>Reglas que rechazaron</th></tr></thead><tbody>
      ${mult.map((r) => `<tr><td data-et="Solicitud" class="nowrap">${r.s}</td><td data-et="Asesor">${asesor(r)}</td>${colEq(r)}<td data-et="Reglas" class="small">${esc((r.reglas || []).join(' · '))}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
  </div>
  <div class="caja" id="segAses"><div class="fm-cab"><h3>Por asesor hoy · ${esc(nomSel)}</h3><div class="der"><span class="muted small">asesores con solicitudes asignadas</span>
    ${ases.length ? `<button type="button" class="btn lin mini" id="sAsesRes" data-html2canvas-ignore>Copiar para WhatsApp</button>
    <button type="button" class="btn lin mini" data-foto="segAses" data-html2canvas-ignore title="Descargar como imagen">📷 Foto</button>` : ''}</div></div>
    ${ases.length ? `<div class="tabla-wrap corta"><table class="t resp tdia"><thead><tr><th>Asesor</th>${thEq}<th class="num">Solicitudes</th><th class="num">Formalizado · #</th><th class="num" title="Solicitudes del día en APROBADO INFORMA (parte del aprobado s/f)">Aprob. informa · #</th><th class="num">Aprobado s/f · #</th><th class="num">En análisis</th><th class="num">TUD</th><th class="num">Rechazos</th></tr></thead><tbody>
      ${ases.map((a) => `<tr><td data-et="Asesor">${esc(a.nombre)}</td>${colEq(a)}<td class="num" data-et="Solicitudes">${fN(a.n)}</td>
        <td class="num" data-et="Formalizado">${a.formN ? `<b>${fC(a.form)}</b> <span class="muted small">· ${a.formN}</span>` : '<span class="muted">—</span>'}</td>
        <td class="num ai-c" data-et="Aprobado informa">${a.aiN ? `${fC(a.ai)} <span class="muted small">· ${a.aiN}</span>` : '<span class="muted">—</span>'}</td>
        <td class="num" data-et="Aprobado sin formalizar">${a.aprN ? `${fC(a.apr)} <span class="muted small">· ${a.aprN}</span>` : '<span class="muted">—</span>'}</td>
        <td class="num" data-et="En análisis">${a.ana || '<span class="muted">—</span>'}</td><td class="num" data-et="TUD">${a.tud || '<span class="muted">—</span>'}</td>
        <td class="num" data-et="Rechazos">${a.rech || '<span class="muted">—</span>'}${a.resc ? ` <span class="etq ok" title="Rescatables">${a.resc}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">Sin solicitudes asignadas hoy.</p>'}
    ${aprob.length && V.meta?.pend === undefined ? `<details class="caja det"><summary>Aprobados sin formalizar para darles seguimiento (${aprob.length})</summary><div class="tabla-wrap corta"><table class="t resp"><thead><tr><th>Solicitud</th><th>Asesor</th>${thEq}<th>Estado</th><th>Tipo de crédito</th><th class="num">Monto</th><th>Aprobado</th></tr></thead><tbody>
      ${aprob.map((r) => `<tr><td data-et="Solicitud" class="nowrap">${r.s}</td><td data-et="Asesor">${asesor(r)}</td>${colEq(r)}<td data-et="Estado" class="small">${esc(r.est)}</td><td data-et="Tipo" class="small">${esc(tipoNom(r.tipo))}</td>
        <td class="num" data-et="Monto">${r.m ? fC(r.m) : '<span class="muted">—</span>'}</td><td data-et="Aprobado" class="small">${r.ha ? 'hoy ' + esc(r.ha) : r.g === 'motor' ? 'solo por motor' : r.antes ? 'días anteriores' : ''}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
  </div>`;
}
function conectarVivo(f, eqSel) {
  const rec = $('sVivoRec');
  if (rec) rec.onclick = () => { delete S.vivo[f]; cargarVivo(f); };
  const bai = $('sAIX');
  if (bai) bai.onclick = () => {
    const ok_ = entraEn(eqSel), L = [];
    for (const d of diasAI(f)) for (const r of d.filas) if (ok_(r.eq, r.nit) && esAI(r)) L.push({ d: d.fecha, r });
    L.sort((a, b) => b.d.localeCompare(a.d) || b.r.m - a.r.m);
    excel(`Aprobado_informa_diario_${nomArch(eqSel)}_${f.slice(0, 7)}.xlsx`, 'Aprobado informa', L.map(({ d, r }) => ({
      'Día': d, 'Solicitud': r.s, 'Asesor': r.prom && !r.prom.startsWith('(') ? r.prom : '', 'Equipo': nom(r.eq), 'Tipo de crédito': tipoNom(r.tipo),
      'Estado': r.est, 'Monto C$': +r.m || 0, 'Hora de aprobación': r.ha || '' })));
  };
  $('vSeguimiento').querySelectorAll('[data-rf]').forEach((b) => (b.onclick = () => { S.seg.rf = b.dataset.rf; pintar(); }));
  const b = $('sVivoRes'), V = S.vivo?.[f];
  if (V?.filas) { conectarPend(V, eqSel); conectarPorForm(V, eqSel); }
  const bas = $('sAsesRes');
  if (bas && V?.filas) bas.onclick = async () => {
    const ok_ = entraEn(eqSel), varios = eqSel in ZONAS || [TOTAL, CDN].includes(eqSel), A = {};
    for (const r of V.filas) {
      if (!ok_(r.eq, r.nit) || !r.prom || r.prom.startsWith('(')) continue;
      const a = (A[r.nit || r.prom] ||= { nombre: r.prom, eq: r.eq, n: 0, form: 0, formN: 0, ai: 0, aiN: 0, apr: 0, aprN: 0, rech: 0 });
      a.n++;
      if (r.g === 'form') { a.form += +r.m; a.formN++; }
      else if (r.g === 'apr' || r.g === 'motor') { a.apr += +r.m; a.aprN++; if (esAI(r)) { a.ai += +r.m; a.aiN++; } }
      else if (r.g === 'rech') a.rech++;
    }
    const L = Object.values(A).sort((a, b) => b.form - a.form || b.ai - a.ai || b.apr - a.apr || b.n - a.n);
    const hora = new Date(V.actualizado).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Managua' });
    const txt = `👥 Por asesor hoy · ${eqSel in ZONAS ? 'Total ' + eqSel : lbl(eqSel)} · ${ddmm(f)} ${hora}\n`
      + L.map((a) => `• ${a.nombre}${varios ? ` (${nom(a.eq)})` : ''}: ${a.n} sol.`
        + (a.formN ? ` · formalizado ${fC(a.form)} (${a.formN})` : '')
        + (a.aiN ? ` · aprob. informa ${fC(a.ai)} (${a.aiN})` : '')
        + (a.aprN > a.aiN ? ` · otros aprobados s/f ${fC(a.apr - a.ai)} (${a.aprN - a.aiN})` : '')
        + (a.rech ? ` · rechazos ${a.rech}` : '')).join('\n');
    try { await navigator.clipboard.writeText(txt); toast('Asesores copiados: péguelo en WhatsApp'); } catch { toast('No se pudo copiar'); }
  };
  const bx = $('sRescX');
  if (bx && V?.filas) bx.onclick = () => {
    const ok_ = entraEn(eqSel), rf = S.seg.rf || 'todos';
    const L = V.filas.filter((r) => ok_(r.eq, r.nit) && r.g === 'rech' && ['resc', 'manchas'].includes(r.cat) && (rf === 'todos' || r.cat === rf))
      .sort((a, b) => (a.cat === b.cat ? String(a.causa || '').localeCompare(String(b.causa || '')) : a.cat === 'resc' ? -1 : 1));
    excel(`Rechazos_rescatables_${nomArch(eqSel)}_${f}.xlsx`, 'Rescatables', L.map((r) => ({
      'Solicitud': r.s, 'Asesor': r.prom && !r.prom.startsWith('(') ? r.prom : '', 'Equipo': nom(r.eq), 'Tipo de crédito': tipoNom(r.tipo),
      'Monto C$': +r.m || 0, 'Clasificación': VIVO_CAT[r.cat]?.[0] || r.cat, 'Causa': r.causa || '', '¿Cuándo se puede rescatar?': r.resc || '',
      'Reglas del motor': (r.reglas || []).join(' · ') })));
  };
  if (!b || !V?.filas) return;
  b.onclick = async () => {
    const pct = V.meta?.hist?.pct ?? 0, meta = (e) => S.M.U[e]?.dias[f]?.meta || 0;
    const lin = (e) => { const o = sumaVivo(V.filas, e), p = proyVivo(o, pct), md = meta(e), ok_ = entraEn(e), ai = sumaAI(V.filas.filter((r) => ok_(r.eq, r.nit)));
      return `• ${nom(e)}: ${fC(o.form)} (${o.formN})${ai.n ? ` · aprob. informa ${fC(ai.m)} (${ai.n})` : ''}${md ? ` · proy ${fC(p)} = ${fP(p / md, 0)} de la meta` : ''}${o.aprN + o.motorN ? ` · aprobado s/f ${fC(o.apr + o.motor)}` : ''}`; };
    const o = sumaVivo(V.filas, eqSel), md = meta(eqSel), p = proyVivo(o, pct);
    const hora = new Date(V.actualizado).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Managua' });
    const det = eqSel === TOTAL ? `\n\nCanales\n${CANALES.map(lin).join('\n')}\n\n` + Object.keys(ZONAS).map((z) => `${z}\n${ZONAS[z].map(lin).join('\n')}`).join('\n\n') + `\n\n${lin(CORP)}` : '';
    const txt = `⏱️ Avance del día · ${NDIA[dia(f)].toLowerCase()} ${ddmm(f)} · ${hora}\n${eqSel in ZONAS ? 'Total ' + eqSel : lbl(eqSel)}: formalizado ${fC(o.form)} (${o.formN} créditos)${md ? ` · meta ${fC(md)}` : ''}\n`
      + `Proyección de cierre: ${fC(p)}${md ? ` (${fP(p / md, 0)})` : ''} · máximo ${fC(o.form + o.apr + o.motor)}\nAprobado sin formalizar: ${fC(o.apr + o.motor)} (${o.aprN + o.motorN})\n`
      + (() => { const ai = sumaAI(V.filas.filter((r) => entraEn(eqSel)(r.eq, r.nit))); return ai.n ? `  de eso, aprobado informa: ${fC(ai.m)} (${ai.n})\n` : ''; })()
      + `En análisis: ${o.pre + o.ana} · TUD: ${o.tud} · Rechazados: ${o.rech} (${o.resc} rescatables)` + det;
    try { await navigator.clipboard.writeText(txt); toast('Avance copiado: péguelo en WhatsApp'); } catch { toast('No se pudo copiar'); }
  };
}

// Cómo terminó un día: colocado contra meta y contra lo comprometido, quién colocó y quién no, y acciones que vencían.
function pintarSeguimiento() {
  const M = S.M, hab = M.cal.filter((c) => c.peso > 0).map((c) => c.fecha), conDato = hab.filter((f) => f <= M.hasta);
  if (!S.seg) { const mio = opcionesEquipo().find((e) => S.misEquipos.includes(e)); S.seg = { f: null, eq: !esGerencia() && mio ? mio : TOTAL }; }
  if (!hab.includes(S.seg.f)) S.seg.f = hab.includes(hoyManagua()) ? hoyManagua() : conDato[conDato.length - 1] || hab[0];
  const f = S.seg.f, conReal = f <= M.hasta, F = S.seg;
  if (S.vivo?.[f] === undefined) cargarVivo(f);
  const hayVivo = !!S.vivo?.[f]?.filas;
  // aprobado informa del día según su último corte en vivo (ya va incluido en el real del CIT)
  const aiDe = (e) => { const L = S.vivo?.[f]?.filas; if (!L) return null; const ok_ = entraEn(e); return sumaAI(L.filter((r) => ok_(r.eq, r.nit))); };
  const real = (e) => (conReal ? M.U[e]?.dias[f]?.real || 0 : null), cred = (e) => (conReal ? M.U[e]?.dias[f]?.creditos || 0 : null);
  const meta = (e) => M.U[e]?.dias[f]?.meta || 0;
  const colocaron = (e) => { const ok_ = entraEn(e), n = new Set(); for (const r of S.D.ases) if (r.fecha === f && +r.real > 0 && ok_(r.equipo, r.nit)) n.add(r.nit); return n.size; };
  const orden = [['Canales'], ...CANALES, ['Centros de negocio · Zona 1'], ...ZONAS['Zona 1'], 'Zona 1', ['Centros de negocio · Zona 2'], ...ZONAS['Zona 2'], 'Zona 2',
    ['Corporativo y consolidados'], CORP, CDN, TOTAL];
  const filas = orden.map((it) => {
    if (Array.isArray(it)) return `<tr class="zona"><td colspan="10">${esc(it[0])}</td></tr>`;
    const ai = aiDe(it);
    const s = sumaDia(f, it), rc = s.n && conReal ? realComp(f, it) : null, md = meta(it), rd = real(it), hoja = esHoja(it), r = hoja ? cdDe(f, it) : null;
    return `<tr class="${it === TOTAL ? 'tot' : hoja ? '' : 'sub'}"><td data-et="Grupo"><a href="#" data-seq="${esc(it)}">${esc(it in ZONAS ? 'Total ' + it : lbl(it))}</a></td>
      <td class="num" data-et="Meta del día">${md ? fC(md) : '—'}</td>
      <td class="num" data-et="Real del día">${rd != null ? `<b>${fC(rd)}</b>` : '<span class="muted">pendiente</span>'}</td>
      <td class="num ai-c" data-et="Aprob. informa">${ai?.n ? `${fC(ai.m)} <span class="muted small">· ${ai.n}</span>` : '<span class="muted">—</span>'}</td>
      <td class="num" data-et="Créditos">${rd != null ? fN(cred(it)) : '—'}</td>
      <td class="num" data-et="% vs meta">${rd != null && md ? sem(rd / md, 1) : '—'}</td>
      <td class="num c" data-et="Compromiso">${s.n ? fC(s.monto) : '<span class="muted">sin compromiso</span>'}${!hoja && s.n ? ` <span class="muted small">${s.n}/${s.de}</span>` : ''}</td>
      <td class="num c" data-et="% del compromiso">${rc != null && s.monto ? sem(rc / s.monto, 1) : '—'}</td>
      <td class="num" data-et="Asesores que colocaron">${conReal ? `${fN(colocaron(it))} <span class="muted small">· HC ${fN(hcDe(it))}</span>` : '—'}</td>
      <td data-et="¿De dónde salía?" class="small">${r?.comentario ? esc(r.comentario) : ''}</td></tr>`;
  }).join('');
  // asesores del equipo elegido
  const ok_ = entraEn(F.eq), sal = new Set(S.D.sal.map((x) => x.nit)), A = {};
  for (const m of S.D.metasA) if (ok_(m.equipo, m.nit) && !m.nit.startsWith('SIN NIT') && !sal.has(m.nit)) A[m.nit] = { nit: m.nit, nombre: m.nombre, equipo: M.destino(m.equipo), meta: +m.meta_monto, real: 0, n: 0, mes: 0, dias: new Set() };
  for (const r of S.D.ases) if (ok_(r.equipo, r.nit) && r.fecha <= f) {
    const a = (A[r.nit] ||= { nit: r.nit, nombre: r.promotor, equipo: M.destino(r.equipo), meta: 0, real: 0, n: 0, mes: 0, dias: new Set(), sinMeta: true });
    a.mes += +r.real; if (+r.real > 0) a.dias.add(r.fecha);
    if (r.fecha === f) { a.real += +r.real; a.n += +r.creditos; }
  }
  const L = Object.values(A).filter((a) => !sal.has(a.nit));
  const si = L.filter((a) => a.real > 0).sort((a, b) => b.real - a.real), no = L.filter((a) => !(a.real > 0) && !a.sinMeta).sort((a, b) => b.meta - a.meta);
  const varios = F.eq in ZONAS || [TOTAL, CDN].includes(F.eq);
  const tSi = si.length ? `<table class="t resp tdia"><thead><tr><th>Asesor</th>${varios ? '<th>Equipo</th>' : ''}<th class="num">C$ del día</th><th class="num">Créditos</th><th class="num">C$ mes al día</th></tr></thead><tbody>
    ${si.map((a, i) => `<tr><td data-et="Asesor"><span class="muted">${i + 1}.</span> ${esc(a.nombre)}</td>${varios ? `<td data-et="Equipo">${esc(nom(a.equipo))}</td>` : ''}<td class="num" data-et="C$ del día"><b>${fC(a.real)}</b></td>
      <td class="num" data-et="Créditos">${fN(a.n)}</td><td class="num" data-et="C$ mes">${fC(a.mes)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nadie colocó este día.</p>';
  const diasMes = conDato.filter((d) => d <= f).length;
  const tNo = no.length ? `<table class="t resp tdia"><thead><tr><th>Asesor</th>${varios ? '<th>Equipo</th>' : ''}<th class="num">Meta mes</th><th class="num">C$ mes al día</th><th>Días que colocó</th></tr></thead><tbody>
    ${no.map((a) => `<tr><td data-et="Asesor">${esc(a.nombre)}</td>${varios ? `<td data-et="Equipo">${esc(nom(a.equipo))}</td>` : ''}<td class="num" data-et="Meta mes">${a.meta ? fC(a.meta) : '—'}</td>
      <td class="num" data-et="C$ mes">${fC(a.mes)}</td><td data-et="Días que colocó"><span class="minibar"><i style="width:${diasMes ? Math.min(100, (a.dias.size / diasMes) * 100) : 0}%"></i></span> ${a.dias.size} de ${diasMes}</td></tr>`).join('')}</tbody></table>`
    : '<p class="small pos">Todo el equipo con meta colocó este día.</p>';
  // acciones que vencían ese día o que siguen vencidas
  const base = baseDe(F.eq), delEq = (a) => F.eq === TOTAL || a.equipo === F.eq || base.includes(a.equipo) || hojas(F.eq).includes(a.equipo);
  const acc = S.D.acc.filter((a) => delEq(a) && a.fecha_fin && a.fecha_fin <= f && !['hecha', 'no se hizo'].includes(a.estado)).sort((a, b) => b.fecha_fin.localeCompare(a.fecha_fin));
  const T = TOTAL, sT = sumaDia(f, T), rT = real(T), mT = meta(T), rcT = sT.n && conReal ? realComp(f, T) : null;
  const opt = opcionesEquipo().map((e) => `<option value="${esc(e)}" ${e === F.eq ? 'selected' : ''}>${esc(e in ZONAS ? 'Total ' + e : lbl(e))}</option>`).join('');
  $('vSeguimiento').innerHTML = `<div class="dia-bar">
      <button type="button" class="btn lin mini" data-snav="-1" aria-label="Día anterior">◀</button>
      <input type="date" id="sFecha" value="${f}" min="${hab[0]}" max="${hab[hab.length - 1]}">
      <button type="button" class="btn lin mini" data-snav="1" aria-label="Día siguiente">▶</button>
      ${hab.includes(hoyManagua()) ? '<button type="button" class="btn lin mini" data-shoy="1">Hoy</button>' : ''}
      <button type="button" class="btn lin mini" data-sult="1">Último día con datos</button>
      <span class="dia-tot"><b>${NDIA[dia(f)]} ${ddmm(f)}</b> · datos al ${fFecha(M.hasta)}</span>
      ${conReal ? '<button type="button" class="btn mini" id="sRes">Copiar resumen para WhatsApp</button>' : ''}</div>
    ${cajaVivo(f, F.eq)}
    ${conReal ? '' : `<div class="aviso-dia">La colocación oficial (CIT) de este día llega con la carga del día siguiente (hoy llega hasta el ${fFecha(M.hasta)}).${hayVivo ? ' Arriba está el avance en vivo según la bitácora; abajo, lo comprometido.' : ' Se ve solo lo comprometido.'}</div>`}
    <h3 class="sub-sec">Cierre oficial del día (carga diaria del CIT)</h3>
    <div class="kpis">
      <div class="kpi"><div class="et">Colocado del día</div><div class="cifra">${rT != null ? fM(rT) : '—'}</div><div class="small">${mT ? `meta del día ${fC(mT)}${rT != null ? ' · ' + sem(rT / mT, 1) : ''}` : ''}</div></div>
      <div class="kpi"><div class="et">Créditos del día</div><div class="cifra">${rT != null ? fN(cred(T)) : '—'}</div><div class="small">${rT != null && cred(T) ? `ticket ${fC(rT / cred(T))}` : ''}</div></div>
      <div class="kpi"><div class="et">Compromiso del día</div><div class="cifra">${sT.n ? fM(sT.monto) : '—'}</div><div class="small">${rcT != null && sT.monto ? `${sem(rcT / sT.monto, 1)} cumplido · ${sT.n} de ${sT.de} equipos` : sT.n ? `${sT.n} de ${sT.de} equipos` : 'nadie se comprometió'}</div></div>
      <div class="kpi"><div class="et">Asesores que colocaron</div><div class="cifra">${conReal ? fN(colocaron(T)) : '—'}</div><div class="small">HC ${fN(hcDe(T))} (asesores con meta en el PPTO)</div></div>
      <div class="kpi"><div class="et">Acumulado del mes al ${ddmm(f)}</div><div class="cifra">${fM(M.cal.filter((c) => c.fecha <= f && c.fecha <= M.hasta).reduce((a, c) => a + (M.U[T].dias[c.fecha]?.real || 0), 0))}</div>
        <div class="small">de ${fM(M.U[T].meta)} · debería ${fM(M.cal.filter((c) => c.fecha <= f).reduce((a, c) => a + (M.U[T].dias[c.fecha]?.meta || 0), 0))}</div></div>
    </div>
    <div class="caja" id="segTabla"><div class="fm-cab"><h3>Cómo cerró el día por equipo — ${NDIA[dia(f)]} ${ddmm(f)}</h3>
      <div class="der"><span class="muted small">Toque un equipo para ver a su gente abajo</span>
      <button type="button" class="btn lin mini" data-foto="segTabla" data-html2canvas-ignore title="Descargar esta tabla como imagen">📷 Foto</button></div></div>
      <div class="tabla-wrap"><table class="t resp fm tdia"><thead><tr><th>Grupo</th><th class="num">Meta del día</th><th class="num">Real del día</th><th class="num" title="Aprobado informa del día según el último corte en vivo: ya va incluido en el real del CIT">De eso, aprob. informa · #</th><th class="num">Créditos</th><th class="num">% vs meta</th>
        <th class="num c">Compromiso</th><th class="num c">% del compromiso</th><th class="num">Asesores que colocaron</th><th>¿De dónde salía el compromiso?</th></tr></thead><tbody>${filas}</tbody></table></div>
      <p class="small muted">De eso, aprob. informa: solicitudes del día que quedaron en APROBADO INFORMA en el último corte en vivo (la obligación ya está creada, por eso el CIT ya las cuenta en el real; falta pasarlas a formalizado en Genesis). % del compromiso: en zonas y totales solo cuenta a los equipos que se comprometieron. Asesores que colocaron: personas distintas con al menos un desembolso ese día; HC: asesores con meta en el PPTO del mes (pueden colocar personas sin meta, como Corporativo o ingresos nuevos).</p></div>
    <div class="caja"><div class="fm-cab"><h3>La gente del día</h3><label class="mc-sel">Equipo <select id="sEq">${opt}</select></label></div>
      <div class="dos"><div><h4>Colocaron (${si.length})</h4><div class="tabla-wrap">${tSi}</div></div>
        <div><h4>No colocaron (${no.length})</h4><div class="tabla-wrap">${tNo}</div></div></div>
      <p class="small muted">"No colocaron": asesores con meta en el PPTO, sin salida registrada, que no tuvieron desembolsos ese día.</p></div>
    <div class="caja"><div class="fm-cab"><h3>Acciones vencidas sin cerrar al ${ddmm(f)}</h3><span class="muted small">${esc(F.eq in ZONAS ? 'Total ' + F.eq : lbl(F.eq))}</span></div>
      ${acc.length ? `<ul class="small">${acc.map((a) => `<li><b>${esc(nom(a.equipo))}</b>: ${esc(a.texto)}${a.responsable ? ` · ${esc(a.responsable)}` : ''} · vencía ${fFecha(a.fecha_fin)} <span class="etq ${a.fecha_fin === f ? 'warn' : 'bad'}">${a.fecha_fin === f ? 'vence este día' : 'vencida'}</span></li>`).join('')}</ul>`
        : '<p class="small muted">No hay acciones vencidas para este equipo.</p>'}</div>`;
  const V = $('vSeguimiento'), ir = (x) => { S.seg.f = x; pintar(); };
  V.querySelectorAll('[data-snav]').forEach((b) => (b.onclick = () => { const i = hab.indexOf(f) + +b.dataset.snav; if (hab[i]) ir(hab[i]); }));
  V.querySelectorAll('[data-sult]').forEach((b) => (b.onclick = () => ir(conDato[conDato.length - 1] || hab[0])));
  V.querySelectorAll('[data-shoy]').forEach((b) => (b.onclick = () => ir(hoyManagua())));
  conectarVivo(f, F.eq);
  $('sFecha').onchange = (e) => { const v = e.target.value; ir(hab.includes(v) ? v : hab.filter((x) => x <= v).pop() || hab[0]); };
  $('sEq').onchange = (e) => { S.seg.eq = e.target.value; pintar(); };
  V.querySelectorAll('[data-seq]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); S.seg.eq = a.dataset.seq; pintar(); }));
  V.querySelectorAll('[data-foto]').forEach((b) => (b.onclick = () => foto(b.dataset.foto, `Seguimiento_${f}`)));
  const br = $('sRes');
  if (br) br.onclick = async () => {
    const lin = (e) => { const s = sumaDia(f, e), r = real(e), rc = s.n ? realComp(f, e) : null;
      const ai = aiDe(e);
      return `• ${nom(e)}: ${fC(r)}${meta(e) ? ` (${fP(r / meta(e), 0)} de la meta)` : ''}${ai?.n ? ` · de eso aprob. informa ${fC(ai.m)} (${ai.n})` : ''}${s.n ? ` · comprometió ${fC(s.monto)} → ${fP(rc / s.monto, 0)}` : ''}`; };
    const txt = `📊 Seguimiento del día · ${NDIA[dia(f)].toLowerCase()} ${ddmm(f)}\nTotal: ${fC(rT)}${mT ? ` (${fP(rT / mT)} de la meta del día ${fC(mT)})` : ''}${aiDe(T)?.n ? `\nDe eso, aprobado informa: ${fC(aiDe(T).m)} (${aiDe(T).n}) · falta pasarlo a formalizado` : ''}${sT.n ? `\nCompromiso: ${fC(sT.monto)} · cumplido ${fP(rcT / sT.monto)}` : ''}\nAsesores que colocaron: ${colocaron(T)} de ${hcDe(T)}\n\n`
      + `Canales\n${CANALES.map(lin).join('\n')}\n\n` + Object.keys(ZONAS).map((z) => `${z} — ${fC(real(z))}\n${ZONAS[z].map(lin).join('\n')}`).join('\n\n') + `\n\n${lin(CORP)}`;
    try { await navigator.clipboard.writeText(txt); toast('Resumen copiado: péguelo en WhatsApp'); } catch { toast('No se pudo copiar'); }
  };
}

// ------------------------------------------------------------------ auditoría (Gerencia y administrador)
const AUD_TABLA = { tc_compromisos_semana: 'Compromiso semanal', tc_compromisos_dia: 'Compromiso del día', tc_acciones: 'Acción', tc_salidas: 'Salida de asesor',
  tc_perfiles: 'Usuario', tc_perfil_equipos: 'Equipos de usuario', tc_feriados: 'Día hábil / feriado', tc_config: 'Configuración', tc_metas_asesor: 'Meta por asesor',
  tc_semanas_cerradas: 'Cierre de semana', tc_equipos: 'Equipo', tc_asignaciones: 'Asignación', tc_correcciones: 'Corrección de promotor' };
const AUD_ACCION = { INSERT: ['creó', 'ok'], UPDATE: ['editó', 'info'], DELETE: ['borró', 'bad'] };
const AUD_CAMPO = { monto: 'Compromiso C$', creditos: '# créditos', comentario: 'Comentario', hallazgo1: 'Hallazgo 1', hallazgo2: 'Hallazgo 2', hallazgo3: 'Hallazgo 3',
  validado: 'Validado', texto: 'Acción', responsable: 'Responsable', fecha_inicio: 'Inicio', fecha_fin: 'Fin', estado: 'Estado', meta: 'Meta', real: 'Real',
  principal: 'Principal', rol: 'Rol', nombre: 'Nombre', valor: 'Valor', descripcion: 'Descripción', fecha_salida: 'Fecha de salida', motivo: 'Motivo',
  meta_monto: 'Meta C$', meta_creditos: 'Meta #', destino: 'Destino', nit_promotor: 'Promotor', cambiar_clave: 'Debe cambiar clave' };
const AUD_OCULTOS = ['actualizado_en', 'actualizado_por', 'validado_en', 'validado_por', 'creado_en', 'creado_por', 'cerrada_en', 'id'];
const AUD_CLAVE = { tc_compromisos_semana: ['monto', 'creditos'], tc_compromisos_dia: ['monto', 'creditos', 'comentario'], tc_acciones: ['texto', 'responsable', 'estado', 'fecha_fin'],
  tc_salidas: ['nombre', 'fecha_salida'], tc_perfiles: ['nombre', 'rol', 'estado'], tc_feriados: ['valor', 'descripcion'], tc_metas_asesor: ['meta_monto', 'meta_creditos'] };
function audRegistro(r) {
  const o = r.despues || r.antes || {}, n = (id) => S.nombres?.[id] || '';
  switch (r.tabla) {
    case 'tc_compromisos_semana': return `${nom(o.equipo)} · S${o.semana} ${o.mes ? nombreMes(o.mes) : ''}`;
    case 'tc_compromisos_dia': return `${nom(o.equipo)} · ${fFecha(o.fecha)}`;
    case 'tc_acciones': return `${nom(o.equipo)} · acción #${o.id}`;
    case 'tc_salidas': return `${o.nombre} · ${nom(o.equipo)}`;
    case 'tc_perfiles': return `${o.nombre} (${o.usuario})`;
    case 'tc_perfil_equipos': return `${n(o.perfil_id) || 'usuario'} · ${o.equipo}`;
    case 'tc_feriados': return fFecha(o.fecha);
    case 'tc_config': return o.clave;
    case 'tc_metas_asesor': return `${o.nombre} · ${o.mes ? nombreMes(o.mes) : ''}`;
    case 'tc_semanas_cerradas': return `S${o.semana} ${o.mes ? nombreMes(o.mes) : ''}`;
    default: return o.equipo || o.clave || '';
  }
}
const audVal = (v) => (v == null || v === '' ? '∅' : typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : typeof v === 'boolean' ? (v ? 'sí' : 'no') : String(v));
function audCambios(r) {
  if (r.accion === 'UPDATE' && r.antes && r.despues)
    return Object.keys(r.despues).filter((k) => !AUD_OCULTOS.includes(k) && JSON.stringify(r.antes[k]) !== JSON.stringify(r.despues[k]))
      .map((k) => ({ k, a: r.antes[k], d: r.despues[k] }));
  const o = r.despues || r.antes || {};
  return (AUD_CLAVE[r.tabla] || []).filter((k) => o[k] != null && o[k] !== '').map((k) => ({ k, d: o[k] }));
}
async function cargarAuditoria(desdeCero) {
  const A = S.aud;
  if (desdeCero) { A.rows = []; A.fin = false; }
  A.cargando = true;
  try {
    let q = sb.from('tc_auditoria').select('*').order('id', { ascending: false }).range(A.rows.length, A.rows.length + 199);
    if (A.tabla) q = q.eq('tabla', A.tabla);
    const r = ok(await q);
    A.rows = A.rows.concat(r); A.fin = r.length < 200;
  } catch (err) { toast('No se pudo leer la auditoría: ' + errMsg(err), 5000); }
  A.cargando = false;
  if (S.vista === 'auditoria') pintarAuditoria();
}
function pintarAuditoria() {
  if (!esGerencia()) { $('vAuditoria').innerHTML = '<div class="caja"><p class="muted">La auditoría solo la ven Gerencia y el administrador.</p></div>'; return; }
  const A = (S.aud ||= { rows: [], tabla: '', q: '', fin: false, cargando: false, listo: false });
  if (!S.nombres) { S.nombres = {}; sb.from('tc_perfiles').select('id,nombre').then((r) => { for (const p of r.data || []) S.nombres[p.id] = p.nombre; if (S.vista === 'auditoria') pintar(); }); }
  if (!A.listo) { A.listo = true; cargarAuditoria(true); }
  const q = A.q.toLowerCase();
  const rows = A.rows.filter((r) => !q || [r.nombre, AUD_TABLA[r.tabla], audRegistro(r), JSON.stringify(r.despues || r.antes || {})].join(' ').toLowerCase().includes(q));
  const det = (r) => audCambios(r).map((c) => `<span class="chg"><b>${esc(AUD_CAMPO[c.k] || c.k)}:</b> ${'a' in c ? `<s>${esc(audVal(c.a))}</s> → ` : ''}<ins>${esc(audVal(c.d))}</ins></span>`).join('');
  $('vAuditoria').innerHTML = `<div class="caja"><div class="fm-cab"><h3>Bitácora de auditoría</h3><span class="muted small">Cada cambio queda registrado con quién, cuándo y qué cambió. Nadie la puede modificar ni borrar.</span></div>
    <div class="fila aud-filtros"><select id="audT"><option value="">Todo</option>${Object.entries(AUD_TABLA).map(([k, v]) => `<option value="${k}" ${k === A.tabla ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <input id="audQ" placeholder="Buscar por persona, equipo o texto…" value="${esc(A.q)}" autocomplete="off">
      <button type="button" class="btn lin mini" id="audR">Actualizar</button><button type="button" class="btn lin mini" id="audX">Descargar CSV</button></div>
    ${A.cargando && !A.rows.length ? '<p class="muted">Cargando…</p>' : rows.length ? `<div class="tabla-wrap"><table class="t resp aud"><thead><tr><th>Fecha</th><th>Usuario</th><th>Tipo</th><th>Registro</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td data-et="Fecha" class="nowrap">${new Date(r.en).toLocaleString('es-NI', { dateStyle: 'short', timeStyle: 'short' })}</td><td data-et="Usuario">${esc(r.nombre || 'sistema')}</td>
        <td data-et="Tipo">${esc(AUD_TABLA[r.tabla] || r.tabla)}</td><td data-et="Registro">${esc(audRegistro(r))}</td>
        <td data-et="Acción"><span class="etq ${(AUD_ACCION[r.accion] || [])[1] || ''}">${esc((AUD_ACCION[r.accion] || [r.accion])[0])}</span></td><td data-et="Detalle" class="small">${det(r)}</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="muted">Sin movimientos${A.q ? ' para esa búsqueda' : ''}.</p>`}
    ${A.fin ? '' : `<div class="fila" style="justify-content:center;margin-top:10px"><button type="button" class="btn lin mini" id="audM" ${A.cargando ? 'disabled' : ''}>Cargar más</button></div>`}
    <p class="small muted">Se muestran los ${fN(A.rows.length)} movimientos más recientes${A.tabla ? ' de ese tipo' : ''}. La búsqueda filtra lo cargado.</p></div>`;
  $('audT').onchange = (e) => { A.tabla = e.target.value; cargarAuditoria(true); };
  $('audQ').oninput = (e) => { A.q = e.target.value; const p = e.target.selectionStart; pintarAuditoria(); const i = $('audQ'); i.focus(); i.setSelectionRange(p, p); };
  $('audR').onclick = () => cargarAuditoria(true);
  const m = $('audM'); if (m) m.onclick = () => cargarAuditoria(false);
  $('audX').onclick = () => csv(`auditoria_4dx_${hoyManagua()}.csv`, ['Fecha', 'Usuario', 'Tipo', 'Registro', 'Acción', 'Detalle'],
    rows.map((r) => [new Date(r.en).toLocaleString('es-NI'), r.nombre || 'sistema', AUD_TABLA[r.tabla] || r.tabla, audRegistro(r), (AUD_ACCION[r.accion] || [r.accion])[0],
      audCambios(r).map((c) => `${AUD_CAMPO[c.k] || c.k}: ${'a' in c ? audVal(c.a) + ' → ' : ''}${audVal(c.d)}`).join(' | ')]));
}

// ------------------------------------------------------------------ descargas (respaldo)
function descargar(nombre, contenido, tipo) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([contenido], { type: tipo })); a.download = nombre;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
}
// Excel (.xlsx) a partir de una lista de objetos: una columna por llave, anchos según el contenido
const nomArch = (eq) => String(eq in ZONAS ? 'Total ' + eq : lbl(eq)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_');
function excel(nombre, hoja, filas) {
  if (typeof XLSX === 'undefined') { toast('No cargó la librería de Excel; recargue la página'); return; }
  if (!filas.length) { toast('No hay filas para descargar'); return; }
  const ws = XLSX.utils.json_to_sheet(filas), cab = Object.keys(filas[0]);
  ws['!cols'] = cab.map((k) => ({ wch: Math.min(60, Math.max(k.length, ...filas.map((r) => String(r[k] ?? '').length)) + 2) }));
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: filas.length, c: cab.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, hoja.slice(0, 31));
  XLSX.writeFile(wb, nombre);
  toast('Descarga lista');
}
// CSV con ; y BOM: Excel en español lo abre en columnas
function csv(nombre, cab, filas) {
  const q = (v) => { const s = v == null ? '' : String(v); return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  descargar(nombre, '﻿' + [cab, ...filas].map((r) => r.map(q).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
}
async function nombresPerfiles() {
  if (!S.nombres || !Object.keys(S.nombres).length) { S.nombres = {}; for (const p of ok(await sb.from('tc_perfiles').select('id,nombre'))) S.nombres[p.id] = p.nombre; }
  return (id) => S.nombres[id] || '';
}
function cajaRespaldo() {
  return `<div class="caja"><h3>Respaldo y descargas</h3>
    <p class="small muted">Descargue todo cada mes y guárdelo en su carpeta. Los CSV abren directo en Excel.</p>
    <div class="fila"><button type="button" class="btn" id="bkJson">Respaldo completo (JSON)</button>
      <button type="button" class="btn lin" id="bkComp">Compromisos semanales (CSV)</button>
      <button type="button" class="btn lin" id="bkDia">Compromisos del día (CSV)</button>
      <button type="button" class="btn lin" id="bkAcc">Acciones (CSV)</button></div>
    <p class="small muted">El respaldo completo trae todos los meses: compromisos, acciones, salidas, días hábiles, configuración, metas por asesor, cierres de semana y equipos por usuario.
    Los CSV traen el mes de ${nombreMes(S.D.mes)} (acciones: todas).</p></div>`;
}
function conectarRespaldo() {
  const hoy = hoyManagua(), mes = S.D.mes.slice(0, 7);
  const tryd = (fn) => async () => { try { await fn(); toast('Descarga lista'); } catch (err) { toast('No se pudo descargar: ' + errMsg(err), 5000); } };
  $('bkJson').onclick = tryd(async () => {
    const tablas = ['tc_compromisos_semana', 'tc_compromisos_dia', 'tc_acciones', 'tc_salidas', 'tc_feriados', 'tc_config', 'tc_metas_asesor', 'tc_semanas_cerradas', 'tc_perfil_equipos', 'tc_asignaciones', 'tc_correcciones'];
    const out = { generado: new Date().toISOString(), por: S.perfil.nombre };
    for (const t of tablas) out[t] = await todo(t);
    descargar(`respaldo_4dx_${hoy}.json`, JSON.stringify(out, null, 1), 'application/json');
  });
  $('bkComp').onclick = tryd(async () => {
    const n = await nombresPerfiles();
    csv(`compromisos_semana_${mes}.csv`, ['Mes', 'Semana', 'Equipo', 'Compromiso C$', 'Compromiso #', 'Hallazgo 1', 'Hallazgo 2', 'Hallazgo 3', 'Validado', 'Validado por', 'Validado en', 'Actualizado por', 'Actualizado en'],
      S.D.comp.map((c) => [c.mes, c.semana, c.equipo, c.monto, c.creditos, c.hallazgo1, c.hallazgo2, c.hallazgo3, c.validado ? 'sí' : 'no', n(c.validado_por), c.validado_en, n(c.actualizado_por), c.actualizado_en]));
  });
  $('bkDia').onclick = tryd(async () => {
    const n = await nombresPerfiles();
    csv(`compromisos_dia_${mes}.csv`, ['Fecha', 'Equipo', 'Compromiso C$', 'Compromiso #', 'Comentario', 'Real del día', 'Actualizado por', 'Actualizado en'],
      [...S.D.compDia].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.equipo.localeCompare(b.equipo))
        .map((c) => [c.fecha, c.equipo, c.monto, c.creditos, c.comentario, c.fecha <= S.M.hasta ? S.M.U[c.equipo]?.dias[c.fecha]?.real ?? 0 : '', n(c.actualizado_por), c.actualizado_en]));
  });
  $('bkAcc').onclick = tryd(async () => {
    const n = await nombresPerfiles();
    csv(`acciones_4dx_${hoy}.csv`, ['Id', 'Equipo', 'Acción', 'Responsable', 'Inicio', 'Fin', 'Estado', 'Meta', 'Real', 'Principal', 'Comentario', 'Creada por', 'Actualizada en'],
      S.D.acc.map((a) => [a.id, a.equipo, a.texto, a.responsable, a.fecha_inicio, a.fecha_fin, a.estado, a.meta, a.real, a.principal, a.comentario, n(a.creado_por), a.actualizado_en]));
  });
}

// ------------------------------------------------------------------ resumen por canal de constancia (Números del equipo)
function cajaResumenCanal() {
  const modoP = S.resModo || 'semana', eqs = [TOTAL, CDN, 'Zona 1', 'Zona 2', ...CANALES, CORP];
  let modo = modoP, D = 0;
  const filas = eqs.map((e) => {
    const G = gente(e, modoP); modo = G.modo; D = G.D;
    const act = G.act, c = (k) => act.filter((a) => a.ritmo === k).length, prom = act.length ? act.reduce((s, a) => s + a.dias.size, 0) / act.length : 0;
    return `<tr class="${e === TOTAL ? 'tot' : [CDN, 'Zona 1', 'Zona 2'].includes(e) ? 'sub' : ''}"><td data-et="Canal">${esc(e in ZONAS ? 'CDN ' + e : lbl(e))}</td>
      <td class="num" data-et="${RITMO.diario[0]}"><b>${fN(c('diario'))}</b></td><td class="num" data-et="${RITMO.cada2[0]}">${fN(c('cada2'))}</td>
      <td class="num" data-et="${RITMO.cada3[0]}">${fN(c('cada3'))}</td><td class="num" data-et="${RITMO.sin[0]}">${c('sin') ? `<span class="neg">${fN(c('sin'))}</span>` : '0'}</td>
      <td class="num" data-et="Personas">${fN(act.length)}</td><td class="num" data-et="% casi todos los días">${act.length ? sem(c('diario') / act.length, 0.5, fP(c('diario') / act.length)) : '—'}</td>
      <td class="num" data-et="Días promedio">${fN1(prom)} <span class="muted small">de ${D}</span></td></tr>`;
  }).join('');
  return `<div class="caja"><div class="fm-cab"><h3>Resumen por canal — ¿cuánta gente coloca?</h3>
      <div class="der"><div class="seg" role="group" aria-label="Período"><span>Ver</span>${[['semana', `Semana S${S.M.semAct}`], ['mes', 'Mes']].map(([k, t]) => `<button type="button" data-rmodo="${k}" class="${modoP === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      <span>${D} ${D === 1 ? 'día hábil' : 'días hábiles'} con datos${modo === 'semana' ? ' esta semana' : ' en el mes'}</span></div></div>
    ${modo !== modoP ? '<p class="small muted">La semana todavía no tiene días con datos: abajo, la constancia del mes.</p>' : ''}
    <div class="tabla-wrap"><table class="t resp fm tdia"><thead><tr><th>Canal</th><th class="num">${RITMO.diario[0]}</th><th class="num">${RITMO.cada2[0]}</th><th class="num">${RITMO.cada3[0]}</th>
      <th class="num">${RITMO.sin[0]}</th><th class="num">Personas</th><th class="num">% casi todos los días</th><th class="num">Días con colocación en promedio</th></tr></thead><tbody>${filas}</tbody></table></div>
    <p class="small muted">Personas: con meta en el PPTO o con colocación en el mes, sin las que salieron. Mismo ritmo que en Hallazgos: días hábiles con datos ÷ días que colocó (casi todos los días hasta 1.15, cada 2 hasta 2.3).
      El % se pinta en verde desde 50% de la gente colocando casi todos los días.</p></div>`;
}

// ------------------------------------------------------------------ configuración (administrador)
function pintarConfig() {
  const M = S.M, D = S.D;
  $('vConfig').innerHTML = `
    <div class="caja"><h3>Metas por asesor (Excel PPTO)</h3>
      <p class="small muted">Suba el Excel del mes (hoja <b>PPTO</b>: CEDULA, NOMBRE, OFICINA, PUESTO, META GENERAL, Q CREDITOS). Reemplaza las metas por asesor del mes de la fecha del archivo.
      Metas cargadas para ${nombreMes(D.mes)}: <b>${D.metasA.length}</b> asesores.</p>
      <input type="file" id="fPpto" accept=".xlsx,.xls" style="max-width:420px"><div id="ppPrev"></div></div>
    <div class="caja"><h3>Corporativo por zona</h3>
      <p class="small muted">Los ejecutivos de Corporativo no tienen sucursal: lo que colocan suma al CDN y a la zona que se les asigne aquí, nunca a una sucursal
      (cuando cubren una sucursal, ese crédito ya viene con la sucursal). La asignación se mantiene de un mes a otro.</p>
      ${corpPersonas().length ? `<div class="tabla-wrap"><table class="t"><thead><tr><th>Ejecutivo</th><th class="num">Meta del mes</th><th class="num">Colocación</th><th>Zona</th></tr></thead><tbody>
        ${corpPersonas().map((p) => `<tr><td>${esc(p.nombre)}</td><td class="num">${p.meta ? fC(p.meta) : '—'}</td><td class="num">${fC(p.real)}</td>
          <td><select data-corp="${esc(p.nit)}" style="max-width:160px"><option value="">Sin zona</option>${Object.keys(ZONAS).map((z) => `<option ${z === p.zona ? 'selected' : ''}>${z}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table></div><div class="fila" style="margin-top:8px"><button class="btn" id="btnCorp">Guardar zonas</button></div>`
      : '<p class="small">No hay ejecutivos de Corporativo en el PPTO ni en la colocación de este mes.</p>'}</div>
    <div class="caja"><h3>Coberturas de Corporativo</h3>
      <p class="small muted">Cuando un ejecutivo de Corporativo cubre a un asesor de una sucursal (vacaciones, despido), lo que coloca en esas fechas suma a esa sucursal y a su zona, no a la zona del ejecutivo.
      Si el crédito ya viene con la sucursal en el reporte, no se cuenta dos veces.</p>
      <div class="fila"><select id="cobNit" style="max-width:220px">${corpPersonas().map((p) => `<option value="${esc(p.nit)}">${esc(p.nombre)}</option>`).join('')}</select>
        <select id="cobSuc" style="max-width:170px">${CDNS.map((c) => `<option>${c}</option>`).join('')}</select>
        <input type="date" id="cobDesde" style="max-width:160px" title="Desde"><input type="date" id="cobHasta" style="max-width:160px" title="Hasta">
        <button class="btn" id="btnCob">Agregar cobertura</button></div>
      <p class="small">${D.corpCob.length ? D.corpCob.map((c, i) => `${esc(corpPersonas().find((p) => p.nit === c.nit)?.nombre || c.nit)} cubre <b>${esc(c.sucursal)}</b> del ${fFecha(c.desde)} al ${fFecha(c.hasta)} <a href="#" data-cobq="${i}">quitar</a>`).join('<br>') : 'Sin coberturas registradas.'}</p></div>
    <div class="caja"><h3>Días hábiles y feriados</h3>
      <p class="small muted">El calendario sale de la meta diaria (${M.dhMes} días hábiles en ${nombreMes(D.mes)}). Aquí puede corregir un día: 0 = no hábil, 0.5 = medio día, 1 = completo.</p>
      <div class="fila"><input type="date" id="fFec" style="max-width:170px"><select id="fVal" style="max-width:110px"><option>0</option><option>0.5</option><option>1</option></select>
      <input id="fDes" placeholder="Descripción" style="max-width:260px"><button class="btn" id="btnFer">Guardar día</button></div>
      <p class="small">${D.fer.length ? D.fer.map((f) => `${fFecha(f.fecha)} = ${f.valor} ${esc(f.descripcion || '')} <a href="#" data-borrafer="${f.fecha}">quitar</a>`).join(' · ') : 'Sin correcciones.'}</p></div>
    <div class="caja"><h3>Cierre de semanas</h3><p class="small muted">Una semana cerrada solo la puede modificar el administrador.</p>
      <div id="semCierre" class="fila"></div></div>
    <div class="caja"><h3>Última carga</h3><p class="small">Carga #${D.carga.id} · ${new Date(D.carga.cargado_en).toLocaleString('es-NI')} · datos hasta ${fFecha(D.carga.datos_hasta)}</p>
      <ul class="small">${(D.carga.avisos || []).map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>
    ${cajaRespaldo()}`;
  conectarRespaldo();
  $('fPpto').onchange = leerPpto;
  const guardarCob = async (valor, msg) => {
    try { ok(await sb.from('tc_config').upsert({ clave: 'corporativo_coberturas', valor })); toast(msg); await cargar(); }
    catch (err) { toast('Error: ' + errMsg(err), 5000); }
  };
  $('btnCob').onclick = () => {
    const c = { nit: $('cobNit').value, sucursal: $('cobSuc').value, desde: $('cobDesde').value, hasta: $('cobHasta').value };
    if (!c.nit) return toast('No hay ejecutivos de Corporativo este mes');
    if (!c.desde || !c.hasta || c.hasta < c.desde) return toast('Revise las fechas desde y hasta');
    guardarCob([...D.corpCob, c], 'Cobertura guardada');
  };
  $('vConfig').querySelectorAll('[data-cobq]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); guardarCob(D.corpCob.filter((_, i) => i !== +a.dataset.cobq), 'Cobertura quitada'); }));
  if ($('btnCorp')) $('btnCorp').onclick = async () => {
    const valor = { ...D.corpZonas };
    for (const sel of $('vConfig').querySelectorAll('[data-corp]')) { if (sel.value) valor[sel.dataset.corp] = sel.value; else delete valor[sel.dataset.corp]; }
    try { ok(await sb.from('tc_config').upsert({ clave: 'corporativo_zonas', valor })); toast('Zonas de Corporativo guardadas'); await cargar(); }
    catch (err) { toast('Error: ' + errMsg(err), 5000); }
  };
  $('btnFer').onclick = async () => {
    if (!$('fFec').value) return toast('Elija la fecha');
    try { ok(await sb.from('tc_feriados').upsert({ fecha: $('fFec').value, valor: +$('fVal').value, descripcion: $('fDes').value || null })); toast('Día guardado'); await cargar(); }
    catch (err) { toast('Error: ' + errMsg(err), 5000); }
  };
  $('vConfig').querySelectorAll('[data-borrafer]').forEach((a) => (a.onclick = async (e) => {
    e.preventDefault(); try { ok(await sb.from('tc_feriados').delete().eq('fecha', a.dataset.borrafer)); await cargar(); } catch (err) { toast('Error: ' + errMsg(err)); }
  }));
  pintarCierres();
}

async function pintarCierres() {
  const D = S.D, cerr = ok(await sb.from('tc_semanas_cerradas').select('semana').eq('mes', D.mes)).map((r) => r.semana);
  $('semCierre').innerHTML = Object.values(S.M.semanas).map((s) => `<button class="btn ${cerr.includes(s.semana) ? '' : 'lin'} mini" data-sem="${s.semana}">S${s.semana} ${cerr.includes(s.semana) ? '· cerrada (abrir)' : '· abierta (cerrar)'}</button>`).join('');
  $('semCierre').querySelectorAll('[data-sem]').forEach((b) => (b.onclick = async () => {
    const s = +b.dataset.sem;
    try {
      if (cerr.includes(s)) ok(await sb.from('tc_semanas_cerradas').delete().match({ mes: D.mes, semana: s }));
      else ok(await sb.from('tc_semanas_cerradas').insert({ mes: D.mes, semana: s, cerrada_por: S.perfil.id }));
      pintarCierres();
    } catch (err) { toast('Error: ' + errMsg(err), 5000); }
  }));
}

async function leerPpto(e) {
  const file = e.target.files[0]; if (!file) return;
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  const hoja = wb.Sheets['PPTO'] || wb.Sheets[wb.SheetNames.find((n) => norm(n) === 'PPTO')];
  if (!hoja) return ($('ppPrev').innerHTML = '<p class="error-txt">El archivo no tiene la hoja PPTO.</p>');
  // Solo la tabla de la izquierda (FECHA … Q CREDITOS): a la derecha la hoja trae tablas auxiliares con
  // columnas del mismo nombre (Nombre, CANAL) que no deben mezclarse. Se lee hasta la primera columna sin
  // encabezado y hasta la primera fila sin nombre.
  const matriz = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: null, raw: true });
  const enc = matriz[0] || [];
  let finCol = enc.findIndex((h) => h == null || String(h).trim() === '');
  if (finCol < 0) finCol = enc.length;
  const col = {};
  enc.slice(0, finCol).forEach((h, i) => { const k = norm(h); if (!(k in col)) col[k] = i; });
  const faltan = ['CEDULA', 'NOMBRE', 'OFICINA', 'METAGENERAL', 'QCREDITOS'].filter((k) => !(k in col));
  if (faltan.length) return ($('ppPrev').innerHTML = `<p class="error-txt">Faltan columnas en la hoja PPTO: ${faltan.join(', ')}</p>`);
  const filas = [];
  for (const fila of matriz.slice(1)) {
    if (fila[col.NOMBRE] == null || String(fila[col.NOMBRE]).trim() === '') break;
    filas.push(Object.fromEntries(Object.entries(col).map(([k, i]) => [k, fila[i]])));
  }
  const rows = [], errores = [];
  let mes = null;
  for (const r of filas) {
    const equipo = equipoDe(r.OFICINA) || equipoDe(r.CANAL);
    if (!equipo) { errores.push(`${r.NOMBRE}: oficina "${r.OFICINA}" no reconocida`); continue; }
    const f = r.FECHA instanceof Date ? r.FECHA : null;
    if (f && !mes) mes = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-01`;
    const nit = nitDe(r.CEDULA) || 'SIN NIT · ' + String(r.NOMBRE).trim();
    rows.push({ nit, nombre: String(r.NOMBRE).trim(), equipo, puesto: r.PUESTO ? String(r.PUESTO).trim() : null,
      meta_monto: +(r.METAGENERAL || 0), meta_creditos: +(r.QCREDITOS || 0) });
  }
  mes ||= S.D.mes;
  // sin cédulas repetidas
  const unicos = Object.values(Object.fromEntries(rows.map((r) => [r.nit, { ...r, mes }])));
  const porEq = {};
  for (const r of unicos) { const x = (porEq[r.equipo] ||= { n: 0, monto: 0, cred: 0 }); x.n++; x.monto += r.meta_monto; x.cred += r.meta_creditos; }
  const metaSql = (eq) => S.D.diario.filter((d) => d.equipo === eq).reduce((s, d) => s + +d.meta, 0);
  $('ppPrev').innerHTML = `<p class="small">Mes del archivo: <b>${nombreMes(mes)}</b> · ${unicos.length} asesores${unicos.some((r) => r.nit.startsWith('SIN NIT')) ? ` · ${unicos.filter((r) => r.nit.startsWith('SIN NIT')).length} sin cédula (ya no están: su meta sigue sumando al equipo)` : ''}</p>
    ${errores.length ? `<p class="error-txt small">${errores.map(esc).join('<br>')}</p>` : ''}
    <div class="tabla-wrap"><table class="t"><thead><tr><th>Equipo</th><th class="num">Asesores</th><th class="num">Meta PPTO</th><th class="num">Meta del sistema</th><th class="num">Meta #</th></tr></thead><tbody>
    ${Object.entries(porEq).map(([eq, x]) => `<tr><td>${esc(eq)}</td><td class="num">${x.n}</td><td class="num">${fC(x.monto)}</td><td class="num">${mes === S.D.mes ? fC(metaSql(eq)) : '—'}</td><td class="num">${fN(x.cred)}</td></tr>`).join('')}
    </tbody></table></div><button class="btn" id="btnPpto" style="margin-top:8px">Guardar metas de ${nombreMes(mes)}</button>`;
  $('btnPpto').onclick = async () => {
    try {
      ok(await sb.from('tc_metas_asesor').delete().eq('mes', mes));
      ok(await sb.from('tc_metas_asesor').insert(unicos));
      toast(`Metas de ${unicos.length} asesores guardadas`); await cargar();
    } catch (err) { toast('Error: ' + errMsg(err), 6000); }
  };
}

// ------------------------------------------------------------------ usuarios (administrador)
// Tipos de perfil: cada uno es un rol más los equipos asignados; u = usuario sugerido (el nombre del perfil)
const TIPOS_PERFIL = {
  gerente_comercial: { t: 'Gerente comercial', rol: 'gerencia', u: () => 'Gerente comercial', d: 'Ve y edita todo, valida compromisos y fichas, y entra a Usuarios, Auditoría y Configuración.' },
  canal: { t: 'Líder de canal', rol: 'editor', eqs: () => CANALES, u: (e) => `Lider ${e}`, d: 'Edita los compromisos (semanal y del día), hallazgos y acciones de su canal.' },
  zona: { t: 'Jefe de zona CDN', rol: 'editor', eqs: () => Object.keys(ZONAS), u: (e) => `Jefe ${e}`, d: 'Edita los compromisos, hallazgos y acciones de su zona y los compromisos del día de los CDN de la zona.' },
  sucursal: { t: 'Gerente de sucursal', rol: 'lectura', eqs: () => CDNS, u: (e) => `Gerente ${e}`, d: 'Ve todo el tablero (su sucursal por omisión). No edita.' },
  pais: { t: 'Gerente país', rol: 'pais', u: () => 'Gerente pais', d: 'Solo ve Marcador, Seguimiento y Cumplimiento. No edita.' },
  lectura: { t: 'Solo lectura', rol: 'lectura', d: 'Ve todas las pestañas sin editar.' },
  admin: { t: 'Administrador', rol: 'admin', soloAdmin: true, d: 'Todo, incluso administrar a la gerencia.' },
};
function perfilDe(rol, mis) {
  if (rol === 'gerencia') return 'Gerente comercial';
  if (rol === 'pais') return 'Gerente país';
  if (rol === 'admin') return 'Administrador';
  if (rol === 'lectura') return mis.length ? mis.map((e) => (CDNS.includes(e) ? `Gerente de sucursal · ${e}` : e)).join(' · ') + ' (solo ve)' : 'Solo lectura';
  if (rol !== 'editor') return ROLES[rol] || rol;
  const t = [];
  for (const e of mis) t.push(CANALES.includes(e) ? `Líder de canal · ${e}` : e in ZONAS ? `Jefe de ${e}` : CDNS.includes(e) ? `Editor · ${e}` : e);
  return t.join(' · ') || 'Editor sin equipo';
}
const sugerirUsuario = (n) => {
  const p = String(n).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean);
  return p.length < 2 ? p[0] || '' : `${p[0]}.${p[p.length >= 4 ? 2 : 1]}`;
};

async function pintarUsuarios() {
  const perfiles = ok(await sb.from('tc_perfiles').select('*').order('estado').order('nombre'));
  const pe = ok(await sb.from('tc_perfil_equipos').select('*'));
  const eqs = ['Zona 1', 'Zona 2', ...CDNS, CORP, ...CANALES];
  const tipos = Object.entries(TIPOS_PERFIL).filter(([, x]) => !x.soloAdmin || esAdmin());
  const U = S.usu ||= { tipo: 'canal', eq: '' };
  if (!TIPOS_PERFIL[U.tipo] || (TIPOS_PERFIL[U.tipo].soloAdmin && !esAdmin())) U.tipo = 'canal';
  const T = TIPOS_PERFIL[U.tipo], opcEq = T.eqs ? T.eqs() : [];
  if (opcEq.length && !opcEq.includes(U.eq)) U.eq = opcEq[0];
  const sug = T.u ? T.u(U.eq) : '';
  if (!U.usuTocado) U.usu = sug || sugerirUsuario(U.nom || '');
  if (!U.nomTocado) U.nom = sug;
  const activos = perfiles.filter((p) => p.estado === 'activo');
  const misDe = (id) => pe.filter((x) => x.perfil_id === id).map((x) => x.equipo);
  const intocable = (p) => p.rol === 'admin' && !esAdmin();   // la gerencia no administra administradores
  // cobertura: qué perfiles de la estructura ya tienen usuario activo
  const tiene = (rol, eq) => activos.some((p) => p.rol === rol && (!eq || misDe(p.id).includes(eq)));
  const cob = [['gerente_comercial', '', 'Gerente comercial', tiene('gerencia')], ...CANALES.map((e) => ['canal', e, e, tiene('editor', e)]),
    ...Object.keys(ZONAS).map((z) => ['zona', z, `CDN ${z}`, tiene('editor', z)]), ...CDNS.map((e) => ['sucursal', e, e, tiene('lectura', e)]), ['pais', '', 'Gerente país', tiene('pais')]];
  const grupoCob = (tit, f) => `<div class="cob-g"><span class="et">${tit}</span>${cob.filter(f).map(([k, e, t, si]) => `<button type="button" class="cob ${si ? 'si' : ''}" data-cob="${k}|${esc(e)}" title="${si ? 'Ya tiene usuario activo' : 'Falta: toque para crearlo'}">${si ? '✓' : '+'} ${esc(t)}</button>`).join('')}</div>`;
  const piden = perfiles.filter((p) => p.pide_clave && p.estado === 'activo' && !intocable(p));
  $('vUsuarios').innerHTML = `${piden.length ? `<div class="aviso-dia"><b>Pidieron restablecer su contraseña:</b> ${piden.map((p) => `${esc(p.nombre)} (${esc(p.usuario)}) <button type="button" class="btn mini" data-reset="${p.id}" data-nom="${esc(p.nombre)}">Restablecer a ${CLAVE_TEMPORAL}</button>`).join(' · ')}</div>` : ''}
  <div class="caja"><h3>Perfiles de la estructura comercial</h3>
    <p class="small muted">✓ ya tiene un usuario activo · + falta (toque para llenar el formulario).</p>
    ${grupoCob('Gerencia', ([k]) => k === 'gerente_comercial' || k === 'pais')}${grupoCob('Canales', ([k]) => k === 'canal')}
    ${grupoCob('CDN por zona', ([k]) => k === 'zona')}${grupoCob('Gerentes de sucursal', ([k]) => k === 'sucursal')}</div>
  <div class="caja" id="uNuevo"><h3>Crear usuario</h3>
    <form id="fUsu" class="form-usu" autocomplete="off">
      <label>Tipo de perfil<select id="nuTipo">${tipos.map(([k, x]) => `<option value="${k}" ${k === U.tipo ? 'selected' : ''}>${x.t}</option>`).join('')}</select></label>
      ${opcEq.length ? `<label>${U.tipo === 'canal' ? 'Canal' : U.tipo === 'zona' ? 'Zona' : 'Sucursal'}<select id="nuEq">${opcEq.map((e) => `<option ${e === U.eq ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select></label>` : ''}
      <label>Usuario<input id="nuUsu" required value="${esc(U.usu || '')}"></label>
      <label>Nombre que se muestra<input id="nuNom" required minlength="3" value="${esc(U.nom || '')}" placeholder="cargo o nombre de la persona"></label>
      <label>Contraseña temporal<input id="nuPas" type="text" required minlength="8" value="${CLAVE_TEMPORAL}"></label>
      <button class="btn" type="submit">Crear usuario</button>
    </form>
    <p class="small muted">${esc(T.d)} La persona entra escribiendo el usuario tal cual (por ejemplo "${esc(sug || 'Gerente comercial')}") y la contraseña ${CLAVE_TEMPORAL}; en el primer ingreso el sistema le pide elegir una propia.</p></div>
  <div class="caja"><h3>Usuarios</h3><p class="small muted">Apruebe a las personas pendientes, cambie el perfil o los equipos, desactívelas o restablezca su contraseña a ${CLAVE_TEMPORAL} (al entrar se le pide cambiarla).${esAdmin() ? '' : ' Los administradores solo los edita el administrador.'}</p>
    <div class="tabla-wrap"><table class="t resp"><thead><tr><th>Nombre</th><th>Usuario</th><th>Perfil</th><th>Rol</th><th>Estado</th><th>Equipos</th><th></th></tr></thead><tbody>
    ${perfiles.filter((p) => p.rol !== 'sistema').map((p) => { const mis = misDe(p.id), no = intocable(p) ? 'disabled' : ''; return `<tr data-id="${p.id}">
      <td data-et="Nombre">${esc(p.nombre)}${p.pide_clave ? ' <span class="etq warn">pidió contraseña</span>' : ''}${p.cambiar_clave ? ' <span class="etq">clave temporal</span>' : ''}</td>
      <td data-et="Usuario">${esc(p.usuario)}</td><td data-et="Perfil" class="small">${esc(perfilDe(p.rol, mis))}</td>
      <td data-et="Rol"><select class="uRol" ${no}>${Object.entries(ROLES).filter(([k]) => k !== 'sistema' && (k !== 'admin' || esAdmin() || p.rol === 'admin')).map(([k, t]) => `<option value="${k}" ${k === p.rol ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
      <td data-et="Estado"><select class="uEst" ${no}>${['pendiente', 'activo', 'inactivo'].map((k) => `<option ${k === p.estado ? 'selected' : ''}>${k}</option>`).join('')}</select></td>
      <td data-et="Equipos"><details><summary class="small">${mis.length ? esc(mis.join(', ')) : 'ninguno'}</summary>${eqs.map((e) => `<label class="small" style="display:block"><input type="checkbox" class="uEq" value="${esc(e)}" ${mis.includes(e) ? 'checked' : ''} ${no} style="width:auto"> ${esc(e)}</label>`).join('')}</details></td>
      <td class="nowrap">${no ? '<span class="muted small">solo el administrador</span>' : `<button class="btn mini uGuardar">Guardar</button> <button type="button" class="btn lin mini" data-reset="${p.id}" data-nom="${esc(p.nombre)}" title="Deja la contraseña en ${CLAVE_TEMPORAL} y le pide cambiarla al entrar">Restablecer contraseña</button>`}</td></tr>`; }).join('')}</tbody></table></div></div>`;
  const V = $('vUsuarios'), guardarForm = () => { U.nom = $('nuNom').value; U.usu = $('nuUsu').value; };
  $('nuTipo').onchange = (e) => { guardarForm(); U.tipo = e.target.value; U.eq = ''; U.usuTocado = U.nomTocado = false; pintarUsuarios(); };
  if ($('nuEq')) $('nuEq').onchange = (e) => { guardarForm(); U.eq = e.target.value; U.usuTocado = U.nomTocado = false; pintarUsuarios(); };
  $('nuNom').oninput = (e) => { U.nomTocado = true; if (!U.usuTocado && !T.u) $('nuUsu').value = sugerirUsuario(e.target.value); };
  $('nuUsu').oninput = () => { U.usuTocado = true; };
  V.querySelectorAll('[data-cob]').forEach((b) => (b.onclick = () => {
    if (b.classList.contains('si')) return;
    const [k, e] = b.dataset.cob.split('|'); U.tipo = k; U.eq = e; U.usuTocado = U.nomTocado = false;
    pintarUsuarios().then(() => $('uNuevo').scrollIntoView({ behavior: 'smooth' }));
  }));
  $('fUsu').onsubmit = async (e) => {
    e.preventDefault();
    const x = TIPOS_PERFIL[U.tipo], escrito = $('nuUsu').value.trim(), usuario = claveUsuario(escrito);
    if (!usuario) return toast('Escriba el usuario');
    try {
      ok(await sb.rpc('tc_crear_usuario', { p_usuario: usuario, p_nombre: $('nuNom').value.trim(), p_rol: x.rol, p_password: $('nuPas').value,
        p_equipos: x.eqs ? [$('nuEq').value] : [] }));
      toast(`Usuario creado. Entra con "${escrito}" y la contraseña ${$('nuPas').value}`, 6000);
      S.usu = { tipo: U.tipo, eq: '' }; pintarUsuarios();
    } catch (err) { toast('Error: ' + errMsg(err), 6000); }
  };
  V.querySelectorAll('[data-reset]').forEach((b) => (b.onclick = async () => {
    if (!confirm(`¿Restablecer la contraseña de ${b.dataset.nom} a ${CLAVE_TEMPORAL}? Al entrar se le pedirá cambiarla.`)) return;
    try { ok(await sb.rpc('tc_restablecer_clave', { p_id: b.dataset.reset, p_password: CLAVE_TEMPORAL })); toast(`Contraseña restablecida a ${CLAVE_TEMPORAL}`, 5000); pintarUsuarios(); }
    catch (err) { toast('Error: ' + errMsg(err), 6000); }
  }));
  V.querySelectorAll('.uGuardar').forEach((b) => (b.onclick = async () => {
    const tr = b.closest('tr');
    try {
      ok(await sb.rpc('tc_editar_usuario', { p_id: tr.dataset.id, p_rol: tr.querySelector('.uRol').value, p_estado: tr.querySelector('.uEst').value,
        p_equipos: [...tr.querySelectorAll('.uEq:checked')].map((c) => c.value) }));
      toast('Usuario actualizado'); pintarUsuarios();
    } catch (err) { toast('Error: ' + errMsg(err), 6000); }
  }));
}

iniciar();
