-- 5. Colocación del período (fuente oficial). Una fila por tipo_doc + numero_doc,
--    priorizando el registro cuya fecha coincide con la de formalización.
;WITH Colocacion AS (
    SELECT fecha, tipo_doc, numero_doc, val_des_nuevo, f_ultima_formalizacion,
           canal, campana, promotornitprom,
           ROW_NUMBER() OVER (
               PARTITION BY tipo_doc, numero_doc
               ORDER BY CASE WHEN CAST(fecha AS DATE) = CAST(f_ultima_formalizacion AS DATE) THEN 0 ELSE 1 END,
                        fecha ASC) AS RN
    FROM [CIT_REGIONAL].[dbo].[th_colocacion_diaria]
    WHERE pais = 'NICARAGUA'
      AND f_ultima_formalizacion >= @FechaInicio AND f_ultima_formalizacion < @FechaFin
)
SELECT tipo_doc, numero_doc, val_des_nuevo, f_ultima_formalizacion, canal, campana, promotornitprom
FROM Colocacion
WHERE RN = 1;
