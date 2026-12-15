-- Migración 2026-12-15: tipo de crédito por equipo y persona (pestaña Hallazgos).
-- Correr una vez en Supabase (SQL Editor) del proyecto Seguimiento Comercial, ANTES de la siguiente carga.
-- Solicitudes y estados salen del asesor de la bitácora; formalizados y C$, del promotor de la colocación.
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
alter table public.tc_tipos enable row level security;
revoke all on public.tc_tipos from anon;
drop policy if exists leer on public.tc_tipos;
create policy leer on public.tc_tipos for select to authenticated using (public.tc_activo());

-- Carga atómica del proceso: reemplaza el mes completo (ahora también los tipos de crédito)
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
  insert into public.tc_calendario   select * from jsonb_populate_recordset(null::public.tc_calendario,   p->'calendario');
  insert into public.tc_diario       select * from jsonb_populate_recordset(null::public.tc_diario,       p->'diario');
  insert into public.tc_asesores_dia select * from jsonb_populate_recordset(null::public.tc_asesores_dia, p->'asesores_dia');
  insert into public.tc_embudo       select * from jsonb_populate_recordset(null::public.tc_embudo,       p->'embudo');
  insert into public.tc_medios       select * from jsonb_populate_recordset(null::public.tc_medios,       p->'medios');
  insert into public.tc_tipos        select * from jsonb_populate_recordset(null::public.tc_tipos,        coalesce(p->'tipos', '[]'));
  insert into public.tc_cargas (mes, fecha_carga, datos_hasta, meta_pais, avisos)
  values (p_mes, (p->>'fecha_carga')::date, (p->>'datos_hasta')::date, (p->>'meta_pais')::numeric,
          coalesce(p->'avisos', '[]'))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.tc_cargar(date, jsonb) from public, anon;
