-- ============================================================
-- TABLERO COMERCIAL 4DX - NICARAGUA  (prefijo tc_)
-- Proyecto Supabase osigpjjokeecfihcyzxk (Seguimiento Comercial), compartido con App No Formalizado (nf_).
-- Ejecutar una vez en el SQL Editor. Se puede volver a ejecutar sin perder datos.
--
-- Usuarios: usuario + contraseña; correo interno usuario@telemercadeo.example (el mismo de
-- App No Formalizado: quien ya tiene usuario allá entra con la misma clave).
-- Roles: admin, gerencia, editor (solo sus equipos), pais (gerente país: Marcador, Cumplimiento y Seguimiento),
-- lectura, sistema (proceso de carga).
-- Una persona nueva se registra y queda "pendiente" hasta que el administrador la aprueba.
-- El tablero NO guarda datos de clientes: solo totales por día, equipo y asesor.
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- ============================================================ PERFILES Y PERMISOS
create table if not exists public.tc_perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  usuario text not null unique,
  nombre text not null,
  rol text not null default 'lectura' check (rol in ('admin','gerencia','editor','pais','lectura','sistema')),
  estado text not null default 'pendiente' check (estado in ('pendiente','activo','inactivo')),
  cambiar_clave boolean not null default false,
  creado_en timestamptz not null default now()
);
alter table public.tc_perfiles add column if not exists pide_clave timestamptz;   -- pidió restablecer contraseña

-- Equipos que puede editar un editor (CDN, zona o canal)
create table if not exists public.tc_perfil_equipos (
  perfil_id uuid references public.tc_perfiles(id) on delete cascade,
  equipo text not null,
  primary key (perfil_id, equipo)
);

create or replace function public.tc_rol() returns text
language sql stable security definer set search_path = public as $$
  select rol from public.tc_perfiles where id = auth.uid() and estado = 'activo'
$$;
create or replace function public.tc_es_sql() returns boolean
language sql stable as $$ select current_user not in ('anon','authenticated') $$;
create or replace function public.tc_es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.tc_rol() = 'admin', false)
$$;
create or replace function public.tc_es_gerencia() returns boolean   -- gerencia o admin
language sql stable security definer set search_path = public as $$
  select coalesce(public.tc_rol() in ('admin','gerencia'), false)
$$;
create or replace function public.tc_activo() returns boolean
language sql stable security definer set search_path = public as $$
  select public.tc_rol() is not null
$$;
create or replace function public.tc_hoy() returns date   -- fecha de Managua
language sql stable as $$ select (now() at time zone 'America/Managua')::date $$;

-- ============================================================ ESTRUCTURA COMERCIAL
create table if not exists public.tc_equipos (
  equipo text primary key,
  tipo text not null check (tipo in ('total','cdn_global','zona','cdn','canal','sin_dueno','sin_asignar')),
  zona text,                    -- solo para CDN
  orden int not null,
  activo boolean not null default true
);
insert into public.tc_equipos (equipo, tipo, zona, orden) values
  ('Total Nicaragua','total',null,1), ('CDN','cdn_global',null,2),
  ('Zona 1','zona',null,10), ('Chinandega','cdn','Zona 1',11), ('Zumen','cdn','Zona 1',12),
  ('Masaya','cdn','Zona 1',13), ('León','cdn','Zona 1',14), ('Jinotepe','cdn','Zona 1',15), ('Rivas','cdn','Zona 1',16),
  ('Zona 2','zona',null,20), ('Ciudad Jardín','cdn','Zona 2',21), ('Huembes','cdn','Zona 2',22),
  ('Matagalpa','cdn','Zona 2',23), ('Estelí','cdn','Zona 2',24), ('Juigalpa','cdn','Zona 2',25),
  ('Corporativo','sin_dueno',null,30),
  ('Automotores','canal',null,40), ('Call Center','canal',null,41), ('Convenio','canal',null,42), ('PYMES','canal',null,43),
  ('Sin asignar','sin_asignar',null,99)
on conflict (equipo) do nothing;

-- Campañas sin dueño (Corporativo): el administrador las asigna por mes a 'Zona 1', 'Zona 2' o a un CDN
create table if not exists public.tc_asignaciones (
  mes date not null,            -- primer día del mes
  equipo text not null references public.tc_equipos(equipo),
  destino text not null references public.tc_equipos(equipo),
  primary key (mes, equipo)
);

-- Corrección manual de un crédito mal registrado en el CIT (llave = tipo_doc_numero_doc)
create table if not exists public.tc_correcciones (
  llave text primary key,
  nit_promotor text not null,
  motivo text,
  creado_en timestamptz not null default now()
);

-- Feriados y medios días (corrigen el calendario que sale de la meta diaria)
create table if not exists public.tc_feriados (
  fecha date primary key,
  valor numeric not null check (valor in (0, 0.5, 1)),
  descripcion text
);

create table if not exists public.tc_config (
  clave text primary key,
  valor jsonb not null
);

-- Zona de un equipo en un mes (CDN por estructura; Corporativo según la asignación del mes)
create or replace function public.tc_zona_de(p_equipo text, p_fecha date) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select e.zona from public.tc_equipos e where e.equipo = p_equipo and e.zona is not null),
    (select case when a.destino in ('Zona 1','Zona 2') then a.destino
                 else (select zona from public.tc_equipos where equipo = a.destino) end
       from public.tc_asignaciones a
      where a.equipo = p_equipo and a.mes = date_trunc('month', p_fecha)::date))
$$;

-- ¿Puede editar la ficha (compromiso semanal, hallazgos, acciones, salidas) de este equipo?
create or replace function public.tc_puede_editar(p_equipo text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.tc_es_gerencia() or (public.tc_rol() = 'editor' and exists (
    select 1 from public.tc_perfil_equipos where perfil_id = auth.uid() and equipo = p_equipo))
$$;
-- Compromiso diario: además, la jefa de zona puede editar el de sus CDN
create or replace function public.tc_puede_editar_dia(p_equipo text, p_fecha date) returns boolean
language sql stable security definer set search_path = public as $$
  select public.tc_puede_editar(p_equipo)
      or (public.tc_rol() = 'editor' and exists (
            select 1 from public.tc_perfil_equipos
             where perfil_id = auth.uid() and equipo = public.tc_zona_de(p_equipo, p_fecha)))
$$;

-- ============================================================ DATOS DEL PROCESO DE CARGA (solo totales)
create table if not exists public.tc_cargas (
  id bigint generated always as identity primary key,
  mes date not null,
  fecha_carga date not null,
  datos_hasta date not null,
  meta_pais numeric,
  avisos jsonb not null default '[]',
  cargado_en timestamptz not null default now()
);

create table if not exists public.tc_calendario (
  fecha date primary key,
  mes date not null,
  peso numeric not null,        -- 1, 0.5 o 0 (sale de la meta diaria)
  semana int not null           -- S1, S2... de lunes a domingo dentro del mes
);

-- Meta y colocación por día y equipo base (CDN, Corporativo, canal o Sin asignar).
-- Zonas, CDN y Total se suman en la página (así las asignaciones aplican al instante).
create table if not exists public.tc_diario (
  fecha date not null,
  equipo text not null,
  meta numeric not null default 0,
  real numeric not null default 0,
  creditos int not null default 0,
  primary key (fecha, equipo)
);

-- Colocación por día y asesor (nombre del asesor, no del cliente)
create table if not exists public.tc_asesores_dia (
  fecha date not null,
  equipo text not null,
  nit text not null,
  promotor text not null,
  real numeric not null default 0,
  creditos int not null default 0,
  primary key (fecha, equipo, nit)
);

create table if not exists public.tc_embudo (
  mes date not null,
  equipo text not null,
  solicitudes int not null default 0,
  en_analisis int not null default 0,
  aprobados_sin_formalizar int not null default 0,
  tud int not null default 0,
  rechazados int not null default 0,
  formalizados int not null default 0,
  primary key (mes, equipo)
);
-- Pre-análisis va aparte de "en análisis": es un estado aprobado (aprobados = formalizado + sin formalizar + pre-análisis + TUD)
alter table public.tc_embudo add column if not exists pre_analisis int default 0;

create table if not exists public.tc_medios (
  mes date not null,
  equipo text not null,
  medio text not null,
  solicitudes int not null default 0,
  formalizados int not null default 0,
  monto numeric not null default 0,
  primary key (mes, equipo, medio)
);

-- Tipo de crédito por equipo y persona (bitácora: solicitudes y estados; colocación: formalizados y C$)
create table if not exists public.tc_tipos (
  mes date not null,
  equipo text not null,
  nit text not null,
  promotor text not null,
  tipo text not null,
  solicitudes int not null default 0,
  en_analisis int not null default 0,
  pre_analisis int not null default 0,
  tud int not null default 0,
  rechazados int not null default 0,
  aprobados_sin_formalizar int not null default 0,
  formalizados int not null default 0,
  monto numeric not null default 0,
  primary key (mes, equipo, nit, tipo)
);

-- Tiempos del proceso: créditos formalizados en el mes por equipo, persona, tipo y tiempo (bitácora)
--   d_aprob: días hábiles de la solicitud a la aprobación (10 = 10 o más; la solicitud no trae hora)
--   e_form: aprobación -> formalización: 0 <2 h · 1 mismo día · 2 día hábil siguiente · 3 dos o más días hábiles
create table if not exists public.tc_tiempos (
  mes date not null,
  equipo text not null,
  nit text not null,
  promotor text not null,
  tipo text not null,
  d_aprob int not null,
  e_form int not null,
  n int not null default 0,
  primary key (mes, equipo, nit, tipo, d_aprob, e_form)
);

-- Rechazos del mes por equipo y asesor (bitácora + reglas del motor). clase: 'cat' categoría · 'causa_<categoría>' causa de una sola regla ·
-- 'regla' cada regla del motor que rechazó (una vez por solicitud). n solicitudes y su monto solicitado (casi siempre 0 en los del motor).
create table if not exists public.tc_rechazos (
  mes date not null,
  equipo text not null,
  nit text not null,
  promotor text not null,
  clase text not null,
  valor text not null,
  n int not null default 0,
  monto numeric not null default 0,
  primary key (mes, equipo, nit, clase, valor)
);

-- Uso del monto disponible del motor (regla 406) en Asalariado y Personal gobierno, por equipo, persona, tipo y tramo de uso:
-- completo · t75 · t50 · t0 (menos de 50%) · mas (más que el disponible) · sd (sin dato). no_usado: disponible − desembolso de los que quedaron abajo.
create table if not exists public.tc_disponible (
  mes date not null,
  equipo text not null,
  nit text not null,
  promotor text not null,
  tipo text not null,
  tramo text not null,
  n int not null default 0,
  disponible numeric not null default 0,
  desembolso numeric not null default 0,
  no_usado numeric not null default 0,
  primary key (mes, equipo, nit, tipo, tramo)
);

-- Meta individual por asesor (Excel PPTO, lo sube el administrador)
create table if not exists public.tc_metas_asesor (
  mes date not null,
  nit text not null,
  nombre text not null,
  equipo text not null,
  puesto text,
  meta_monto numeric not null default 0,
  meta_creditos numeric not null default 0,
  primary key (mes, nit)
);

-- Carga atómica del proceso: reemplaza el mes completo
create or replace function public.tc_cargar(p_mes date, p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_fin date := (p_mes + interval '1 month')::date;
begin
  if not (public.tc_rol() in ('sistema','admin') or public.tc_es_sql()) then
    raise exception 'Solo el proceso de carga puede subir datos';
  end if;
  delete from public.tc_calendario   where mes = p_mes;
  delete from public.tc_diario       where fecha >= p_mes and fecha < v_fin;
  delete from public.tc_asesores_dia where fecha >= p_mes and fecha < v_fin;
  delete from public.tc_embudo       where mes = p_mes;
  delete from public.tc_medios       where mes = p_mes;
  delete from public.tc_tipos        where mes = p_mes;
  delete from public.tc_tiempos      where mes = p_mes;
  delete from public.tc_rechazos     where mes = p_mes;
  delete from public.tc_disponible   where mes = p_mes;
  insert into public.tc_calendario   select * from jsonb_populate_recordset(null::public.tc_calendario,   p->'calendario');
  insert into public.tc_diario       select * from jsonb_populate_recordset(null::public.tc_diario,       p->'diario');
  insert into public.tc_asesores_dia select * from jsonb_populate_recordset(null::public.tc_asesores_dia, p->'asesores_dia');
  insert into public.tc_embudo       select * from jsonb_populate_recordset(null::public.tc_embudo,       p->'embudo');
  insert into public.tc_medios       select * from jsonb_populate_recordset(null::public.tc_medios,       p->'medios');
  insert into public.tc_tipos        select * from jsonb_populate_recordset(null::public.tc_tipos,        coalesce(p->'tipos', '[]'));
  insert into public.tc_tiempos      select * from jsonb_populate_recordset(null::public.tc_tiempos,      coalesce(p->'tiempos', '[]'));
  insert into public.tc_rechazos     select * from jsonb_populate_recordset(null::public.tc_rechazos,     coalesce(p->'rechazos', '[]'));
  insert into public.tc_disponible   select * from jsonb_populate_recordset(null::public.tc_disponible,   coalesce(p->'disponible', '[]'));
  insert into public.tc_cargas (mes, fecha_carga, datos_hasta, meta_pais, avisos)
  values (p_mes, (p->>'fecha_carga')::date, (p->>'datos_hasta')::date, (p->>'meta_pais')::numeric,
          coalesce(p->'avisos', '[]'))
  returning id into v_id;
  return v_id;
end $$;

-- ============================================================ 4DX: COMPROMISOS, ACCIONES, SALIDAS
create table if not exists public.tc_semanas_cerradas (
  mes date not null,
  semana int not null,
  cerrada_por uuid references auth.users(id),
  cerrada_en timestamptz not null default now(),
  primary key (mes, semana)
);
create or replace function public.tc_semana_cerrada(p_mes date, p_semana int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tc_semanas_cerradas where mes = p_mes and semana = p_semana)
$$;

create table if not exists public.tc_compromisos_semana (
  mes date not null,
  semana int not null,
  equipo text not null references public.tc_equipos(equipo),
  monto numeric,
  creditos int,
  hallazgo1 text, hallazgo2 text, hallazgo3 text,
  validado boolean not null default false,
  validado_por uuid references auth.users(id),
  validado_en timestamptz,
  actualizado_por uuid references auth.users(id) default auth.uid(),
  actualizado_en timestamptz not null default now(),
  primary key (mes, semana, equipo)
);

create table if not exists public.tc_compromisos_dia (
  fecha date not null,
  equipo text not null references public.tc_equipos(equipo),
  monto numeric,
  creditos int,
  comentario text,
  actualizado_por uuid references auth.users(id) default auth.uid(),
  actualizado_en timestamptz not null default now(),
  primary key (fecha, equipo)
);

create table if not exists public.tc_acciones (
  id bigint generated always as identity primary key,
  equipo text not null references public.tc_equipos(equipo),
  texto text not null,
  responsable text,
  fecha_inicio date,
  fecha_fin date,
  estado text not null default 'pendiente' check (estado in ('pendiente','en curso','hecha','no se hizo')),
  meta numeric,
  real numeric,
  comentario text,
  principal int check (principal between 1 and 3),   -- las 3 que salen en el marcador
  creado_por uuid references auth.users(id) default auth.uid(),
  actualizado_en timestamptz not null default now()
);

create table if not exists public.tc_salidas (
  id bigint generated always as identity primary key,
  nit text not null,
  nombre text not null,
  equipo text not null references public.tc_equipos(equipo),
  fecha_salida date not null,
  motivo text,
  creado_por uuid references auth.users(id) default auth.uid(),
  creado_en timestamptz not null default now()
);

-- Reglas del compromiso semanal: semana cerrada solo admin; solo gerencia valida;
-- si cambia algo de una ficha validada, la validación se quita.
create or replace function public.tc_trg_compromiso_semana() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.tc_es_sql() then return new; end if;
  if public.tc_semana_cerrada(new.mes, new.semana) and not public.tc_es_admin() then
    raise exception 'La semana S% está cerrada: solo el administrador puede modificarla', new.semana;
  end if;
  new.actualizado_por := auth.uid(); new.actualizado_en := now();
  if tg_op = 'UPDATE' and (new.monto, new.creditos, new.hallazgo1, new.hallazgo2, new.hallazgo3)
       is distinct from (old.monto, old.creditos, old.hallazgo1, old.hallazgo2, old.hallazgo3) then
    new.validado := false; new.validado_por := null; new.validado_en := null;
  elsif new.validado is distinct from coalesce(old.validado, false) then
    if not public.tc_es_gerencia() then raise exception 'Solo Gerencia puede validar compromisos'; end if;
    new.validado_por := case when new.validado then auth.uid() end;
    new.validado_en := case when new.validado then now() end;
  end if;
  return new;
end $$;
drop trigger if exists tc_compromiso_semana on public.tc_compromisos_semana;
create trigger tc_compromiso_semana before insert or update on public.tc_compromisos_semana
for each row execute function public.tc_trg_compromiso_semana();

-- Compromiso diario: un día que ya pasó (hora de Managua) solo lo corrige Gerencia o el administrador
create or replace function public.tc_trg_compromiso_dia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.tc_es_sql() then return new; end if;
  if new.fecha < public.tc_hoy() and not public.tc_es_gerencia() then
    raise exception 'El % ya pasó: solo Gerencia puede corregirlo', to_char(new.fecha, 'DD-MM-YYYY');
  end if;
  new.actualizado_por := auth.uid(); new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists tc_compromiso_dia on public.tc_compromisos_dia;
create trigger tc_compromiso_dia before insert or update on public.tc_compromisos_dia
for each row execute function public.tc_trg_compromiso_dia();

create or replace function public.tc_trg_actualizado() returns trigger
language plpgsql as $$ begin new.actualizado_en := now(); return new; end $$;
drop trigger if exists tc_acciones_actualizado on public.tc_acciones;
create trigger tc_acciones_actualizado before update on public.tc_acciones
for each row execute function public.tc_trg_actualizado();

-- ============================================================ AUDITORÍA (inmutable)
create table if not exists public.tc_auditoria (
  id bigint generated always as identity primary key,
  tabla text not null,
  accion text not null,
  antes jsonb,
  despues jsonb,
  usuario uuid,
  nombre text,
  en timestamptz not null default now()
);

create or replace function public.tc_auditar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.tc_auditoria (tabla, accion, antes, despues, usuario, nombre)
  values (tg_table_name, tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          auth.uid(),
          coalesce((select nombre from public.tc_perfiles where id = auth.uid()), current_user));
  return coalesce(new, old);
end $$;

create or replace function public.tc_auditoria_inmutable() returns trigger
language plpgsql as $$ begin raise exception 'La auditoría no se puede modificar ni borrar'; end $$;
drop trigger if exists tc_auditoria_inmutable on public.tc_auditoria;
create trigger tc_auditoria_inmutable before update or delete on public.tc_auditoria
for each row execute function public.tc_auditoria_inmutable();
drop trigger if exists tc_auditoria_truncate on public.tc_auditoria;
create trigger tc_auditoria_truncate before truncate on public.tc_auditoria
for each statement execute function public.tc_auditoria_inmutable();

do $$
declare t text;
begin
  foreach t in array array['tc_perfiles','tc_perfil_equipos','tc_equipos','tc_asignaciones','tc_correcciones',
                           'tc_feriados','tc_config','tc_metas_asesor','tc_semanas_cerradas',
                           'tc_compromisos_semana','tc_compromisos_dia','tc_acciones','tc_salidas'] loop
    execute format('drop trigger if exists tc_auditar on public.%I', t);
    execute format('create trigger tc_auditar after insert or update or delete on public.%I
                    for each row execute function public.tc_auditar()', t);
  end loop;
end $$;

-- ============================================================ SEGURIDAD (RLS)
do $$
declare t text;
begin
  foreach t in array array['tc_perfiles','tc_perfil_equipos','tc_equipos','tc_asignaciones','tc_correcciones',
                           'tc_feriados','tc_config','tc_cargas','tc_calendario','tc_diario','tc_asesores_dia',
                           'tc_embudo','tc_medios','tc_tipos','tc_tiempos','tc_rechazos','tc_disponible','tc_metas_asesor','tc_semanas_cerradas','tc_compromisos_semana',
                           'tc_compromisos_dia','tc_acciones','tc_salidas','tc_auditoria'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists leer on public.%I', t);
    if t = 'tc_auditoria' then
      execute format('create policy leer on public.%I for select to authenticated using (public.tc_es_gerencia())', t);
    elsif t = 'tc_perfiles' then
      execute format('create policy leer on public.%I for select to authenticated using (public.tc_activo() or id = auth.uid())', t);
    else
      execute format('create policy leer on public.%I for select to authenticated using (public.tc_activo())', t);
    end if;
  end loop;

  -- Configuración: administrador y gerencia
  foreach t in array array['tc_equipos','tc_asignaciones','tc_correcciones','tc_feriados','tc_config',
                           'tc_metas_asesor','tc_semanas_cerradas'] loop
    execute format('drop policy if exists admin_escribe on public.%I', t);
    execute format('create policy admin_escribe on public.%I for all to authenticated
                    using (public.tc_es_gerencia()) with check (public.tc_es_gerencia())', t);
  end loop;
end $$;

drop policy if exists escribir on public.tc_compromisos_semana;
create policy escribir on public.tc_compromisos_semana for insert to authenticated
  with check (public.tc_puede_editar(equipo));
drop policy if exists actualizar on public.tc_compromisos_semana;
create policy actualizar on public.tc_compromisos_semana for update to authenticated
  using (public.tc_puede_editar(equipo) or public.tc_es_gerencia()) with check (public.tc_puede_editar(equipo) or public.tc_es_gerencia());
drop policy if exists borrar on public.tc_compromisos_semana;
create policy borrar on public.tc_compromisos_semana for delete to authenticated using (public.tc_es_admin());

drop policy if exists escribir on public.tc_compromisos_dia;
create policy escribir on public.tc_compromisos_dia for insert to authenticated
  with check (public.tc_puede_editar_dia(equipo, fecha));
drop policy if exists actualizar on public.tc_compromisos_dia;
create policy actualizar on public.tc_compromisos_dia for update to authenticated
  using (public.tc_puede_editar_dia(equipo, fecha)) with check (public.tc_puede_editar_dia(equipo, fecha));
drop policy if exists borrar on public.tc_compromisos_dia;
create policy borrar on public.tc_compromisos_dia for delete to authenticated using (public.tc_es_gerencia());

drop policy if exists editar on public.tc_acciones;
create policy editar on public.tc_acciones for all to authenticated
  using (public.tc_puede_editar(equipo)) with check (public.tc_puede_editar(equipo));
drop policy if exists editar on public.tc_salidas;
create policy editar on public.tc_salidas for all to authenticated
  using (public.tc_puede_editar(equipo)) with check (public.tc_puede_editar(equipo));
-- tc_perfiles, tc_perfil_equipos y los datos de carga se escriben solo con las funciones de abajo.

-- ============================================================ USUARIOS
create or replace function public.tc_crear_cuenta(p_usuario text, p_nombre text, p_password text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid; correo text := lower(trim(p_usuario)) || '@telemercadeo.example';
begin
  if lower(trim(p_usuario)) !~ '^[a-z0-9._-]+$' then raise exception 'Usuario inválido (solo letras, números, punto y guion)'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres'; end if;
  select id into uid from auth.users where email = correo;
  if uid is null then
    uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', correo,
      extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', jsonb_build_object('nombre', p_nombre), now(), now(), '', '', '', '');
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', correo, 'email_verified', true), 'email', now(), now(), now());
  elsif not exists (select 1 from auth.users where id = uid
                      and encrypted_password = extensions.crypt(p_password, encrypted_password)) then
    -- Ya tiene usuario (p. ej. de App No Formalizado): debe usar su misma contraseña
    raise exception 'Ese usuario ya existe: use la misma contraseña con la que entra a la otra aplicación';
  end if;
  return uid;
end $$;

-- Registro de una persona nueva: queda pendiente hasta que el administrador la apruebe
create or replace function public.tc_registrarse(p_usuario text, p_nombre text, p_password text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if length(trim(coalesce(p_nombre, ''))) < 5 then raise exception 'Escriba su nombre completo'; end if;
  uid := public.tc_crear_cuenta(p_usuario, p_nombre, p_password);
  if exists (select 1 from public.tc_perfiles where id = uid) then raise exception 'Ese usuario ya está registrado en el tablero'; end if;
  insert into public.tc_perfiles (id, usuario, nombre) values (uid, lower(trim(p_usuario)), trim(p_nombre));
end $$;

-- El administrador crea un usuario ya activo (o el primero, desde el SQL Editor)
create or replace function public.tc_puede_administrar(p_id uuid, p_rol text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.tc_es_admin()
      or (public.tc_es_gerencia() and coalesce(p_rol, '') <> 'admin'
          and not exists (select 1 from public.tc_perfiles where id = p_id and rol = 'admin'))
$$;

create or replace function public.tc_pedir_clave(p_usuario text) returns void
language sql security definer set search_path = public as $$
  update public.tc_perfiles set pide_clave = now()
   where usuario = lower(trim(p_usuario)) and rol <> 'sistema' and estado = 'activo'
$$;

create or replace function public.tc_crear_usuario(p_usuario text, p_nombre text, p_rol text, p_password text,
                                                   p_equipos text[] default '{}') returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not (public.tc_es_sql() or public.tc_puede_administrar(null, p_rol)) then
    raise exception 'Solo el administrador o la gerencia pueden crear usuarios (la gerencia no crea administradores)';
  end if;
  uid := public.tc_crear_cuenta(p_usuario, p_nombre, p_password);
  if not (public.tc_es_sql() or public.tc_puede_administrar(uid, p_rol)) then
    raise exception 'Ese usuario es administrador: solo el administrador lo puede cambiar';
  end if;
  insert into public.tc_perfiles (id, usuario, nombre, rol, estado, cambiar_clave)
  values (uid, lower(trim(p_usuario)), trim(p_nombre), p_rol, 'activo', p_rol <> 'sistema')
  on conflict (id) do update set rol = excluded.rol, estado = 'activo', nombre = excluded.nombre;
  delete from public.tc_perfil_equipos where perfil_id = uid;
  insert into public.tc_perfil_equipos select uid, unnest(coalesce(p_equipos, '{}'));
  return uid;
end $$;

-- Aprobar, cambiar rol/equipos o desactivar
create or replace function public.tc_editar_usuario(p_id uuid, p_rol text, p_estado text, p_equipos text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.tc_puede_administrar(p_id, p_rol) then
    raise exception 'Solo el administrador puede editar administradores o dar ese rol';
  end if;
  update public.tc_perfiles set rol = p_rol, estado = p_estado where id = p_id;
  delete from public.tc_perfil_equipos where perfil_id = p_id;
  insert into public.tc_perfil_equipos select p_id, unnest(coalesce(p_equipos, '{}'));
end $$;

-- Siempre debe quedar al menos un administrador activo
create or replace function public.tc_trg_un_admin() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from public.tc_perfiles where rol = 'admin' and estado = 'activo') then
    raise exception 'Debe quedar al menos un administrador activo';
  end if;
  return null;
end $$;
drop trigger if exists tc_un_admin on public.tc_perfiles;
create constraint trigger tc_un_admin after update or delete on public.tc_perfiles
deferrable initially deferred for each row execute function public.tc_trg_un_admin();

create or replace function public.tc_restablecer_clave(p_id uuid, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.tc_puede_administrar(p_id, null) then
    raise exception 'Solo el administrador o la gerencia pueden restablecer contraseñas';
  end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_id and id in (select id from public.tc_perfiles);
  update public.tc_perfiles set cambiar_clave = true, pide_clave = null where id = p_id;
end $$;

create or replace function public.tc_clave_cambiada() returns void
language sql security definer set search_path = public as $$
  update public.tc_perfiles set cambiar_clave = false, pide_clave = null where id = auth.uid()
$$;

-- Permisos de ejecución
revoke execute on function public.tc_crear_cuenta(text, text, text) from public, anon, authenticated;
revoke execute on function public.tc_cargar(date, jsonb), public.tc_crear_usuario(text, text, text, text, text[]),
  public.tc_editar_usuario(uuid, text, text, text[]), public.tc_restablecer_clave(uuid, text),
  public.tc_clave_cambiada() from public, anon;
grant execute on function public.tc_registrarse(text, text, text) to anon, authenticated;
grant execute on function public.tc_pedir_clave(text) to anon, authenticated;
revoke execute on function public.tc_puede_administrar(uuid, text) from public, anon;

-- ============================================================ SEGUIMIENTO DEL DÍA (intradía)
-- estado, monto, causa de rechazo). Sin datos del cliente.
create table if not exists public.tc_seguimiento (
  fecha date primary key,
  actualizado timestamptz not null default now(),
  meta jsonb not null default '{}',
  filas jsonb not null default '[]'
);
alter table public.tc_seguimiento enable row level security;
revoke all on public.tc_seguimiento from anon;
drop policy if exists leer on public.tc_seguimiento;
create policy leer on public.tc_seguimiento for select to authenticated using (public.tc_activo());

create or replace function public.tc_seguimiento_cargar(p_fecha date, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.tc_rol() in ('sistema','admin') or public.tc_es_sql()) then
    raise exception 'Solo el proceso de carga puede subir datos';
  end if;
  insert into public.tc_seguimiento (fecha, actualizado, meta, filas)
  values (p_fecha, now(), coalesce(p->'meta', '{}'), coalesce(p->'filas', '[]'))
  on conflict (fecha) do update set actualizado = excluded.actualizado, meta = excluded.meta, filas = excluded.filas;
  delete from public.tc_seguimiento where fecha < p_fecha - 120;   -- se guardan 4 meses
end $$;
revoke execute on function public.tc_seguimiento_cargar(date, jsonb) from public, anon;

-- El tablero se refresca solo cuando llega un corte nuevo
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                   and schemaname = 'public' and tablename = 'tc_seguimiento') then
    alter publication supabase_realtime add table public.tc_seguimiento;
  end if;
end $$;

-- ============================================================ BOTÓN ACTUALIZAR
create table if not exists public.tc_actualizaciones (
  id bigint generated always as identity primary key,
  tipo text not null default 'manual' check (tipo in ('manual','automatica')),
  solicitado_por uuid default auth.uid(),
  solicitado_nombre text,
  solicitado_en timestamptz not null default now(),
  estado text not null default 'pendiente' check (estado in ('pendiente','procesando','ok','error')),
  iniciado_en timestamptz,
  terminado_en timestamptz,
  maquina text,
  mensaje text
);
alter table public.tc_actualizaciones enable row level security;
revoke all on public.tc_actualizaciones from anon;
drop policy if exists leer on public.tc_actualizaciones;
create policy leer on public.tc_actualizaciones for select to authenticated using (public.tc_activo());
-- se escribe solo con las funciones de abajo

-- Pedir una actualización (cualquier usuario activo). Si ya hay una pendiente, se reutiliza.
create or replace function public.tc_pedir_actualizacion() returns bigint
language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  if not public.tc_activo() then raise exception 'Usuario sin acceso'; end if;
  select id into v from public.tc_actualizaciones where estado = 'pendiente' order by id limit 1;
  if v is null then
    insert into public.tc_actualizaciones (tipo, solicitado_nombre)
    values ('manual', (select nombre from public.tc_perfiles where id = auth.uid()))
    returning id into v;
  end if;
  return v;
end $$;

-- El proceso toma la solicitud pendiente más antigua (solo el usuario de sistema). Devuelve null si no hay.
create or replace function public.tc_tomar_actualizacion(p_maquina text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  if not (public.tc_rol() = 'sistema' or public.tc_es_sql()) then raise exception 'Solo el proceso de carga'; end if;
  -- lo que quedó "procesando" más de 40 minutos se da por interrumpido (la PC se apagó a media carga)
  update public.tc_actualizaciones set estado = 'error', terminado_en = now(), mensaje = 'Interrumpida: el proceso se detuvo antes de terminar'
   where estado = 'procesando' and iniciado_en < now() - interval '40 minutes';
  select id into v from public.tc_actualizaciones where estado = 'pendiente' order by id limit 1 for update skip locked;
  if v is not null then
    update public.tc_actualizaciones set estado = 'procesando', iniciado_en = now(), maquina = p_maquina where id = v;
  end if;
  delete from public.tc_actualizaciones where solicitado_en < now() - interval '14 days';
  return v;
end $$;

-- Registrar el avance: con p_id null abre una automática "procesando" y devuelve su id; si no, la cierra.
-- Al cerrar "ok", las solicitudes pedidas antes de que empezara quedan atendidas con ella.
create or replace function public.tc_registrar_actualizacion(p_id bigint, p_estado text, p_mensaje text, p_maquina text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v bigint := p_id; v_ini timestamptz;
begin
  if not (public.tc_rol() = 'sistema' or public.tc_es_sql()) then raise exception 'Solo el proceso de carga'; end if;
  if v is null then
    insert into public.tc_actualizaciones (tipo, solicitado_nombre, estado, iniciado_en, maquina, mensaje)
    values ('automatica', 'Actualización automática', 'procesando', now(), p_maquina, p_mensaje)
    returning id into v;
    return v;
  end if;
  update public.tc_actualizaciones set estado = p_estado, terminado_en = now(), mensaje = left(p_mensaje, 500)
   where id = v returning iniciado_en into v_ini;
  if p_estado = 'ok' then
    update public.tc_actualizaciones set estado = 'ok', terminado_en = now(), mensaje = 'Atendida con la actualización que estaba en curso'
     where estado = 'pendiente' and solicitado_en <= coalesce(v_ini, now());
  end if;
  return v;
end $$;

revoke execute on function public.tc_tomar_actualizacion(text), public.tc_registrar_actualizacion(bigint, text, text, text) from public, anon;
revoke execute on function public.tc_pedir_actualizacion() from anon;
grant execute on function public.tc_pedir_actualizacion() to authenticated;


-- ============================================================ TIEMPO REAL
do $$
declare t text;
begin
  foreach t in array array['tc_compromisos_semana','tc_compromisos_dia','tc_acciones','tc_cargas'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                     and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
