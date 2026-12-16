-- Aprobados sin formalizar (vigentes): solicitudes aprobadas en los últimos 45 días que siguen en un estado
-- "APROBADO..." y sin fecha de formalización. Las que no se formalizan pasan solas a VENCIDO cerca de los 30 días.
-- Sin nombre, cédula, teléfono ni correo del cliente. {FECHA} = día del seguimiento.
SET NOCOUNT ON;
DECLARE @Hoy DATE = {FECHA};
DECLARE @Man DATE = DATEADD(DAY, 1, @Hoy);
;WITH B AS (
    SELECT Num_Solicitud, Tipo_Credito, Promotor, Cedula_Promotor, Tipo_Promotor, Suc_Origen, Estado,
           Fecha_Aprobado, Fecha_Formalizado, Monto_Solicitado, Monto_Aprobado,
           ROW_NUMBER() OVER (PARTITION BY Num_Solicitud
                              ORDER BY COALESCE(Fecha_Formalizado, Fecha_Aprobado, Fecha_creacion) DESC, Fecha_creacion DESC) AS RN
    FROM [SRV-TORTUGUERO\DATAWAREHOUSE].[GENESIS_REGIONAL].[dwh].[V_BIT_REGIONAL_COLOCACION_new]
    WHERE idpais = 2 AND Fecha_Aprobado >= DATEADD(DAY, -45, @Hoy) AND Fecha_Aprobado < @Man
)
SELECT Num_Solicitud, Tipo_Credito, Promotor, Cedula_Promotor, Tipo_Promotor, Suc_Origen, Estado,
       Fecha_Aprobado, Monto_Solicitado, Monto_Aprobado
FROM B
WHERE RN = 1
  AND UPPER(LTRIM(Estado)) LIKE 'APROBADO%'
  AND (Fecha_Formalizado IS NULL OR YEAR(Fecha_Formalizado) < 2000);
