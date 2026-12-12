-- ============================================================
-- LIMPIEZA DEL CRM DE TELEMERCADEO (APP DE CALL CENTER)
-- Proyecto Supabase: osigpjjokeecfihcyzxk (Seguimiento Comercial)
--
-- Borra: tablas bases, catalogos, historial, leads, metas, perfiles (las que existan)
--        y las funciones del CRM.
-- NO toca: App No Formalizado (tablas y funciones nf_*) ni ningún usuario.
-- Si algo falla, no se borra nada.
-- ============================================================

-- 1. Quitar a App No Formalizado la consulta a public.perfiles
--    (esa tabla ya no existe; sin este cambio, restablecer clave daría error).
create or replace function public.nf_restablecer_clave(p_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.nf_es_admin() then raise exception 'Solo el administrador puede restablecer contraseñas'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_id and id in (select id from public.nf_perfiles);
  update public.nf_perfiles set cambiar_clave = true where id = p_id;
end $$;

-- 2. Tablas y funciones del CRM (solo las que existan).
do $$
declare f record;
begin
  drop table if exists public.historial, public.leads, public.bases,
                       public.catalogos, public.metas, public.perfiles cascade;
  for f in
    select p.oid::regprocedure as firma
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('crear_usuario','es_admin_sql','es_jefe','guardar_catalogo',
                        'marcar_clave_cambiada','mi_rol','periodos',
                        'restablecer_clave','trg_gestion')
  loop
    execute format('drop function if exists %s cascade', f.firma);
  end loop;
end $$;

-- 3. Verificación: debe quedar solo lo de App No Formalizado (nf_*),
--    más la lista de usuarios que NO son de App No Formalizado (posibles usuarios del CRM).
select 'tabla' as tipo, table_name as nombre from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE'
union all
select 'funcion', p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
union all
select 'usuario fuera de No Formalizado', email from auth.users
where id not in (select id from public.nf_perfiles)
order by 1, 2;
