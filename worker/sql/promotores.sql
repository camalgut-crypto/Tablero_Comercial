-- 4. Promotores activos con su campaña (CDN o canal).
SELECT id_promotor, codigo_campana, centro, nit_promotor, nombre_promotor
FROM [INSUMOS_OPERACIONES].[dbo].[v_promotores_cit_regional]
WHERE pais = 'Nicaragua' AND estado = 'A';
