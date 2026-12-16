# Instala el proceso del Tablero Comercial Nicaragua en una computadora de RESPALDO.
# Corre solo si la computadora principal no actualizó: seguimiento a los :15 y :45 (7:15 a 19:15, lunes a sábado)
# y carga diaria a las 8:00. No necesita permisos de administrador. Se puede volver a correr para actualizar.
$ErrorActionPreference = 'Stop'
$destino = Join-Path $env:LOCALAPPDATA 'TableroComercial'
$zipUrl  = 'https://github.com/camalgut-crypto/Tablero_Comercial/archive/refs/heads/main.zip'
function Paso($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }

Paso '1. Python 3.12'
$py = $null
foreach ($c in @('py -3.12', 'py -3', 'python')) {
  try { $v = & cmd /c "$c --version" 2>$null; if ($LASTEXITCODE -eq 0 -and $v -match 'Python 3\.(1[0-9])') { $py = $c; break } } catch {}
}
if (-not $py) {
  Write-Host 'No se encontró Python 3.10 o más nuevo. Intentando instalarlo con winget (para este usuario)...'
  try { winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements } catch {}
  $py = 'py -3.12'
  & cmd /c "$py --version" 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo instalar Python. Pídale a TI "Python 3.12" y vuelva a correr el instalador.' }
}
Write-Host "Python: $(& cmd /c "$py --version")"

Paso '2. Descargar el proceso (GitHub)'
$tmp = Join-Path $env:TEMP 'tablero_comercial.zip'
Invoke-WebRequest $zipUrl -OutFile $tmp -UseBasicParsing
$ext = Join-Path $env:TEMP 'tablero_comercial_zip'
if (Test-Path $ext) { Remove-Item $ext -Recurse -Force }
Expand-Archive $tmp -DestinationPath $ext -Force
$src = Get-ChildItem $ext -Directory | Select-Object -First 1
New-Item -ItemType Directory -Force $destino | Out-Null
if (Test-Path "$destino\worker") { Get-ChildItem "$destino\worker" -Exclude logs | Remove-Item -Recurse -Force }
Copy-Item "$($src.FullName)\worker" $destino -Recurse -Force
Remove-Item $tmp, $ext -Recurse -Force
Write-Host "Proceso en $destino"

Paso '3. Entorno de Python y librerías'
$venvPy = Join-Path $destino '.venv\Scripts\python.exe'
if (-not (Test-Path $venvPy)) { & cmd /c "$py -m venv `"$destino\.venv`"" }
& $venvPy -m pip install --quiet --upgrade pip
& $venvPy -m pip install --quiet -r "$destino\worker\requirements.txt"
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron instalar las librerías (revise internet o el proxy).' }

Paso '4. Credenciales (se guardan en el Administrador de credenciales de Windows de esta computadora)'
$tiene = & $venvPy -c "import keyring; u = keyring.get_password('modulo_garantias_sql', '__usuario__'); s = keyring.get_password('tablero_comercial_supabase', 'tablero.sistema'); print('SQL' if u and keyring.get_password('modulo_garantias_sql', u) else '', 'SB' if s else '')"
$plano = { param($ss) [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($ss)) }
if ($tiene -notmatch 'SQL') {
  $u = Read-Host 'Usuario de SQL (el genérico del proceso)'
  $p = & $plano (Read-Host 'Contraseña de SQL' -AsSecureString)
  @{ u = $u; p = $p } | ConvertTo-Json -Compress | & $venvPy -c "import sys, json, keyring; d = json.load(sys.stdin); keyring.set_password('modulo_garantias_sql', '__usuario__', d['u']); keyring.set_password('modulo_garantias_sql', d['u'], d['p'])"
  Remove-Variable p
} else { Write-Host 'SQL: ya estaban guardadas.' }
if ($tiene -notmatch 'SB') {
  $p = & $plano (Read-Host 'Contraseña del usuario tablero.sistema (Supabase)' -AsSecureString)
  @{ p = $p } | ConvertTo-Json -Compress | & $venvPy -c "import sys, json, keyring; keyring.set_password('tablero_comercial_supabase', 'tablero.sistema', json.load(sys.stdin)['p'])"
  Remove-Variable p
} else { Write-Host 'Supabase: ya estaba guardada.' }

Paso '5. Prueba de conexión (necesita la VPN o la red de Instacredit)'
Push-Location $destino
& $venvPy -c "import sys; sys.path.insert(0, 'worker'); from tc.conexion import leer_config, consultar; from tc.nube import Supabase; c = leer_config(); consultar(c['servidor'], 'SELECT 1 AS ok'); print('SQL: conectado'); Supabase(c['supabase']); print('Supabase: conectado')"
$ok = $LASTEXITCODE -eq 0
Pop-Location
if (-not $ok) { throw 'La prueba falló. Si es de red: conecte la VPN. Si es de usuario o contraseña: borre las credenciales "modulo_garantias_sql" o "tablero_comercial_supabase" del Administrador de credenciales y vuelva a correr el instalador.' }

Paso '6. Tareas programadas (respaldo)'
$pyw = Join-Path $destino '.venv\Scripts\pythonw.exe'
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
$dias = @('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday')
$seg = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $dias -At 07:15
$seg.Repetition = (New-ScheduledTaskTrigger -Once -At 07:15 -RepetitionInterval (New-TimeSpan -Minutes 30) -RepetitionDuration (New-TimeSpan -Hours 12 -Minutes 1)).Repetition
Register-ScheduledTask -TaskName 'Tablero Comercial - Seguimiento del dia (respaldo)' -Force `
  -Action (New-ScheduledTaskAction -Execute $pyw -Argument "`"$destino\worker\seguimiento.py`" --si-hace-falta" -WorkingDirectory $destino) `
  -Trigger $seg -Settings $ajustes -Description 'Respaldo: sube el seguimiento del día si la computadora principal no lo hizo en los últimos 25 minutos.' | Out-Null
Register-ScheduledTask -TaskName 'Tablero Comercial - Carga diaria (respaldo)' -Force `
  -Action (New-ScheduledTaskAction -Execute $pyw -Argument "`"$destino\worker\actualizar.py`" --si-hace-falta" -WorkingDirectory $destino) `
  -Trigger (New-ScheduledTaskTrigger -Daily -At 08:00) -Settings $ajustes -Description 'Respaldo: hace la carga diaria si la computadora principal no la hizo hoy.' | Out-Null

$escucha = 'Tablero Comercial - Escucha del boton Actualizar'
Register-ScheduledTask -TaskName $escucha -Force `
  -Action (New-ScheduledTaskAction -Execute $pyw -Argument "`"$destino\worker\escuchar.py`"" -WorkingDirectory $destino) `
  -Trigger (New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME") `
  -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries) `
  -Description 'Atiende el botón Actualizar del tablero (si las dos computadoras escuchan, solo una toma cada solicitud).' | Out-Null
Stop-ScheduledTask -TaskName $escucha -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName $escucha

Write-Host ''
Write-Host 'Listo. Esta computadora queda de respaldo:' -ForegroundColor Green
Write-Host ' - Seguimiento del día: cada 30 minutos (7:15 a 19:15, lunes a sábado), solo si la principal no actualizó.'
Write-Host ' - Carga diaria: 8:00, solo si hoy no hubo carga.'
Write-Host ' - Botón Actualizar del tablero: escuchando mientras la sesión esté abierta.'
Write-Host " - Registro: $destino\worker\logs"
Write-Host 'Las tareas corren con la sesión de este usuario abierta y la VPN conectada.'
