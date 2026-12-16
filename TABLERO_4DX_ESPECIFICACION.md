# Tablero 4DX — Gerencia Comercial Nicaragua

Especificación funcional para que Desarrollo construya el tablero.

**Dueña del producto:** Mayte Riguero, Gerente Comercial Nicaragua
**Uso principal:** reunión 4DX semanal del equipo comercial (todos los lunes, 4:30 pm) y seguimiento diario.

---

## 1. Objetivo

Que cada líder comercial vea en un solo lugar:

1. **El marcador:** cómo vamos contra la meta del mes.
2. **Sus compromisos:** lo que se comprometió a lograr esta semana y cómo le fue con lo de la semana pasada.
3. **Las acciones:** lo que está haciendo para mover el resultado.

Se trabaja con la metodología 4DX (Las 4 Disciplinas de la Ejecución):

- **MCI (meta crucialmente importante):** colocación del mes, en monto (C$) y en volumen (# de créditos).
- **Medidas predictivas:** compromisos semanales y diarios, y acciones.
- **Marcador visible.**
- **Cadencia de rendición de cuentas:** la reunión semanal.

---

## 2. Estructura comercial

| Nivel | Elementos |
|---|---|
| País | Total Nicaragua = CDN + 4 canales |
| Canales | CDN (Centros de Negocio), Automotores, Call Center (Telemercadeo), Convenio, PYMES |
| Zonas (dentro de CDN) | **Zona 1** (jefa: Rosa Treminio) y **Zona 2** (jefa: Angélica Pavón) |
| CDN Zona 1 | Chinandega, Zumen, Masaya, León, Jinotepe, Rivas |
| CDN Zona 2 | Ciudad Jardín, Huembes, Matagalpa, Estelí, Juigalpa |
| Personas | Asesores y promotores asignados a un CDN o canal |

Cada CDN, zona y canal es un **equipo** con su propia ficha.

---

## 3. Usuarios y permisos

| Rol | Puede |
|---|---|
| **Administrador** | Todo: cargar el reporte, aprobar usuarios, asignar roles y equipos, cerrar semanas, configurar feriados. |
| **Gerencia** (gerente comercial) | Ver todo, validar compromisos, editar cualquier ficha, y entrar a Usuarios, Auditoría y Configuración. No puede crear, editar ni restablecer administradores. |
| **Editor (líder)** | Ver todo y editar (sobre todo compromisos y hallazgos) solo de los equipos que tiene asignados: jefes de zona CDN y líderes de canal. |
| **Gerente país** | Solo ver Marcador, Cumplimiento y Seguimiento. No edita. |
| **Lectura** | Solo ver. Los gerentes de sucursal son de lectura, con su CDN asignado para verlo por omisión. |

Reglas:

- Una persona nueva se registra y queda **pendiente** hasta que el administrador la aprueba.
- El administrador también crea usuarios desde la pestaña Usuarios, por tipo de perfil: gerente comercial (Gerencia), líder de canal (Automotores, Call Center, Convenio, PYMES), jefe de zona CDN (Zona 1 y Zona 2), gerente de sucursal (un CDN cada uno, solo ve), gerente país (solo ve) y solo lectura. La pestaña muestra qué perfiles de la estructura ya tienen usuario activo y cuáles faltan. El usuario es el nombre del perfil (por ejemplo "Gerente comercial", "Lider Automotores", "Jefe Zona 1", "Gerente Masaya", "Gerente pais"); se escribe con espacios y mayúsculas y se guarda como gerente.comercial. Contraseña temporal: 123456789; en el primer ingreso el sistema pide cambiarla (no se acepta la temporal) y se puede mostrar lo escrito.
- **¿Olvidó su contraseña?** La persona escribe su usuario y toca el enlace: queda el aviso en Usuarios y el administrador o la gerente comercial la restablecen a 123456789 con un clic; al entrar se le pide una nueva. No se restablece sola, porque entonces cualquiera que conozca un usuario podría quedarse con esa cuenta.
- Todos los perfiles pueden copiar los resúmenes para WhatsApp de las pestañas que ven.
- La jefa de zona puede editar su zona y los compromisos diarios de sus CDN.
- Una semana **cerrada** solo la puede modificar el administrador.
- Si alguien cambia una ficha ya validada, la validación se quita automáticamente.
- Siempre debe existir al menos un administrador activo.
- **Auditoría:** todo cambio queda registrado con quién, cuándo, qué tenía antes y qué quedó. Nadie puede borrar ni editar la auditoría.

---

## 4. Fuente de datos: Reporte Canal General

El dato de resultados sale del archivo diario **"Reporte Canal General"** (Excel, unos 12–20 MB). Hoy llega por correo y se sube a mano. Lo ideal es que Desarrollo lo conecte directo a la base de colocación.

| Hoja | Para qué se usa |
|---|---|
| **RESUMEN** | Fecha de corte, metas del mes y totales por canal. |
| **ZONAS** | Meta y real por zona y por CDN. |
| **CIT** | **Colocación (fuente oficial):** cada crédito formalizado con fecha, monto, canal, CDN y promotor. |
| **Bitacora_General** | Solicitudes y embudo (en análisis, aprobado, rechazado), medio de captación y mes anterior. |
| **PPTO** | Meta individual por asesor: monto y # de créditos. |

**Campos clave de CIT:**

- `f_ultima_formalizacion` → fecha.
- `Monto_Desembolsado` → monto.
- `canal` → canal.
- `campana` → CDN.
- `Promotor` → asesor.
- `Medio_Captacion` → medio de captación.
- Si un crédito no trae canal ni CDN, se ubica por su `centro_costo`.

**Fecha de corte:** la fecha del RESUMEN. Los datos llegan hasta un día antes.

**Importante:** el tablero **no guarda datos de clientes**, solo totales por día, equipo y asesor.

---

## 5. Reglas de negocio

### 5.1 Calendario

- La semana va de **lunes a domingo**, siempre dentro del mes. La primera y la última semana pueden quedar incompletas.
- Las semanas se nombran S1, S2… dentro de cada mes (por ejemplo, octubre 2026 – S4).
- **Días hábiles:** de lunes a viernes vale 1, el sábado vale 0.5, y el domingo y los feriados valen 0.
- Los feriados los configura el administrador.

### 5.2 Metas y avance esperado

| Cálculo | Fórmula |
|---|---|
| Meta semanal | meta del mes ÷ días hábiles del mes × días hábiles de la semana |
| % esperado a la fecha | días hábiles transcurridos ÷ días hábiles del mes |
| Debería llevar a la fecha | meta del mes × % esperado (en C$ y en #) |
| % cumplimiento del mes | real ÷ meta del mes |
| % cumplimiento a la fecha | real ÷ lo que debería llevar a la fecha |
| % formalización | formalizados ÷ aprobados |

Los aprobados incluyen los aprobados sin formalizar, los formalizados y los TUD.

### 5.3 Semáforo

El semáforo es solo color con el %, sin palabras tipo "ganando" o "perdiendo".

| Color | Cuándo |
|---|---|
| 🟢 Verde | El cumplimiento está igual o por encima de lo esperado a la fecha. |
| 🟡 Amarillo | Está hasta 6 puntos por debajo de lo esperado. |
| 🔴 Rojo | Está más de 6 puntos por debajo. |

### 5.4 Cambio de semana

Si el reporte cierra una semana (sus datos llegan hasta el sábado o el domingo), el tablero debe **abrir automáticamente la semana siguiente** para que el lunes el equipo cargue sus compromisos nuevos. A la vez, debe seguir mostrando cómo cerró la semana anterior.

---

## 6. Compromisos

### 6.1 Compromiso semanal (por equipo)

Cada líder escribe en su ficha, cada semana:

- el compromiso en **monto (C$)** y en **# de créditos**;
- hasta **3 hallazgos**: qué vio y qué está frenando el resultado.

Cómo se consolida:

| Equipo | De dónde sale el compromiso |
|---|---|
| CDN | Lo escribe el gerente del CDN. |
| Zona 1 y Zona 2 | **Lo escribe la jefa de zona en su ficha.** Abajo, como control, se muestra cuánto suman los compromisos de sus CDN. |
| CDN global | Zona 1 + Zona 2. |
| Total Nicaragua | Zonas + Automotores + Call Center + Convenio + PYMES. |

Gerencia puede **validar** cada compromiso.

**Cumplimiento de la semana anterior:** para cada equipo, el compromiso que hizo, lo que logró, el % de cumplimiento del compromiso y el % de cumplimiento de la meta semanal.

### 6.2 Compromiso del día

- Cada líder registra lo que se compromete a formalizar **cada día**, en C$, # de créditos y un comentario.
- Las zonas, el CDN global y el total se calculan como suma de sus equipos.
- Un día que ya pasó solo lo puede corregir Gerencia o el administrador (hora de Managua).
- Debe mostrarse el **avance del día y de la semana**: compromiso contra real, quién cumplió y quién no.
- Para el % agregado, solo se cuentan los equipos que sí se comprometieron. Si faltan equipos por comprometerse, se muestra "incompleto · n de m".

### 6.3 Acciones

Cada equipo registra sus acciones con estos campos:

- texto de la acción;
- responsable;
- **fecha de inicio** y **fecha de fin**;
- estado: pendiente, en curso, hecha o no se hizo;
- **meta** y **real** de la acción;
- comentario.

Además:

- Se deben marcar las acciones vencidas o por vencer.
- En el marcador principal solo aparecen las **3 acciones principales** de cada tarjeta.

### 6.4 Salidas de personal

Cuando alguien sale durante el mes:

- Se marca la salida con fecha y motivo.
- La persona deja de aparecer en el equipo activo.
- **No se pierde su historial:** lo que colocó sigue sumando al equipo y al mes.

---

## 7. Pantallas

### 7.1 Marcador ejecutivo (pantalla principal, "4DX by the book")

Debe ser **compacta y entendible en 10 segundos**, también desde el celular.

**Bloque MCI (Nicaragua):**

- Colocación real contra meta del mes, en C$ y en #.
- Debería llevar a la fecha, en % y en monto pequeño debajo.
- Semáforo con %, tanto del mes como a la fecha.

**Suma de compromisos de la semana:** el total de todos los equipos.

**6 tarjetas:** Zona 1, Zona 2, Automotores, Call Center, PYMES y Convenio. Cada una muestra:

- el real contra la meta del mes (C$ y #) y su semáforo;
- lo que debería llevar a la fecha (% y monto);
- el **compromiso de la semana**, destacado;
- el cumplimiento de la semana anterior en una línea compacta, con el detalle en un desplegable;
- las **3 acciones principales**, con su meta y su real;
- una línea de ritmo: cuánto necesita por día hábil, el ritmo al que viene colocando y cuánto tiene que acelerar (con color).

**¿Cuánto falta por día hábil?** Debajo de las tarjetas, mientras el mes no cierre: por canal, CDN, zona y total,

- lo que falta para la meta del mes (C$ y créditos);
- **necesita por día hábil** = lo que falta ÷ días hábiles que quedan;
- **ritmo del mes** = lo colocado ÷ días hábiles transcurridos, y el ritmo de los últimos 5 días hábiles con datos;
- **hay que acelerar** = necesita por día ÷ ritmo del mes − 1. Verde: el ritmo alcanza; amarillo: hasta 15% más rápido; rojo: más de 15%.

Lo que **no** va en el marcador:

- % de formalización (eso es de detalle);
- hallazgos;
- acciones o hallazgos de los CDN individuales (esos viven dentro de la ficha de su zona).

El detalle completo va en un desplegable al final.

### 7.2 Ficha por equipo (CDN, zona o canal)

- Real contra meta, semáforo y lo que debería llevar.
- Compromiso semanal, hallazgos y validación.
- Compromiso diario y su avance.
- **Embudo:** solicitudes, en análisis, aprobados, rechazados, formalizados y % de formalización.
- **Medios de captación:** solicitudes, formalizados, monto y % de conversión por medio, con un filtro por medio.
- Acciones.
- Personas del equipo con sus números (ver 7.3).
- **Ficha de zona:** se expande para ver el detalle de cada uno de sus CDN, el compromiso diario consolidado y los hallazgos de sus CDN.

### 7.3 Números del equipo (por asesor)

Para cada asesor:

- colocación en C$ y # de créditos;
- meta del mes (de PPTO);
- **% cumplimiento de la meta del mes** y **% cumplimiento de la meta a la fecha**, en C$ y en #;
- lo que debería llevar a la fecha;
- frecuencia de colocación (en cuántos días colocó);
- ranking.

### 7.4 Tendencias

- Mejores días y mejores semanas del mes, con su monto.
- Evolución semana a semana: real contra meta y contra compromiso.
- Comparación con el mes anterior al mismo corte de días hábiles.
- Histórico de meses cerrados.

### 7.5 Otras pantallas

- **Guía de la reunión:** el orden de la reunión 4DX y lo que falta (qué equipos no han cargado su compromiso).
- **Pendientes:** chips por equipo que muestran quién falta de cargar.
- **Foto:** botón para descargar una imagen del marcador y compartirla por WhatsApp.
- **Cargar reporte** (solo el administrador), **Usuarios**, **Configuración** (feriados, respaldo) y **Auditoría**.

### 7.6 Cumplimiento de compromiso

El compromiso de la semana es la suma del compromiso del día. "Real de lo comprometido" cuenta solo a los equipos y días que se comprometieron y ya tienen dato.

- **¿Cumplió su compromiso?** Tabla por equipo de la semana elegida: meta, compromiso, real de lo comprometido, % del compromiso, ✔ Cumplió / ✘ No cumplió, real de la semana, % de la meta y lo mismo en créditos. Una semana en curso sale como "en curso".
- **Historial del mes:** cada equipo semana por semana (real / comprometido), semanas cumplidas y % del compromiso del mes.
- **¿Cumplimos lo que comprometemos?** El cumplimiento día por día de la semana (la misma tabla que en Compromiso del día).
- **Acciones de la semana:** las que vencían esa semana: hechas, no se hicieron, vencidas sin cerrar y abiertas a tiempo.
- En el **Marcador** sale la tabla de la semana anterior (zonas y canales) con el resumen "N de M equipos cumplieron · % de la meta del país".

### 7.7 Seguimiento del día

Cómo cerró un día (por omisión, el último con datos): colocado contra la meta del día y contra el compromiso por equipo, asesores que colocaron (contra el HC), de dónde salía el compromiso, quién colocó y quién no (asesores con meta, sin salida) y acciones vencidas sin cerrar. Resumen copiable para WhatsApp.

**En vivo (intradía).** El Excel y la página de referencia tenían una sola carga al día. Esta pestaña lee además la bitácora de Genesis y el motor cada 30 minutos (7:00 a 19:00, lunes a sábado; `worker/seguimiento.py`, tarea "Tablero Comercial - Seguimiento del dia", tabla `tc_seguimiento`). Por omisión abre el día de hoy.

- Grupos del día: formalizado hoy (fecha de formalización hoy), aprobado sin formalizar, aprobado por motor (le falta análisis), pre análisis, en análisis, TUD y rechazado.
- Proyección de cierre = formalizado + aprobado sin formalizar × % que se formaliza el mismo día (monto, últimos 20 días hábiles). Máximo = formalizado + todo lo aprobado, incluido lo aprobado por motor. Se compara con la meta del día y con el compromiso.
- Causa de rechazo, de las reglas del motor que rechazaron (sin las informativas):
  - Una sola regla rescatable: edad menor a la mínima, ingreso bruto, estabilidad laboral (con mes estimado), monto disponible, días de mora actual y pagos desde el último desembolso o de renovación no hit.
  - Una sola regla de referencia del sector financiero o comercial (RSF/RSC): se manda a revisar al cuadro de manchas (todavía sin fecha).
  - Varias reglas: "rechazado por múltiples variables", con la lista de reglas.
  - Resto: no rescatable. Los rechazos del analista o del asesor se ven aparte.
- **Aprobados sin formalizar (vigentes):** todas las solicitudes aprobadas en los últimos 45 días que siguen en un estado "APROBADO…" y sin fecha de formalización, de hoy y de días anteriores (`worker/sql/seg_pendientes.sql`; se guardan en `meta.pend` del corte). Por antigüedad desde la aprobación, en días de calendario: 0 a 2, 3 a 7, 8 a 15 y 16 o más (cerca de los 30 días Genesis las pasa a VENCIDO). Se ven por equipo, por asesor y solicitud por solicitud, y se pueden copiar para WhatsApp. Se descartan los que ya están en la última foto del CIT: el CIT cuenta los "APROBADO INFORMA" como colocados (la obligación ya está creada en Genesis), aunque el ejecutivo puede tardar 3 días o más en pasarlos a formalizado.
- **Ya colocados sin pasar a formalizado:** los que sí están en la última foto del CIT y siguen sin fecha de formalización en Genesis, en cualquier estado ("APROBADO INFORMA", "AUDITADO", "EXPEDIENTE CORREGIDO ASESOR"…). Sale de la misma consulta (`en_cit = 1`) y se guarda en `meta.porform` con el crédito (Comprobante_Consecutivo), la fecha y el monto del CIT; `meta.foto_cit` es la fecha de esa foto. Días = días hábiles (lunes a sábado) desde la fecha del crédito en el CIT: 0 a 1, 2 a 3 y más de 3 (lo normal es pasarlo en 3 días o menos). Ya suman a la colocación; la lista es para que el ejecutivo complete el paso en Genesis. Por asesor y crédito por crédito, con copia para WhatsApp.
- **Montos de los aprobados:** se usa el monto solicitado, no el aprobado. En Genesis el "monto aprobado" suele ser el disponible del motor (o un error de captura) y el desembolso es lo solicitado. Lo mismo en la proyección de cierre y en su % histórico.
- No guarda datos del cliente: solo número de solicitud, asesor, equipo, estado, tipo, monto y regla. La cifra oficial sigue siendo la del CIT en la carga diaria.

### 7.8 Resumen por canal de constancia

En Números del equipo: por canal y zona, cuántas personas colocan casi todos los días, cada 2, cada 3 o más y sin colocar (semana o mes), con el % de gente que coloca casi todos los días.

---

### 7.9 Tiempos del proceso

En Hallazgos, para el equipo elegido: créditos formalizados en el mes según la bitácora de Genesis (tabla `tc_tiempos`, migración `supabase/2026-12-16_tiempos_proceso.sql`).

- **De la solicitud a la aprobación**, en días hábiles (lunes a sábado, sin domingos ni feriados): mismo día, 1 día, 2 a 3 días, 4 o más, y el tiempo típico (mediana). Genesis guarda la fecha de la solicitud sin hora, por eso esta etapa no se mide en horas.
- **De la aprobación a la formalización**: menos de 2 horas, el mismo día, el día hábil siguiente y 2 días hábiles o más.
- Por equipo (en el total, el CDN y las zonas), por persona y por producto. El % aprobado en 0 a 1 día y el % formalizado el mismo día salen en verde o rojo contra el total del equipo elegido.

### 7.10 Rechazos del mes

En Hallazgos, para el equipo elegido: solicitudes creadas en el mes y rechazadas (tabla `tc_rechazos`, migración `supabase/2026-12-16_rechazos_mes.sql`). La carga diaria lee las reglas del motor de los rechazados del mes y los clasifica igual que el Seguimiento del día (7.7).

- Cuántas se rechazan y qué % de las solicitudes son, por categoría: rescatable, cuadro de manchas, múltiples variables, no rescatable, sin detalle del motor y rechazado en análisis (analista o asesor).
- **Reglas del motor que más rechazan:** cada solicitud cuenta una vez en cada regla que la rechazó (la mayoría se rechaza por varias reglas a la vez).
- **Cuando rechaza una sola regla:** la causa, con el color de su categoría.
- Por equipo (en el total, el CDN y las zonas) y por persona, con la regla más frecuente de cada uno. El % de rechazo sale en verde o rojo contra el total del equipo elegido.
- No se muestra el monto: en los rechazados por el motor Genesis casi nunca registra el monto solicitado.

### 7.11 Uso del monto disponible

En Hallazgos, para el equipo elegido (tabla `tc_disponible`, migración `supabase/2026-12-16_uso_disponible.sql`). Solo **Asalariado y Personal gobierno**: en esos productos el monto disponible del motor (regla 406, "MONTO DISPONIBLE") es lo máximo que el asesor le puede ofrecer al cliente. En pensionados, PYMES y moto el disponible no es el que se ocupa (confirmado por la Gerencia Comercial el 16-dic-2026).

- Créditos del mes (CIT) por tramo de desembolso ÷ disponible: usaron todo (99% a 101%), 75% a 99%, 50% a 75%, menos de la mitad, más que el disponible y sin dato del motor.
- **Disponible sin usar:** lo que faltó para llegar al disponible en los créditos que quedaron abajo.
- Por equipo (en el total, el CDN y las zonas) y por persona, ordenado por disponible sin usar. El % que usó todo sale en verde o rojo contra el total del equipo elegido. "Más que el disponible" y "sin dato del motor" no entran en el %.

## 8. Requisitos no funcionales

- **Funcionar bien en el celular:** la mayoría de líderes lo ve ahí. Las tablas se convierten en tarjetas y los encabezados quedan fijos al hacer scroll.
- **Tiempo real:** si un líder guarda su compromiso, los demás lo ven sin recargar.
- **Identidad visual Instacredit:** colores, logo y la mascota Prestamito. Modo claro y oscuro.
- **Seguridad:**
  - inicio de sesión con la cuenta corporativa (ideal);
  - permisos por rol y por equipo;
  - auditoría inmutable;
  - respaldos automáticos.
- **Rendimiento:** procesar el reporte de unos 20 MB en segundos.

---

## 9. Mejoras deseadas a futuro

1. **Carga automática** del reporte, sin subirlo a mano, o conexión directa a la base de colocación.
2. Inicio de sesión con la cuenta corporativa (Microsoft).
3. Notificación a los líderes que no han cargado su compromiso antes de la reunión.
4. Mejor registro del medio de captación: hoy cerca del 80% de las solicitudes no lo traen.
