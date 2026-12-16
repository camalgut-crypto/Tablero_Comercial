-- Aprobados sin formalizar (vigentes): solicitudes aprobadas en los últimos 45 días que siguen sin fecha de
-- formalización en Genesis. Las que no se formalizan pasan solas a VENCIDO cerca de los 30 días.
-- Se cruzan con la última foto del CIT (fuente oficial de la colocación):
--   en_cit = 0 -> aprobado en estado "APROBADO..." que todavía no se coloca (pendiente de formalizar).
--   en_cit = 1 -> ya está en la colocación del CIT (obligación creada, p. ej. "APROBADO INFORMA") pero el
--                 ejecutivo aún no lo pasa a formalizado en Genesis; cualquier estado.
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
    SELECT LTRIM(RTRIM(tipo_doc)) AS tipo_doc, CAST(numero_doc AS BIGINT) AS numero_doc,
           MAX(CAST(f_ultima_formalizacion AS DATE)) AS f_cit, SUM(val_des_nuevo) AS m_cit
    FROM [CIT_REGIONAL].[dbo].[th_colocacion_diaria]
    WHERE pais = 'NICARAGUA' AND CAST(fecha AS DATE) = @Foto
      AND f_ultima_formalizacion >= DATEADD(DAY, -60, @Hoy) AND val_des_nuevo > 0
    GROUP BY LTRIM(RTRIM(tipo_doc)), CAST(numero_doc AS BIGINT)
)
SELECT B.Num_Solicitud, B.Tipo_Credito, B.Promotor, B.Cedula_Promotor, B.Tipo_Promotor, B.Suc_Origen, B.Estado,
       B.Fecha_Aprobado, B.Monto_Solicitado, B.Monto_Aprobado,
       CASE WHEN CIT.numero_doc IS NULL THEN 0 ELSE 1 END AS en_cit,
       CIT.f_cit, CIT.m_cit, @Foto AS foto_cit,
       LTRIM(RTRIM(B.Comprobante)) + '_' + LTRIM(RTRIM(CAST(B.Consecutivo AS VARCHAR(30)))) AS llave
FROM B
LEFT JOIN CIT ON CIT.tipo_doc = LTRIM(RTRIM(B.Comprobante)) AND CIT.numero_doc = TRY_CAST(B.Consecutivo AS BIGINT)
WHERE B.RN = 1
  AND (B.Fecha_Formalizado IS NULL OR YEAR(B.Fecha_Formalizado) < 2000)
  AND (CIT.numero_doc IS NOT NULL OR UPPER(LTRIM(B.Estado)) LIKE 'APROBADO%');
