# Arquitectura propuesta: ejecución Android remota

**Actualizada:** 30 de diciembre de 2026  
**Estado:** diseño inicial sujeto a una prueba técnica de proveedor  
**Alcance:** fases 1–5. La expansión multiusuario (fase 6) y la integración iOS (fase 7) se mantienen aplazadas.

## 1. Resultado que debe entregar la plataforma

Desde la web, un usuario autorizado debe poder:

1. Cargar un APK desde su equipo.
2. Verificar que el archivo realmente sea un APK instalable y extraer sus metadatos.
3. Crear una sesión Android remota usando ese APK.
4. Ver la pantalla Android real transmitida al navegador.
5. Enviar entradas táctiles, teclado y acciones compatibles.
6. Detener la sesión, sin mantener el dispositivo facturando.
7. Conservar los datos que deban persistir y restaurarlos al crear otra sesión.

No se aceptará como implementación una maqueta de teléfono, un vídeo, un screenshot fijo ni una pantalla HTML que no controle un proceso Android real.

## 2. Arquitectura lógica

```text
Navegador
  ├── Biblioteca de APK (carga, estado y metadatos)
  ├── Visor remoto (streaming + controles)
  └── Controles de sesión
          │
          ▼
Aplicación web / backend
  ├── Autorización y límites de uso
  ├── RuntimeSessionService
  ├── RuntimeProvider (contrato)
  │      ├── createSession
  │      ├── getSession
  │      ├── installApk
  │      ├── launchApp
  │      ├── getStreamConnection
  │      ├── stopSession
  │      ├── saveSessionState (capacidad opcional)
  │      └── restoreSessionState (capacidad opcional)
  ├── AppArtifactService (validación y almacenamiento)
  └── PersistentDataService (exportar, guardar y restaurar)
          │
          ├── Proveedor de Android remoto
          ├── Almacenamiento persistente de la aplicación
          └── Base de datos y almacenamiento de metadatos
```

El navegador nunca recibe API keys maestras del proveedor ni credenciales de administración. Solo recibe la información temporal y mínima necesaria para conectarse a la sesión, cuando el proveedor lo permita de forma segura.

## 3. Contrato del proveedor

El resto de la aplicación no debe depender de nombres propios de Genymotion o Appetize. Cada proveedor se implementa detrás de una interfaz común:

- `createSession(input)`: crea o reserva un dispositivo Android.
- `getSession(providerSessionId)`: consulta estado y metadatos de ejecución.
- `installApk(providerSessionId, artifact)`: instala una build concreta.
- `launchApp(providerSessionId, applicationId)`: abre el paquete solicitado.
- `getStreamConnection(providerSessionId)`: devuelve la configuración temporal del visor.
- `stopSession(providerSessionId)`: detiene y libera el dispositivo.
- `saveSessionState(providerSessionId, target)`: guarda estado si el proveedor soporta persistencia.
- `restoreSessionState(source, target)`: restaura datos si el proveedor lo soporta.

Las dos últimas operaciones son capacidades explícitas. Si un proveedor no las soporta, el adaptador no debe fingir que guarda/restaura el estado.

El núcleo debe funcionar con un proveedor falso solo para pruebas unitarias. Un proveedor falso nunca puede habilitarse como runtime de producción ni presentarse al usuario como ejecución real.

## 4. Hallazgos de proveedores

### Appetize

Documentación oficial:
- Embedding mediante iframe: https://docs.appetize.io/platform/embedding-apps
- JavaScript SDK: https://docs.appetize.io/javascript-sdk
- Precios: https://accounts.appetize.io/pricing

Ventajas:
- La documentación confirma un dispositivo virtual embebible en una web.
- El SDK permite obtener un cliente del iframe e iniciar una sesión por código.
- Es el camino más directo para demostrar streaming e interacción en el navegador.

Límites:
- El plan gratuito publicado indica un usuario, hasta dos dispositivos activos, 30 minutos mensuales y sesiones de máximo 3 minutos.
- La tabla pública de precios no deja inequívoco qué capacidades API/embedding están habilitadas en Free. Debe comprobarse con una cuenta de prueba antes de elegirlo.
- No se debe asumir que los datos de una sesión se conservan entre sesiones ni que el plan gratuito permite distribuir una aplicación a otros usuarios.

### Genymotion SaaS

Documentación oficial:
- API: https://developer.genymotion.com/saas/
- Conectar por ADB: https://docs.genymotion.com/usage/saas/connect_adb/
- Instalar APK: https://docs.genymotion.com/usage/saas/deploy_apps/
- Guardar instancia: https://docs.genymotion.com/tools/saas/gmsaas/gmsaas_commands/
- Precios: https://docs.genymotion.com/usage/saas/pricing/

Ventajas:
- API pública para crear/detener dispositivos y recuperar datos de conexión.
- La respuesta de instancia documenta campos para ADB, subida de archivos y WebRTC.
- La guía del proveedor documenta instalación APK mediante widget, arrastrar y soltar o ADB.
- Genymotion publica un reproductor JavaScript WebRTC de código abierto (MIT) para integrar instancias SaaS o PaaS en una página propia: https://github.com/Genymobile/genymotion-device-web-player
- El reproductor puede presentar la pantalla y soporta interacciones de toque, ratón y teclado; también documenta un widget de carga que puede instalar APK/ZIP soltados sobre la pantalla.
- El API devuelve la dirección WebRTC y el URL de subida del dispositivo. Para conectar el reproductor SaaS se consulta la instancia y se solicita `POST /v1/instances/access-token`; el token devuelto está acotado a esa instancia.
- La guía oficial permite instalar APK con widget, carga de archivos o ADB.
- Existe flujo de guardado manual de una instancia como receta/imagen personalizada mediante el CLI oficial.

Límites:
- El API REST crea instancias desechables. Al detenerlas se destruyen y las modificaciones se pierden salvo que se guarden mediante el flujo de recetas.
- La API REST pública actual no expone un endpoint `/save` para crear snapshots. El guardado documentado se realiza mediante el CLI `gmsaas instances saveas`; crea una imagen y receta personalizadas y detiene la instancia. Después, AppHub debe verificar la receta en el catálogo REST antes de considerarla restaurable.
- El precio Pay-As-You-Go publicado actualmente es US$0,06 por minuto de dispositivo activo y el método predeterminado de pago es tarjeta. Una hora completa activa equivale a US$3,60. No es una opción de uso gratuito continuo. No activar sin aprobación del propietario.
- La prueba individual publicada ofrece 60 minutos y hasta dos dispositivos simultáneos, mediante solicitud previa.
- El flujo de guardado es manual en la documentación; el backend necesitaría orquestarlo (por ejemplo, un worker con `gmsaas instances save/saveas`) y validar qué datos de la app se conservan.
- Para ADB, Genymotion documenta requisitos de Python/pip y Android SDK platform-tools; esto no se ejecuta directamente dentro de un Cloudflare Worker. El método de instalación automatizada debe resolverse con un servicio de control compatible o validarse la carga del widget.
- Aunque reproductor, instalación y guardado están documentados, falta ejecutar una prueba de extremo a extremo con dispositivo real y credenciales válidas.

### Alternativa autogestionada

Un runtime Android autogestionado puede reducir el coste por minuto del proveedor, pero no es infraestructura gratuita: requiere máquina Linux compatible con virtualización, almacenamiento, red, administración, seguridad y disponibilidad. Solo debe estudiarse si existe hardware/servidor propio disponible. No se asume que el entorno actual del usuario lo tenga.

## 5. Decisión provisional

**Candidato principal para el primer PoC: Genymotion SaaS + device-web-player.** La documentación confirma API SaaS, endpoints de inicio/detención, URL WebRTC, token de acceso acotado y carga de APK desde el reproductor. El guardado se realiza mediante el CLI `gmsaas` y no mediante un endpoint REST de snapshot. No se declara seleccionado para producción hasta validar una sesión real y su persistencia. Appetize permanece como alternativa de comparación, pero su Free limita sesión a 3 minutos y no deja claras en la tabla pública las prestaciones de embed/API incluidas. Primero se implementa el contrato neutral y se verifica el flujo real con una prueba técnica:

| Criterio | Prueba necesaria |
|---|---|
| Cargar APK | Se instala una APK de prueba real |
| Arrancar app | El paquete de la APK se inicia dentro del dispositivo |
| Streaming | El navegador recibe vídeo en vivo del Android remoto |
| Control | Toques, deslizamientos y teclado alcanzan el dispositivo |
| Ciclo de vida | Inicio, consulta de estado, parada y liberación verificables |
| Persistencia | Un dato creado dentro de la app sobrevive al cierre y se restaura |
| Seguridad | Credenciales maestras solo en el servidor |
| Coste | Minutos, concurrencia, pruebas, almacenamiento y límites documentados |

Un proveedor que permita solo pruebas automatizadas no será tratado como una solución interactiva para usuarios finales.

## 6. Modelo de sesión y control de costes

Estados del núcleo:

`queued → provisioning → installing → starting → running → stopping → stopped`

Desde cada estado no terminal se podrá llegar a `failed` cuando ocurra un error. Una sesión activa también puede terminar en `expired`. Una sesión terminada no se reactiva; se crea una sesión nueva.

Protecciones necesarias:
- Límite de tiempo por sesión.
- Parada automática al cerrar sesión, vencer el plazo o quedar inactiva.
- Liberación del dispositivo incluso cuando falle la instalación.
- Límite de concurrencia y control de minutos por usuario/propietario.
- Registro de inicio, consumo, errores y parada.
- Presupuesto máximo configurable; por defecto, sin gasto automático no autorizado.
- Ningún plan con cobro por minuto se activará sin aprobación explícita del propietario.

## 7. Persistencia (fase 5)

No se debe confundir el APK con los datos de usuario que genera la aplicación:

- **Artefacto:** APK original y metadatos inmutables.
- **Estado Android:** datos internos de la app, preferencias, bases de datos y archivos del dispositivo.
- **Copia de respaldo:** exportación identificada por aplicación, paquete, versión, fecha y proveedor.
- **Restauración:** importar una copia al nuevo dispositivo antes de iniciar la aplicación.

Estrategia preferida:
1. Mantener el APK original en almacenamiento privado.
2. Extraer los datos de la app mediante mecanismos permitidos (por ejemplo, exportación dentro de la app o backup soportado por el sistema/proveedor); no prometer acceso arbitrario a `/data/data` cuando Android no lo permita.
3. Guardar los archivos de respaldo en un almacenamiento separado y protegido.
4. Asociar cada respaldo a un propietario, aplicación, paquete y esquema/versión.
5. Restaurar en un entorno compatible y comprobar que la app puede leer el dato de prueba.
6. Conservar historial de respaldos y resultado de cada restauración.

Google Drive se considerará una opción de destino, no el único almacén. Si se integra, las credenciales OAuth deben mantenerse en el servidor o seguir el modo por usuario; nunca guardar tokens Drive en el navegador ni reutilizar la cuenta privada de una persona para servir a otras.

## 8. Límites y seguridad transversales

Aunque la fase 6 se aplaza, un endpoint de runtime no puede ser público ni confiar en los botones de la UI. Las operaciones que crean dispositivos, cobran minutos, instalan APK o acceden a respaldos deben validar en servidor al usuario, la propiedad del artefacto y el permiso sobre la aplicación. Esto es un requisito mínimo para evitar sesiones o gastos no autorizados, no una expansión de las funciones multiusuario.

Las URLs temporales de streaming, ADB, subida y descarga se tratarán como secretos efímeros: no se almacenarán en logs ni se expondrán en errores. Los APK son archivos no confiables y deben limitar tamaño, tipo, análisis y tiempo de retención.

## 9. Criterios de aceptación de la fase 4 y 5

### Fase 4 — ejecución remota
- Subir una APK real.
- Comprobar su identidad de paquete.
- Crear un dispositivo de un proveedor real.
- Instalar y abrir la app.
- Transmitir la pantalla viva al navegador.
- Controlar la app desde el navegador.
- Terminar la sesión y comprobar que el dispositivo se libera.

### Fase 5 — persistencia
- Crear un dato de prueba en la aplicación Android.
- Ejecutar `gmsaas instances saveas <instance_uuid> --osimage-name <image_name> --recipe-name <recipe_name>` en un runner de confianza. Verificar la instancia, código de salida, nombres y existencia de una única receta creada mediante la API REST.
- Comprobar que la instancia se detiene/guarda y la receta personalizada queda disponible.
- Iniciar otra instancia desde la receta guardada.
- Abrir la app y verificar que el dato privado de prueba sigue presente.
- Documentar límites, errores, tiempo de guardado, coste de dispositivo y retención de imágenes.

Hasta completar estas pruebas no se marcarán las fases 4 o 5 como terminadas.


## 10. Evidencia técnica adicional para Genymotion SaaS

- El proyecto oficial `genymotion-device-web-player` documenta que se usa `DeviceRendererFactory.setupRenderer(container, webrtcAddress, options)` y que el navegador recibe un token de acceso limitado a la instancia.
- El reproductor incluye controles compatibles con SaaS: toque, teclado y ratón, y un widget opcional de carga de archivos que instala APK/ZIP soltados sobre la vista.
- La guía de despliegue recomienda imágenes ARM64 para compatibilidad con aplicaciones modernas; las imágenes x86/x86_64 han sido retiradas en la guía actual de SaaS.
- Genymotion advierte que cerrar el navegador no detiene el dispositivo, que los cambios no se guardan automáticamente y que hay que guardar la instancia explícitamente. El guardado detiene el dispositivo y tarda varios minutos.
- El CLI `gmsaas` documenta `instances save` y `instances saveas`; requiere Python y Android SDK platform-tools para el flujo ADB. La necesidad de un runner separado del Worker web se considera un riesgo arquitectónico por resolver.

Estas evidencias hacen de Genymotion SaaS el mejor candidato para el PoC, pero aún no prueban que el servicio de guardado preserve de forma correcta todos los datos privados de una app Android. Esa es una prueba obligatoria de fase 5.


## 11. Contratos REST exactos de Genymotion SaaS revisados

Base oficial: https://developer.genymotion.com/saas/

- **Crear instancia desechable:** `POST /v1/recipes/{uuid}/start-disposable`, cuerpo mínimo `{ instance_name, timeouts }`. Devuelve inicialmente estado `CREATING`; el backend debe consultar hasta que la instancia esté lista. El `timeouts.inactivity` reemplaza a `stop_when_inactive` (deprecated).
- **Obtener estado y endpoints:** `GET /v1/instances/{uuid}`. La respuesta incluye `state`, `adb_url`, `file_upload_url`, `webrtc_url`, `recipe_uuid` y `timeouts`.
- **Token temporal WebRTC:** `POST /v1/instances/access-token` con `{ instance_uuid }`; devuelve `access_token`. El API token maestro no se entrega al navegador.
- **Guardar estado:** no hay una ruta REST `/save` en la API pública actual. El comando documentado es `gmsaas instances saveas <instance_uuid> --osimage-name <image_name> --recipe-name <recipe_name>`. El CLI devuelve JSON con `instance_uuid`, `recipe_name`, `osimage_name` y `exit_code`; el guardado detiene la instancia. Después se verifica la receta personalizada con `GET /v3/recipes/`.
- **Detener:** `POST /v1/instances/{uuid}/stop-disposable`; la instancia entra en `STOPPING` y se destruye.
- **Instalar APK:** la documentación SaaS permite subir .apk por el File Upload widget o por ADB. El widget del Web Player instala automáticamente un APK soltado/seleccionado por el usuario; para instalar desde el APK privado previamente cargado al catálogo se debe usar el flujo seguro de descarga y subida ya sea desde la interfaz o mediante un transporte de servidor que todavía necesita prueba.

Fuentes de referencia para este contrato:
- API pública: https://developer.genymotion.com/saas/
- Despliegue APK: https://docs.genymotion.com/usage/saas/deploy_apps/
- Reproductor WebRTC: https://github.com/Genymobile/genymotion-device-web-player
- Precios: https://docs.genymotion.com/usage/saas/pricing/

---

## 12. Estado de implementación y persistencia (30 de diciembre de 2026)

La rama `feature/runtime-core` contiene implementación parcial de las fases 2–5. El estado exacto, componentes y dependencias pendientes se describe en [PERSISTENCE_IMPLEMENTATION.md](./PERSISTENCE_IMPLEMENTATION.md).

### Corrección del contrato de guardado

Las instancias SaaS desechables pierden las modificaciones de la sesión al detenerse si antes no se guardó una imagen/receta. La API REST permite listar recetas y controlar el ciclo de vida, pero la documentación actual no expone el supuesto endpoint `POST /v1/instances/{uuid}/save`. El guardado se realiza mediante el CLI `gmsaas instances saveas`. La documentación oficial del CLI confirma el comando, sus argumentos, el formato JSON y el uso de `GENYMOTION_API_TOKEN`; el catálogo REST se usa luego para comprobar que la receta creada existe. Referencias: [API pública SaaS](https://developer.genymotion.com/saas/), [CLI gmsaas](https://docs.genymotion.com/tools/saas/gmsaas/).

### Implementado en código

- Núcleo de sesión, contrato neutral de proveedor, errores y política de uso.
- Inspector estructural de APK y metadatos de manifiesto.
- Cliente REST de Genymotion, adaptador y wrapper del Web Player.
- Entidades `AndroidRuntimeSession` y `AndroidRuntimeBackup` con `owner_id`, lectura restringida al propietario y escrituras administrativas/de servicio.
- Ciclo de vida de respaldos con validación de paquete, aplicación, propietario, tipo de copia, referencia de receta y hash/tamaño en exportaciones.
- Runner local de `gmsaas`, limitado a `saveas`, autenticado y sin shell.
- Cliente HTTPS del runner, composición del bridge REST/CLI y stores Base44 con filtro explícito por propietario.
- Servicio de guardado/restauración: registra el snapshot y crea una sesión nueva al restaurar; intenta detener una VM si falla la persistencia del UUID.
- Consulta autenticada del historial y panel de respaldos de solo lectura.

### No verificado / bloqueado

No hay cuenta/token Genymotion, runner configurado, instancia SaaS ni APK real de prueba. Guardado/restauración permanecen deshabilitados desde el servidor. No se verificó que los datos privados de una aplicación concreta sobrevivan al ciclo real saveas/restore. La instalación automática desde la biblioteca privada y el inicio de la app necesitan completar el puente de dispositivo de la fase 4. Google Drive no está conectado. Los esquemas no se han aplicado a la aplicación Base44 desplegada. Los tests no se consideran aprobados mientras Actions no termine.

La tarifa pública Pay-As-You-Go consultada el 30 de diciembre de 2026 es de US$0,06 por minuto por dispositivo activo; Genymotion anuncia además una prueba de 60 minutos bajo solicitud. No se ha iniciado dispositivo ni se ha generado consumo. Antes de cualquier prueba real, confirmar las condiciones de facturación y obtener autorización explícita.

Las fases 6 y 7 quedan fuera de este alcance. No se ha modificado ni desplegado la app Base44 de producción y CloudNode permanece intacto.
