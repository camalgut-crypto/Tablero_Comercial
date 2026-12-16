-- Migración 2026-12-16: botón "Actualizar" (como en Cosechas vs Cobro).
-- Correr una vez en Supabase (SQL Editor) del proyecto Seguimiento Comercial.
-- Quien toca Actualizar deja una solicitud "pendiente"; el proceso que escucha en la computadora (worker/escuchar.py)
-- la toma, la marca "procesando", corre el seguimiento en vivo (y la carga diaria si hoy no hubo) y la cierra "ok" o "error".
-- Las actualizaciones automáticas (tareas programadas) también quedan registradas, para que el botón avise si hay una en curso.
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

