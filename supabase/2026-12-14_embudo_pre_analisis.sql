-- Migración 2026-12-14: el embudo separa "pre-análisis" de "en análisis".
-- Correr una vez en Supabase (SQL Editor) del proyecto Seguimiento Comercial.
-- Va al final de la tabla: tc_cargar inserta con jsonb_populate_recordset, que respeta este orden.
alter table public.tc_embudo add column if not exists pre_analisis int default 0;
