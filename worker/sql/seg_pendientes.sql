-- Aprobados sin formalizar (vigentes): solicitudes aprobadas en los últimos 45 días que siguen en un estado
-- "APROBADO..." y sin fecha de formalización. Las que no se formalizan pasan solas a VENCIDO cerca de los 30 días.
-- Se descartan las que ya están desembolsadas en la última foto del CIT (fuente oficial): Genesis a veces deja el
-- crédito en "APROBADO INFORMA" sin fecha de formalización aunque ya se desembolsó.
-- Sin nombre, cédula, teléfono ni correo del cliente. {FECHA} = día del seguimiento.
SET NOCOUNT ON;
DECLARE @Hoy DATE = {FECHA};
DECLARE @Man DATE = DATEADD(DAY, 1, @Hoy);
DECLARE @Foto DATE = (SELECT MAX(CAST(fecha AS DATE)) FROM [CIT_REGIONAL].[dbo].[th_colocacion_diaria]
                      WHERE pais = 'NICARAGUA' AND fecha >= DATEADD(DAY, -10, @Hoy));
;WITH B AS (
    SELECT Num_Solicitud, Comprobante, Consecutivo, Tipo_Credito, Promotor, Cedula_Promotor, Tipo_Promotor, Suc_Origen, Estado,
           Fecha_Aprobado, Fecha_Formalizado, Monto_Solicitado, Monto_Aprobado,
           ROW_NUMBER() OVER (PARTITION BY Num_Solicitud
                              ORDER BY COALESCE(Fecha_Formalizado, Fecha_Aprobado, Fecha_creacion) DESC, Fecha_creacion DESC) AS RN
    FROM [SRV-TORTUGUERO\DATAWAREHOUSE].[GENESIS_REGIONAL].[dwh].[V_BIT_REGIONAL_COLOCACION_new]
    WHERE idpais = 2 AND Fecha_Aprobado >= DATEADD(DAY, -45, @Hoy) AND Fecha_Aprobado < @Man
),
CIT AS (  -- créditos desembolsados en la última foto del CIT (los últimos 60 días alcanzan: el aprobado vence a los ~30)
    SELECT DISTINCT LTRIM(RTRIM(tipo_doc)) AS tipo_doc, CAST(numero_doc AS BIGINT) AS numero_doc
    FROM [CIT_REGIONAL].[dbo].[th_colocacion_diaria]
    WHERE pais = 'NICARAGUA' AND CAST(fecha AS DATE) = @Foto
      AND f_ultima_formalizacion >= DATEADD(DAY, -60, @Hoy) AND val_des_nuevo > 0
)
SELECT Num_Solicitud, Tipo_Credito, Promotor, Cedula_Promotor, Tipo_Promotor, Suc_Origen, Estado,
       Fecha_Aprobado, Monto_Solicitado, Monto_Aprobado
FROM B
WHERE RN = 1
  AND UPPER(LTRIM(Estado)) LIKE 'APROBADO%'
  AND (Fecha_Formalizado IS NULL OR YEAR(Fecha_Formalizado) < 2000)
  AND NOT EXISTS (SELECT 1 FROM CIT
                  WHERE CIT.tipo_doc = LTRIM(RTRIM(B.Comprobante)) AND CIT.numero_doc = TRY_CAST(B.Consecutivo AS BIGINT));
