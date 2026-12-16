# Tablero Comercial Nicaragua: instalar la actualización en otra computadora (respaldo)

Hoy el tablero se actualiza desde la computadora de Carlos Álvarez. Con esta instalación, **otra computadora (por ejemplo, la de Mayte Riguero) también lo actualiza cuando la de Carlos está apagada**. Si las dos están encendidas no se repite nada: la de respaldo revisa primero y, si la principal ya actualizó, no hace nada.

| Qué | Computadora principal (Carlos) | Computadora de respaldo |
|---|---|---|
| Seguimiento del día en vivo | Cada 30 min: 7:00, 7:30… 19:00 | 7:15, 7:45… 19:15, solo si nadie actualizó en los últimos 25 min |
| Carga diaria (colocación del CIT) | 7:30 | 8:00, solo si hoy no hubo carga |
| Botón **Actualizar** del tablero | Escucha mientras la sesión esté abierta | También escucha; cada pedido lo toma una sola computadora |

Días: lunes a sábado para el seguimiento; todos los días para la carga diaria.

## Antes de empezar

- Computadora con Windows y **conectada a la red de Instacredit o a la VPN**.
- Internet, para descargar el proceso de GitHub y las librerías de Python.
- **Las dos contraseñas del proceso**. Las escribe Carlos durante la instalación; no van en ningún archivo ni se mandan por chat:
  1. el usuario y la contraseña genéricos de SQL;
  2. la contraseña del usuario `tablero.sistema` de Supabase.
- No hace falta ser administrador de la computadora. Si no tiene Python, el instalador intenta instalarlo. Si la computadora no lo permite, hay que pedirle a TI "Python 3.12".

## Pasos (unos 10 minutos)

1. Copiar la carpeta `instalador` (estos tres archivos) a la computadora, por ejemplo en el Escritorio.
2. Dar **doble clic en `INSTALAR.cmd`**.
3. Cuando lo pida, escribir:
   - el usuario de SQL;
   - la contraseña de SQL (no se ve al escribirla);
   - la contraseña de `tablero.sistema`.
4. Esperar el mensaje **"Listo. Esta computadora queda de respaldo"**. Antes, el instalador prueba la conexión a SQL y a Supabase.

El instalador:

- deja el proceso en `%LOCALAPPDATA%\TableroComercial`;
- guarda las contraseñas en el Administrador de credenciales de Windows de **ese** usuario;
- crea tres tareas programadas:
  - "Tablero Comercial - Seguimiento del dia (respaldo)"
  - "Tablero Comercial - Carga diaria (respaldo)"
  - "Tablero Comercial - Escucha del boton Actualizar" (arranca al iniciar sesión)

## Después

- Las tareas corren cuando la persona tiene la **sesión de Windows abierta** y la VPN conectada. Si la computadora está apagada o bloqueada sin sesión, no corren.
- **Para actualizar el proceso** cuando haya cambios: volver a dar doble clic en `INSTALAR.cmd`. Descarga la última versión y no vuelve a pedir las contraseñas.
- Registro de lo que hizo: `%LOCALAPPDATA%\TableroComercial\worker\logs\seguimiento.log` y `actualizar.log`.
- **Para quitarlo**:
  1. Borrar las tres tareas "Tablero Comercial" en el Programador de tareas.
  2. Borrar la carpeta `%LOCALAPPDATA%\TableroComercial`.
  3. Borrar las credenciales `modulo_garantias_sql` y `tablero_comercial_supabase` en el Administrador de credenciales.

## Si algo falla

| Mensaje | Qué hacer |
|---|---|
| No se pudo instalar Python | Pedir a TI "Python 3.12" y volver a correr `INSTALAR.cmd` |
| No se pudieron instalar las librerías | Revisar internet o el proxy y volver a correr |
| La prueba falló (red) | Conectar la VPN y volver a correr |
| La prueba falló (usuario o contraseña) | Borrar la credencial que corresponda en el Administrador de credenciales y volver a correr, para que la pida de nuevo |
