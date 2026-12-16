-- Migración 2026-12-16: rechazos del mes (pestaña Hallazgos).
-- Correr una vez en Supabase (SQL Editor) del proyecto Seguimiento Comercial. Los rechazos aparecen con la carga siguiente.
-- Solicitudes creadas en el mes y rechazadas, por equipo y asesor (bitácora de Genesis y reglas del motor). Sin datos del cliente.
--   clase 'cat':   valor = categoría (resc rescatable · manchas cuadro de manchas · mult múltiples variables · no no rescatable ·
--                  sd sin detalle del motor · analista rechazado en análisis o por el asesor), n solicitudes y su monto solicitado.
--   clase 'causa_resc' | 'causa_manchas' | 'causa_no': valor = causa de los rechazados por una sola regla.
--   clase 'regla': valor = regla del motor; cada solicitud cuenta una vez en cada regla que la rechazó.
--   monto: monto solicitado; en los rechazados por el motor casi siempre viene en 0 en Genesis.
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
alter table public.tc_rechazos enable row level security;
revoke all on public.tc_rechazos from anon;
drop policy if exists leer on public.tc_rechazos;
create policy leer on public.tc_rechazos for select to authenticated using (public.tc_activo());

-- Carga atómica del proceso: reemplaza el mes completo (ahora también los rechazos del mes)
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
  insert into public.tc_calendario   select * from jsonb_populate_recordset(null::public.tc_calendario,   p->'calendario');
  insert into public.tc_diario       select * from jsonb_populate_recordset(null::public.tc_diario,       p->'diario');
  insert into public.tc_asesores_dia select * from jsonb_populate_recordset(null::public.tc_asesores_dia, p->'asesores_dia');
  insert into public.tc_embudo       select * from jsonb_populate_recordset(null::public.tc_embudo,       p->'embudo');
  insert into public.tc_medios       select * from jsonb_populate_recordset(null::public.tc_medios,       p->'medios');
  insert into public.tc_tipos        select * from jsonb_populate_recordset(null::public.tc_tipos,        coalesce(p->'tipos', '[]'));
  insert into public.tc_tiempos      select * from jsonb_populate_recordset(null::public.tc_tiempos,      coalesce(p->'tiempos', '[]'));
  insert into public.tc_rechazos     select * from jsonb_populate_recordset(null::public.tc_rechazos,     coalesce(p->'rechazos', '[]'));
  insert into public.tc_cargas (mes, fecha_carga, datos_hasta, meta_pais, avisos)
  values (p_mes, (p->>'fecha_carga')::date, (p->>'datos_hasta')::date, (p->>'meta_pais')::numeric,
          coalesce(p->'avisos', '[]'))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.tc_cargar(date, jsonb) from public, anon;
