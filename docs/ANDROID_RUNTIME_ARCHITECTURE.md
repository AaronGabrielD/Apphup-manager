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
- Genymotion publica un reproductor JavaScript WebRTC de código abierto para integrar instancias SaaS o PaaS en una página propia: https://github.com/Genymobile/genymotion-device-web-player
- El reproductor puede presentar la pantalla del dispositivo e interactuar con él; el flujo SaaS requiere generar una credencial de acceso acotada a la instancia.
- Existe flujo de guardado manual de una instancia como receta/imagen personalizada mediante el CLI oficial.

Límites:
- El API REST crea instancias desechables. Al detenerlas se destruyen y las modificaciones se pierden salvo que se guarden mediante el flujo de recetas.
- La documentación pública describe el guardado mediante el CLI `gmsaas`, no como una operación REST equivalente en el flujo inspeccionado. Un servicio backend/worker que ejecute el CLI puede ser necesario para el guardado automático; esto debe confirmarse en la prueba técnica.
- El precio Pay-As-You-Go publicado es US$0,06 por minuto de dispositivo activo; requiere método de pago. No es una opción de uso gratuito continuo.
- La prueba individual publicada ofrece 60 minutos y hasta dos dispositivos simultáneos, mediante solicitud previa.
- Aunque el reproductor oficial existe, falta ejecutar una prueba de extremo a extremo con un dispositivo real y credenciales válidas.

### Alternativa autogestionada

Un runtime Android autogestionado puede reducir el coste por minuto del proveedor, pero no es infraestructura gratuita: requiere máquina Linux compatible con virtualización, almacenamiento, red, administración, seguridad y disponibilidad. Solo debe estudiarse si existe hardware/servidor propio disponible. No se asume que el entorno actual del usuario lo tenga.

## 5. Decisión provisional

**Candidato principal para el primer PoC: Genymotion SaaS + device-web-player.** La documentación confirma API SaaS, instalación de APK, ADB y reproductor WebRTC propio. No se declara seleccionado para producción hasta validar una sesión real y su persistencia. Appetize permanece como alternativa de comparación, pero su Free limita sesión a 3 minutos y no deja claras en la tabla pública las prestaciones de embed/API incluidas. Primero se implementa el contrato neutral y se verifica el flujo real con una prueba técnica:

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
- Guardar una copia válida.
- Terminar el dispositivo.
- Crear/reiniciar otro dispositivo y restaurar la copia.
- Abrir la app y verificar el dato restaurado.
- Documentar límites, errores y coste de este proceso.

Hasta completar estas pruebas no se marcarán las fases 4 o 5 como terminadas.

---

## 10. Actualización de implementación (30 de diciembre de 2026)

La implementación en la rama `feature/runtime-core` es parcial. El estado real debe leerse junto con [PERSISTENCE_IMPLEMENTATION.md](./PERSISTENCE_IMPLEMENTATION.md).

### Corrección importante sobre el guardado Genymotion

La API HTTP pública documenta instancias desechables: se inician desde una receta y al detenerse se destruyen, perdiéndose los cambios de la sesión. No hay que tratar la API REST de start/stop como un mecanismo de persistencia.

El guardado documentado es el CLI `gmsaas instances saveas <instance_uuid> --osimage-name <image_name> --recipe-name <recipe_name>`. El comando detiene la instancia y crea una imagen y una receta personalizada. El adaptador actual exige verificar el UUID de la instancia, nombres de receta/imagen y una única coincidencia en `GET /v3/recipes/` antes de marcar el respaldo como listo. Referencias: [API HTTP SaaS](https://developer.genymotion.com/saas/) y [comandos gmsaas](https://docs.genymotion.com/tools/saas/gmsaas/gmsaas_commands/).

### Qué está implementado en el repositorio

- Entidades de sesión y respaldo con `owner_id`; lectura limitada al propietario y escritura permitida solo para el rol de servicio/admin.
- Ciclo de vida de backup con estados `saving`, `ready` y `failed`.
- Verificación de hash SHA-256/tamaño para exportaciones de aplicación y verificación de UUID/nombre para recetas del proveedor.
- Servicio de orquestación de guardado/restauración con stores y proveedor inyectados.
- Adaptador `gmsaas saveas` y pequeño runner local bajo `tools/genymotion-backup-runner`, restringido a un único comando y argumentos controlados.
- Server functions autenticadas para consultar el historial del propietario y descubrir capacidades.
- Panel de historial de respaldos en la pantalla de gestión de aplicaciones Android.

### Lo que continúa sin verificar

No hay token de Genymotion, runner instalado/ejecutándose ni APK de prueba. El servidor aún informa que la capacidad de guardar/restaurar no está disponible hasta configurar la conexión externa. Tampoco se ha probado que el estado privado de una app concreta sobreviva a un ciclo real de saveas y restore. Google Drive no está conectado. No se ha aplicado ningún esquema a la app desplegada y no se ha publicado nada.

Los tests son código escrito; no se deben describir como aprobados hasta que GitHub Actions termine correctamente. No se declara la fase 5 terminada de extremo a extremo hasta completar la lista de aceptación en [PERSISTENCE_IMPLEMENTATION.md](./PERSISTENCE_IMPLEMENTATION.md).
