-- Migración 2026-12-16: uso del monto disponible (pestaña Hallazgos).
-- Correr una vez en Supabase (SQL Editor) del proyecto Seguimiento Comercial. Los datos aparecen con la carga siguiente.
-- Créditos del mes (CIT) de Asalariado y Personal gobierno contra el monto disponible del cliente según el motor (regla 406),
-- que en esos productos es lo máximo que el asesor puede ofrecer. Por equipo, persona, tipo y tramo de uso. Sin datos del cliente.
--   tramo: completo (desembolso 99% a 101% del disponible) · t75 (75% a 99%) · t50 (50% a 75%) · t0 (menos de 50%) ·
--          mas (más que el disponible) · sd (sin dato del motor).
--   disponible y desembolso en C$; no_usado = disponible − desembolso de los que quedaron abajo (t75, t50, t0).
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
alter table public.tc_disponible enable row level security;
revoke all on public.tc_disponible from anon;
drop policy if exists leer on public.tc_disponible;
create policy leer on public.tc_disponible for select to authenticated using (public.tc_activo());

-- Carga atómica del proceso: reemplaza el mes completo (ahora también el uso del monto disponible)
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
revoke execute on function public.tc_cargar(date, jsonb) from public, anon;
