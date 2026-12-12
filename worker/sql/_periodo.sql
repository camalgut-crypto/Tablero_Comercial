-- Período del reporte (copia de "Consultas de Colocación y Solicitudes.sql").
-- Del día 2 en adelante: mes actual. El día 1: mes anterior.
-- El proceso reemplaza {FECHA_HOY} por la fecha de la carga (o por una fecha fija para reprocesar).
SET NOCOUNT ON;
DECLARE @FechaHoy DATE = {FECHA_HOY};
DECLARE @FechaReferencia DATE = CASE WHEN DAY(@FechaHoy) = 1 THEN DATEADD(DAY, -1, @FechaHoy) ELSE @FechaHoy END;
DECLARE @FechaInicio DATE = DATEFROMPARTS(YEAR(@FechaReferencia), MONTH(@FechaReferencia), 1);
DECLARE @FechaFin DATE = DATEADD(MONTH, 1, @FechaInicio);
