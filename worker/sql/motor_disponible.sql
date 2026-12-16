-- Monto disponible del cliente según el motor (regla 406 "MONTO DISPONIBLE", valor analizado), para las solicitudes
-- formalizadas del período ({IDS}: lista de números). Si hay varias corridas, se usa la más reciente.
-- Solo número de solicitud y el monto: nada del cliente.
SET NOCOUNT ON;
;WITH M AS (
    SELECT b.id_m_solicitud AS Solicitud, CAST(b.jsonresultadomotorko AS nvarchar(max)) AS J,
           ROW_NUMBER() OVER (PARTITION BY b.id_m_solicitud ORDER BY b.fechaCreacion DESC) AS RN
    FROM [RESULTADO_MOTOR].[dbo].[th_resultado_motor_regional] b WITH (NOLOCK)
    WHERE b.PAIS = 'Nicaragua' AND b.id_m_solicitud IN ({IDS})
)
SELECT M.Solicitud, MAX(R.valorAnalizar) AS disponible
FROM M
CROSS APPLY OPENJSON(M.J, '$.Detalle.reglas') WITH (idRegla INT '$.idRegla', valorAnalizar NVARCHAR(200) '$.valorAnalizar') AS R
WHERE M.RN = 1 AND ISJSON(M.J) = 1 AND R.idRegla = 406
GROUP BY M.Solicitud;
