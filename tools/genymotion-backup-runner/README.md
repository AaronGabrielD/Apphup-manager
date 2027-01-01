# AppHub Genymotion Runner

Servicio local de confianza que conecta AppHub con una instancia Android de Genymotion SaaS mediante operaciones cerradas de ADB y `gmsaas`. No es un endpoint de comandos genérico.

## Operaciones disponibles

- `GET /healthz`: estado del runner, sin mostrar configuración.
- `POST /v1/instances/install-apk`: descarga una APK privada mediante URL firmada temporal, conecta ADB, instala y verifica el paquete.
- `POST /v1/instances/launch-app`: confirma que el paquete está instalado y lo abre mediante Android Monkey.
- `POST /v1/instances/saveas`: crea una receta/imagen con el comando oficial `gmsaas instances saveas`. Esa operación detiene la instancia.

Todas las operaciones POST requieren `Authorization: Bearer APPHUB_RUNNER_TOKEN`. El runner no acepta comandos ni vectores de argumentos arbitrarios. Ejecuta procesos con `shell: false`, límites de tiempo y salida. Solo se permite una operación simultánea.

## Seguridad de la instalación

- La URL firmada de la APK debe usar HTTPS y su hostname debe coincidir exactamente con un elemento de `APPHUB_APK_ALLOWED_HOSTS`.
- No se permiten comodines, credenciales en la URL, puertos no estándar ni redirecciones.
- La descarga tiene un límite máximo de 150 MB y se escribe en una carpeta temporal del sistema.
- Al terminar, el archivo temporal se elimina y se desconecta ADB, incluso ante un error.
- El nombre del paquete se valida antes de construir cualquier argumento ADB.
- La respuesta nunca incluye la URL firmada ni el serial ADB.
- `APPHUB_RUNNER_TOKEN` y el token Genymotion nunca se almacenan en este repositorio.

La URL firmada se genera desde el cliente Base44 para el `file_uri` privado que ya pertenece a la versión de APK elegida. El servidor AppHub debe comprobar propietario, aplicación y versión antes de solicitar al runner la instalación. La lista exacta de hosts permitidos debe corresponder al hostname real de la URL firmada devuelta por Base44; no adivines ni uses una lista amplia.

## Requisitos

- Windows 10/11 x64, Linux o macOS compatibles con las herramientas instaladas.
- Node.js 22 o superior.
- Python 3.10+ y `gmsaas` autenticado.
- Android SDK Platform Tools (`adb`).
- Cuenta Genymotion SaaS con permiso para usar instancias.

La documentación actual de Genymotion describe `gmsaas instances adbconnect <instance_uuid>` y la instalación mediante `adb install`. En esta implementación el runner envuelve esos comandos con argumentos fijos.

## Configuración en PowerShell

Define los valores de forma segura en la sesión local. Nunca los pegues en el chat ni los guardes en Git.

```powershell
$env:GENYMOTION_API_TOKEN = '<token Genymotion>'
$env:APPHUB_RUNNER_TOKEN = '<secreto aleatorio de al menos 32 caracteres>'
$env:PORT = '8787'
$env:GMSAAS_COMMAND = (Join-Path $env:USERPROFILE 'gmsaas-prueba\Scripts\gmsaas.exe')
$env:ADB_COMMAND = (Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe')
$env:APPHUB_APK_ALLOWED_HOSTS = '<hostname exacto de la URL firmada de Base44>'
gmsaas config set android-sdk-path (Join-Path $env:LOCALAPPDATA 'Android\Sdk')
gmsaas doctor
npm start
```

El nombre de `APPHUB_APK_ALLOWED_HOSTS` no acepta URL, protocolo, puerto, ruta ni comodines; solo uno o más hostnames separados por coma. Por ejemplo, `files.example.com,media.example.com` una vez confirmados los hostnames reales.

## Conexión HTTPS

El servidor escucha exclusivamente en `127.0.0.1`. Para que el backend de pruebas llegue a él se requiere un túnel HTTPS privado/temporal hacia `http://127.0.0.1:8787`. No habilites CORS ni expongas el puerto directamente a Internet.

El backend AppHub debe almacenar los secretos en Dashboard → Secrets de la aplicación de pruebas:

- `GENYMOTION_API_TOKEN`
- `GENYMOTION_BACKUP_RUNNER_URL`
- `GENYMOTION_BACKUP_RUNNER_TOKEN`
- `GENYMOTION_PRICE_PER_MINUTE_CENTS`
- `RUNTIME_MONTHLY_BUDGET_CENTS`
- `RUNTIME_PAID_USAGE_ENABLED` (mantener `false` hasta autorización explícita)

No guardes ninguno en `VITE_*`, GitHub, el navegador ni el repositorio. El runner no crea ni inicia instancias; solo opera sobre el UUID que recibe de un backend autenticado.

## Límites y prueba real

Las pruebas unitarias simulan `gmsaas`, `adb` y la descarga de archivo. No acreditan que una instancia real haya instalado o abierto una APK. La aceptación real requiere configurar secretos y el túnel, usar una cuenta Genymotion de prueba, limitar el tiempo/coste y comprobar el APK y sus datos antes/después de guardar/restaurar.

No inicies una VM hasta revisar el precio vigente y obtener aprobación explícita del propietario.
