# Crea la tarea programada "Tablero Comercial - Carga diaria" (todos los días a las 07:30).
# Ejecutar una vez en PowerShell:  powershell -ExecutionPolicy Bypass -File ".\worker\instalar_tarea.ps1"
$raiz = Split-Path -Parent $PSScriptRoot
$python = Join-Path $raiz ".venv\Scripts\python.exe"
$script = Join-Path $raiz "worker\actualizar.py"
if (-not (Test-Path $python)) { throw "No existe $python (crear la .venv del proyecto primero)." }

$accion = New-ScheduledTaskAction -Execute $python -Argument "`"$script`"" -WorkingDirectory $raiz
$disparo = New-ScheduledTaskTrigger -Daily -At 07:30
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10) `
           -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName "Tablero Comercial - Carga diaria" -Action $accion -Trigger $disparo -Settings $ajustes `
  -Description "Consulta SQL de colocación y sube los totales al Tablero Comercial 4DX (Supabase)." -Force | Out-Null
Write-Host "Tarea creada: todos los días a las 07:30. Log: $raiz\worker\logs\actualizar.log"
