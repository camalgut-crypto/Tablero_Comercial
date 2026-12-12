-- 6. Bitácora de solicitudes: creadas en el período o creadas antes y formalizadas en el período.
--    Una fila por Num_Solicitud (la de formalización más reciente).
--    Solo las columnas que usa el tablero: sin nombre, cédula, teléfono ni correo del cliente.
;WITH Bitacora AS (
    SELECT Num_Solicitud, Comprobante, Consecutivo, Tipo_Credito, Promotor, Cedula_Promotor,
           Tipo_Promotor, Fecha_creacion, Fecha_Aprobado, Fecha_Formalizado,
           Monto_Solicitado, Monto_Aprobado, Monto_Colocado, Estado, Suc_Origen,
           Categorizacion, Medio_Captacion,
           ROW_NUMBER() OVER (
               PARTITION BY Num_Solicitud
               ORDER BY COALESCE(Fecha_Formalizado, Fecha_creacion) DESC, Fecha_creacion DESC) AS RN
    FROM [SRV-TORTUGUERO\DATAWAREHOUSE].[GENESIS_REGIONAL].[dwh].[V_BIT_REGIONAL_COLOCACION_new]
    WHERE idpais = 2
      AND ((Fecha_creacion >= @FechaInicio AND Fecha_creacion < @FechaFin)
        OR (Fecha_Formalizado >= @FechaInicio AND Fecha_Formalizado < @FechaFin))
)
SELECT * FROM Bitacora WHERE RN = 1;
