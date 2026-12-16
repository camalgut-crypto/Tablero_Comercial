-- Seguimiento del día: solicitudes de hoy (creadas, aprobadas o formalizadas hoy), una fila por Num_Solicitud.
-- Sin nombre, cédula, teléfono ni correo del cliente. {FECHA} = día del seguimiento.
SET NOCOUNT ON;
DECLARE @Hoy DATE = {FECHA};
DECLARE @Man DATE = DATEADD(DAY, 1, @Hoy);
;WITH B AS (
    SELECT Num_Solicitud, Tipo_Credito, Promotor, Cedula_Promotor, Tipo_Promotor, Suc_Origen, Estado,
           Fecha_creacion, Fecha_Aprobado, Fecha_Formalizado, Monto_Solicitado, Monto_Aprobado, Monto_Colocado,
           ROW_NUMBER() OVER (PARTITION BY Num_Solicitud
                              ORDER BY COALESCE(Fecha_Formalizado, Fecha_Aprobado, Fecha_creacion) DESC, Fecha_creacion DESC) AS RN
    FROM [SRV-TORTUGUERO\DATAWAREHOUSE].[GENESIS_REGIONAL].[dwh].[V_BIT_REGIONAL_COLOCACION_new]
    WHERE idpais = 2
      AND ((Fecha_creacion >= @Hoy AND Fecha_creacion < @Man)
        OR (Fecha_Aprobado >= @Hoy AND Fecha_Aprobado < @Man)
        OR (Fecha_Formalizado >= @Hoy AND Fecha_Formalizado < @Man))
)
SELECT * FROM B WHERE RN = 1;
