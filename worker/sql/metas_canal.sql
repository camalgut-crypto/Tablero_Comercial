-- 2. Metas por canal: meta DIARIA por campaña (sus pesos dan el calendario de días hábiles).
SELECT codigo_meta, nombre_canal, nombre_campana, fecha, valor_meta
FROM [INSUMOS_OPERACIONES].[dbo].[th_cit_metas_regional]
WHERE pais = 'Nicaragua' AND fecha >= @FechaInicio AND fecha < @FechaFin;
