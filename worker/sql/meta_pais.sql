-- 3. Meta mensual del país (control: debe igualar la suma de metas por canal).
SELECT fecha_periodo, meta_mes, meta_diaria
FROM [CIT_REGIONAL].[dbo].[th_meta_colocacion_mensual_regional]
WHERE pais = 'NICARAGUA' AND fecha_periodo = @FechaInicio;
