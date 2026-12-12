# Tablero Comercial 4DX · Nicaragua

Marcador, compromisos y acciones de la Gerencia Comercial (metodología 4DX). Especificación: `TABLERO_4DX_ESPECIFICACION.md`.

- **Página** (`public/`): GitHub Pages. Inicio de sesión con usuario y contraseña (mismo usuario que App No Formalizado).
- **Datos** (Supabase, proyecto Seguimiento Comercial, tablas `tc_*`): `supabase/schema.sql`.
- **Proceso de carga** (`worker/`): corre las consultas SQL en una PC de la red interna, calcula totales por día,
  equipo y asesor (sin datos de clientes) y los sube con `tc_cargar`.
  - `python worker/actualizar.py [AAAA-MM-DD]` — carga real.
  - `python worker/probar_calculos.py [AAAA-MM-DD] [--cache]` — Excel de control en `pruebas/` (no sube nada).
  - Credenciales: SQL en el llavero de Windows `modulo_garantias_sql`; Supabase en `tablero_comercial_supabase` (usuario `tablero.sistema`).

Reglas de datos: calendario = pesos de la meta diaria; reestructuraciones en C$0 no cuentan como crédito; créditos sin canal
se ubican por tipo de promotor (canal) o sucursal de origen; Corporativo lo asigna el administrador cada mes.
