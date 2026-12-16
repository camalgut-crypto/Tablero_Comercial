# Crea la tarea "Tablero Comercial - Escucha del boton Actualizar": arranca al iniciar sesión y queda escuchando
# el botón Actualizar del tablero (revisa cada 20 segundos si alguien pidió datos nuevos).
# Ejecutar una vez en PowerShell:  powershell -ExecutionPolicy Bypass -File ".\worker\instalar_tarea_escucha.ps1"
# Requiere la migración supabase/2026-12-16_boton_actualizar.sql.
$raiz = Split-Path -Parent $PSScriptRoot
$python = Join-Path $raiz ".venv\Scripts\pythonw.exe"
if (-not (Test-Path $python)) { throw "No existe la .venv del proyecto (crearla primero)." }
$n = "Tablero Comercial - Escucha del boton Actualizar"
$accion = New-ScheduledTaskAction -Execute $python -Argument "`"$raiz\worker\escuchar.py`"" -WorkingDirectory $raiz
$disparo = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
           -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $n -Action $accion -Trigger $disparo -Settings $ajustes -Force `
  -Description "Atiende el botón Actualizar del Tablero Comercial Nicaragua (seguimiento del día y carga diaria si falta)." | Out-Null
Start-ScheduledTask -TaskName $n
Write-Host "Tarea creada y en marcha: escucha el botón Actualizar mientras la sesión esté abierta. Log: $raiz\worker\logs\escuchar.log"
