-- Migración 2026-12-16: Seguimiento del día (intradía, cada 30 minutos desde la bitácora de Genesis y el motor).
-- Correr una vez en Supabase (SQL Editor) del proyecto Seguimiento Comercial, ANTES de instalar la tarea del seguimiento.
-- Una fila por día: meta (hora de actualización, % histórico) y filas (una por solicitud: número, asesor, equipo,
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
