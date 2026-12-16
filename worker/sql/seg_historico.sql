-- Histórico para la proyección: por día de aprobación, monto (solicitado) y cuánto de eso se formalizó el mismo día.
-- Últimos 45 días antes de {FECHA}; el proceso toma los 20 días hábiles más recientes.
SET NOCOUNT ON;
DECLARE @Hoy DATE = {FECHA};
;WITH B AS (
    SELECT Num_Solicitud, Fecha_Aprobado, Fecha_Formalizado, COALESCE(NULLIF(Monto_Solicitado, 0), Monto_Aprobado) AS Monto,  -- solicitado: el aprobado suele ser el disponible del motor
           ROW_NUMBER() OVER (PARTITION BY Num_Solicitud ORDER BY COALESCE(Fecha_Formalizado, Fecha_Aprobado) DESC) AS RN
    FROM [SRV-TORTUGUERO\DATAWAREHOUSE].[GENESIS_REGIONAL].[dwh].[V_BIT_REGIONAL_COLOCACION_new]
    WHERE idpais = 2 AND Fecha_Aprobado >= DATEADD(DAY, -45, @Hoy) AND Fecha_Aprobado < @Hoy
)
SELECT CAST(Fecha_Aprobado AS DATE) AS dia,
       COUNT(*) AS aprobadas,
       SUM(Monto) AS monto_aprobado,
       SUM(CASE WHEN CAST(Fecha_Formalizado AS DATE) = CAST(Fecha_Aprobado AS DATE) THEN 1 ELSE 0 END) AS formalizadas_mismo_dia,
       SUM(CASE WHEN CAST(Fecha_Formalizado AS DATE) = CAST(Fecha_Aprobado AS DATE) THEN Monto ELSE 0 END) AS monto_mismo_dia
FROM B WHERE RN = 1
GROUP BY CAST(Fecha_Aprobado AS DATE);
