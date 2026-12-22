-- Histórico para la proyección: por día de aprobación, monto (solicitado) y cuánto de eso se colocó el mismo día.
-- Colocado el mismo día = formalizado en Genesis ese día, o ya en la colocación del CIT con fecha de ese día
-- (obligación creada, p. ej. "APROBADO INFORMA", aunque se pase a formalizado días después).
-- Últimos 45 días antes de {FECHA}; el proceso toma los 20 días hábiles más recientes.
SET NOCOUNT ON;
DECLARE @Hoy DATE = {FECHA};
DECLARE @Foto DATE = (SELECT MAX(CAST(fecha AS DATE)) FROM [CIT_REGIONAL].[dbo].[th_colocacion_diaria]
                      WHERE pais = 'NICARAGUA' AND fecha >= DATEADD(DAY, -10, @Hoy));
;WITH B AS (
    SELECT Num_Solicitud, Comprobante, Consecutivo, Fecha_Aprobado, Fecha_Formalizado,
           COALESCE(NULLIF(Monto_Solicitado, 0), Monto_Aprobado) AS Monto,  -- solicitado: el aprobado suele ser el disponible del motor
           ROW_NUMBER() OVER (PARTITION BY Num_Solicitud ORDER BY COALESCE(Fecha_Formalizado, Fecha_Aprobado) DESC) AS RN
    FROM [SRV-TORTUGUERO\DATAWAREHOUSE].[GENESIS_REGIONAL].[dwh].[V_BIT_REGIONAL_COLOCACION_new]
    WHERE idpais = 2 AND Fecha_Aprobado >= DATEADD(DAY, -45, @Hoy) AND Fecha_Aprobado < @Hoy
),
CIT AS (  -- fecha del crédito en la última foto del CIT
    SELECT LTRIM(RTRIM(tipo_doc)) AS tipo_doc, CAST(numero_doc AS BIGINT) AS numero_doc, MIN(CAST(f_ultima_formalizacion AS DATE)) AS f_cit
    FROM [CIT_REGIONAL].[dbo].[th_colocacion_diaria]
    WHERE pais = 'NICARAGUA' AND CAST(fecha AS DATE) = @Foto
      AND f_ultima_formalizacion >= DATEADD(DAY, -50, @Hoy) AND val_des_nuevo > 0
    GROUP BY LTRIM(RTRIM(tipo_doc)), CAST(numero_doc AS BIGINT)
),
X AS (
    SELECT CAST(B.Fecha_Aprobado AS DATE) AS dia, B.Monto,
           CASE WHEN CAST(B.Fecha_Formalizado AS DATE) = CAST(B.Fecha_Aprobado AS DATE) THEN 1 ELSE 0 END AS form_mismo,
           CASE WHEN CAST(B.Fecha_Formalizado AS DATE) = CAST(B.Fecha_Aprobado AS DATE)
                  OR CIT.f_cit = CAST(B.Fecha_Aprobado AS DATE) THEN 1 ELSE 0 END AS col_mismo
    FROM B
    LEFT JOIN CIT ON CIT.tipo_doc = LTRIM(RTRIM(B.Comprobante)) AND CIT.numero_doc = TRY_CAST(B.Consecutivo AS BIGINT)
    WHERE B.RN = 1
)
SELECT dia,
       COUNT(*) AS aprobadas,
       SUM(Monto) AS monto_aprobado,
       SUM(form_mismo) AS formalizadas_mismo_dia,
       SUM(CASE WHEN form_mismo = 1 THEN Monto ELSE 0 END) AS monto_form_mismo_dia,
       SUM(col_mismo) AS colocadas_mismo_dia,
       SUM(CASE WHEN col_mismo = 1 THEN Monto ELSE 0 END) AS monto_mismo_dia
FROM X
GROUP BY dia;
