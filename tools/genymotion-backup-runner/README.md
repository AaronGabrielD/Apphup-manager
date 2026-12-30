# AppHub Genymotion Backup Runner

Servicio local, pequeño y limitado a crear una imagen de respaldo con el comando oficial `gmsaas instances saveas`.

## Qué hace y qué no hace

- Solo acepta `POST /v1/instances/saveas` autenticado con `Bearer APPHUB_RUNNER_TOKEN`.
- Nunca acepta comandos, argumentos arbitrarios ni rutas de archivos del cliente.
- Ejecuta `gmsaas` con `shell: false`, timeout y límite de salida.
- Filtra la respuesta JSON a identificador de instancia, nombre de receta, nombre de imagen y código de salida.
- Permite una sola operación a la vez. No expone CORS ni una interfaz web.
- Escucha solo en `127.0.0.1`; se recomienda publicarlo únicamente a través de un túnel HTTPS privado.
- No conecta aún la aplicación Base44: para eso hacen falta secretos del servidor y la confirmación del propietario.

Este ejecutor local no sustituye a Genymotion. El uso de dispositivos SaaS puede generar costes por minuto. No inicies una instancia para probar este servicio sin revisar antes tu plan y sus límites.

## Requisitos

- Windows 11 x86_64 (o Linux/macOS compatibles con `gmsaas`).
- Node.js 22 o superior.
- Python 3.10+, `pip` y Android SDK Platform Tools.
- `gmsaas` 1.14.1 o posterior (la documentación vigente requiere esta versión como mínimo), autenticado y configurado.
- Token API de Genymotion. La CLI acepta `gmsaas auth token <token>` o la variable de entorno `GENYMOTION_API_TOKEN`.

Instala `gmsaas` y configura el Android SDK siguiendo la documentación oficial. Después ejecuta `gmsaas doctor` hasta que informe que autenticación y SDK están correctos. No guardes tokens en el repositorio.

## Configuración en PowerShell

```powershell
$env:GENYMOTION_API_TOKEN = '<token Genymotion>'
gmsaas config set android-sdk-path '<ruta a tu Android SDK>'
gmsaas doctor
$env:APPHUB_RUNNER_TOKEN = '<cadena aleatoria de al menos 32 caracteres>'
$env:PORT = '8787'
npm start
```

El token de Genymotion se mantiene en el entorno local del proceso. El token AppHub es un secreto compartido distinto, usado para autorizar al backend remoto. No publiques ninguno.

## Exponer el servicio a AppHub

El servidor local no escucha en interfaces públicas. Para conectarlo desde un servicio remoto, usa un túnel HTTPS de confianza (por ejemplo, Cloudflare Tunnel en modo quick tunnel para una prueba temporal) y dirige el túnel a `http://127.0.0.1:8787`. Mantén el túnel y el runner ejecutándose mientras se use la función. La URL quick tunnel puede cambiar al reiniciar.

Una futura conexión del backend necesita los secretos `GENYMOTION_BACKUP_RUNNER_URL`, `GENYMOTION_BACKUP_RUNNER_TOKEN` y `GENYMOTION_API_TOKEN` almacenados exclusivamente en el panel de secretos del servidor; no en `VITE_*`, no en el navegador y no en GitHub. Esos secretos aún no están configurados en este proyecto.

## Probar la API

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8787/healthz'
```

El endpoint de guardado se llama solo desde backend autenticado; no uses `curl` directamente con URLs públicas ni compartas el encabezado de autorización.

## Recuperación y aislamiento

`saveas` detiene la instancia. El backend debe confirmar el código de salida, validar que el UUID devuelto sea el esperado y localizar una única receta con el nombre solicitado antes de marcar el respaldo como listo. La restauración requiere iniciar una nueva instancia a partir de esa receta. En esta etapa el ejecutor y el flujo de historial están preparados, pero no están habilitados hasta completar las credenciales y pruebas reales. El mismo usuario/organización de Genymotion debe ser dueño de la instancia, receta e imagen.

## Referencias oficiales

- https://docs.genymotion.com/tools/saas/gmsaas/
- https://docs.genymotion.com/tools/saas/gmsaas/gmsaas_commands/
