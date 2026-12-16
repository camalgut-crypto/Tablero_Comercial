-- Reglas que rechazaron en el motor, para las solicitudes rechazadas de hoy ({IDS}: lista de números).
-- Solo id de solicitud y reglas: nada del cliente. Si hay varias corridas, se usa la más reciente.
SET NOCOUNT ON;
;WITH M AS (
    SELECT b.id_m_solicitud AS Solicitud, b.fechaCreacion AS Fecha, CAST(b.jsonresultadomotorko AS nvarchar(max)) AS J,
           ROW_NUMBER() OVER (PARTITION BY b.id_m_solicitud ORDER BY b.fechaCreacion DESC) AS RN
    FROM [RESULTADO_MOTOR].[dbo].[th_resultado_motor_regional] b WITH (NOLOCK)
    WHERE b.PAIS = 'Nicaragua' AND b.id_m_solicitud IN ({IDS})
)
SELECT M.Solicitud, M.Fecha, R.idRegla, R.nombre, R.valorAnalizar, R.valorReferencia, R.leyendaAnalisis
FROM M
CROSS APPLY OPENJSON(M.J, '$.Detalle.reglas')
WITH (idRegla INT '$.idRegla', nombre NVARCHAR(200) '$.nombre', valorAnalizar NVARCHAR(200) '$.valorAnalizar',
      valorReferencia NVARCHAR(200) '$.valorReferencia', resultadoAnalisis NVARCHAR(50) '$.resultadoAnalisis',
      leyendaAnalisis NVARCHAR(500) '$.leyendaAnalisis') AS R
WHERE M.RN = 1 AND ISJSON(M.J) = 1 AND R.resultadoAnalisis = 'RECHAZADO';
