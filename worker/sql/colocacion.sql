-- 5. Colocación del período (fuente oficial), igual que la hoja CIT del reporte de canal:
--    se toma SOLO la foto más reciente de th_colocacion_diaria. Un crédito que se reversa o anula
--    desaparece de la foto y deja de contar; el monto es el de esa última foto.
--    Una fila por tipo_doc + numero_doc.
;WITH Foto AS (
    SELECT MAX(CAST(fecha AS DATE)) AS foto
    FROM [CIT_REGIONAL].[dbo].[th_colocacion_diaria]
    WHERE pais = 'NICARAGUA'
      AND f_ultima_formalizacion >= @FechaInicio AND f_ultima_formalizacion < @FechaFin
),
Colocacion AS (
    SELECT c.fecha, c.tipo_doc, c.numero_doc, c.val_des_nuevo, c.f_ultima_formalizacion,
           c.canal, c.campana, c.promotornitprom,
           ROW_NUMBER() OVER (PARTITION BY c.tipo_doc, c.numero_doc ORDER BY c.fecha DESC) AS RN
    FROM [CIT_REGIONAL].[dbo].[th_colocacion_diaria] c
    JOIN Foto ON CAST(c.fecha AS DATE) = Foto.foto
    WHERE c.pais = 'NICARAGUA'
      AND c.f_ultima_formalizacion >= @FechaInicio AND c.f_ultima_formalizacion < @FechaFin
)
SELECT tipo_doc, numero_doc, val_des_nuevo, f_ultima_formalizacion, canal, campana, promotornitprom
FROM Colocacion
WHERE RN = 1;
