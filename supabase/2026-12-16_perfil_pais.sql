-- Migración 2026-12-16: perfiles y contraseñas.
-- Correr una vez en Supabase (SQL Editor) del proyecto Seguimiento Comercial.
-- 1) Rol "pais" (Gerente país: solo ve Marcador, Cumplimiento y Seguimiento, sin editar).
-- 2) Usuarios, Configuración y Auditoría: administrador y gerencia (la gerente comercial).
--    La gerencia no puede crear, editar ni restablecer administradores, ni dar el rol de administrador.
-- 3) "¿Olvidó su contraseña?": la persona deja el aviso; administrador o gerencia la restablecen a la temporal.

alter table public.tc_perfiles drop constraint if exists tc_perfiles_rol_check;
alter table public.tc_perfiles add constraint tc_perfiles_rol_check
  check (rol in ('admin','gerencia','editor','pais','lectura','sistema'));
alter table public.tc_perfiles add column if not exists pide_clave timestamptz;   -- pidió restablecer contraseña

-- Configuración: administrador y gerencia
do $$
declare t text;
begin
  foreach t in array array['tc_equipos','tc_asignaciones','tc_correcciones','tc_feriados','tc_config',
                           'tc_metas_asesor','tc_semanas_cerradas'] loop
    execute format('drop policy if exists admin_escribe on public.%I', t);
    execute format('create policy admin_escribe on public.%I for all to authenticated
                    using (public.tc_es_gerencia()) with check (public.tc_es_gerencia())', t);
  end loop;
end $$;

-- ¿Puede el usuario actual administrar a esta persona / dar este rol?
create or replace function public.tc_puede_administrar(p_id uuid, p_rol text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.tc_es_admin()
      or (public.tc_es_gerencia() and coalesce(p_rol, '') <> 'admin'
          and not exists (select 1 from public.tc_perfiles where id = p_id and rol = 'admin'))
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

-- "¿Olvidó su contraseña?": solo deja el aviso (no cambia la contraseña ni dice si el usuario existe)
create or replace function public.tc_pedir_clave(p_usuario text) returns void
language sql security definer set search_path = public as $$
  update public.tc_perfiles set pide_clave = now()
   where usuario = lower(trim(p_usuario)) and rol <> 'sistema' and estado = 'activo'
$$;

revoke execute on function public.tc_crear_usuario(text, text, text, text, text[]), public.tc_editar_usuario(uuid, text, text, text[]),
  public.tc_restablecer_clave(uuid, text), public.tc_puede_administrar(uuid, text) from public, anon;
grant execute on function public.tc_pedir_clave(text) to anon, authenticated;
