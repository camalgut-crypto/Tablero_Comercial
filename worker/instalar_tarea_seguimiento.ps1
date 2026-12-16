# Crea la tarea programada "Tablero Comercial - Seguimiento del dia": cada 30 minutos de 7:00 a 19:00, lunes a sábado.
# Ejecutar una vez en PowerShell:  powershell -ExecutionPolicy Bypass -File ".\worker\instalar_tarea_seguimiento.ps1"
# Requiere la migración supabase/2026-12-16_seguimiento_dia.sql y la VPN (consulta la bitácora y el motor).
$raiz = Split-Path -Parent $PSScriptRoot
$python = Join-Path $raiz ".venv\Scripts\pythonw.exe"
if (-not (Test-Path $python)) { $python = Join-Path $raiz ".venv\Scripts\python.exe" }
$script = Join-Path $raiz "worker\seguimiento.py"
if (-not (Test-Path $python)) { throw "No existe la .venv del proyecto (crearla primero)." }

$accion = New-ScheduledTaskAction -Execute $python -Argument "`"$script`"" -WorkingDirectory $raiz
$dias = @('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday')
$disparo = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $dias -At 07:00
# repetir cada 30 minutos durante 12 horas (7:00, 7:30, ..., 19:00)
$rep = (New-ScheduledTaskTrigger -Once -At 07:00 -RepetitionInterval (New-TimeSpan -Minutes 30) -RepetitionDuration (New-TimeSpan -Hours 12 -Minutes 1)).Repetition
$disparo.Repetition = $rep
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
Register-ScheduledTask -TaskName "Tablero Comercial - Seguimiento del dia" -Action $accion -Trigger $disparo -Settings $ajustes `
  -Description "Cada 30 minutos (7:00 a 19:00, lunes a sábado) sube el estado de las solicitudes del día al Tablero Comercial 4DX." -Force | Out-Null
Write-Host "Tarea creada: cada 30 minutos de 7:00 a 19:00, lunes a sábado. Log: $raiz\worker\logs\seguimiento.log"

