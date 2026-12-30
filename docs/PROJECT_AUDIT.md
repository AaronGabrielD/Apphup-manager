# Auditoría técnica inicial de AppHub Manager

**Fecha:** 30 de diciembre de 2026  
**Repositorio:** https://github.com/AaronGabrielD/Apphup-manager  
**Rama de trabajo:** `develop`  
**Instantánea original:** `f8a19eb59a33f581944500b734a3e77b45066c68`  
**Alcance:** fases 0–5. Las fases 6 (multiusuario ampliado) y 7 (iOS) quedan aplazadas, según la decisión del propietario.

## 1. Criterio de verificación

- **Verificado en el repositorio:** presencia y contenido comprobados en archivos versionados.
- **No verificado:** existe código para la función, pero no hay evidencia de una prueba de extremo a extremo.
- **Defecto/riesgo confirmado por inspección:** el flujo o la regla escrita presenta una debilidad observable; debe reproducirse y corregirse antes de considerarla resuelta.

La inspección estática no demuestra que un flujo funcione en producción. No se declara como probada ninguna carga real, instalación, ejecución Android, sincronización externa o restauración de datos.

## 2. Inventario actual

| Área | Evidencia | Estado |
|---|---|---|
| Aplicación web | TanStack Start, React 19, Vite y Cloudflare Worker en `package.json`, `vite.config.js`, `wrangler.jsonc` | Código presente; build pendiente de CI |
| Autenticación | Rutas y componentes bajo `src/routes/*auth*` y `src/components/auth/`; cliente en `src/lib/AuthContext.jsx` | Código presente; flujos reales no probados |
| Catálogo y gestión de apps | `src/routes/_site/*`, `src/routes/_authed/*`, `src/components/NewAppDialog.jsx` | Código presente; no probado end-to-end |
| Versiones y archivos | `src/components/VersionDialog.jsx`, `src/components/VersionRow.jsx`, `src/components/PublicVersionRow.jsx` | Carga privada y enlaces firmados codificados; no probados |
| Espacios y miembros | `Workspace.jsonc`, `Membership.jsonc`, `src/routes/_authed/workspaces*` | Código presente; integridad de operaciones no probada |
| Datos | Entidades bajo `base44/entities/` | Esquemas presentes; persistencia depende de Base44 |
| Backend propio | No se encontró `src/lib/server-fns.js` ni rutas `src/routes/api/*` en el árbol inicial | No implementado en la instantánea |
| Ejecución Android remota | No hay módulo/proveedor de emulador, sesiones, instalación/arranque remoto, streaming de pantalla ni entrada táctil | No implementado |
| Estado persistente de Android | No hay almacenamiento de sesión Android, snapshot, backup o restore | No implementado |
| Google Drive | No hay cliente/código de integración Drive ni configuración de conexión en el repositorio | No implementado |
| Pruebas automatizadas | No se identificó script `test` ni archivos de pruebas en la instantánea | No implementadas |
| Lockfile | No aparece `package-lock.json`, `pnpm-lock.yaml` ni `yarn.lock` en la instantánea | Instalación no reproducible |

## 3. Qué hace actualmente el flujo de archivos

En `VersionDialog.jsx`:

1. La interfaz recibe un archivo con extensión `.apk`, `.aab` o `.ipa` según plataforma.
2. `validateBuildFile` en `src/lib/appHelpers.js` comprueba extensión y tamaño de hasta 150 MB en el navegador.
3. El archivo se envía mediante `base44.integrations.Core.UploadPrivateFile`.
4. La respuesta `file_uri`, nombre y tamaño se guardan en un registro `Version`.
5. `VersionRow.jsx` y `PublicVersionRow.jsx` solicitan un enlace firmado con expiración de 600 segundos para descargar el archivo.

Esto es un gestor de builds/distribución. La validación mostrada es del lado cliente y por extensión; no inspecciona el formato binario, no extrae package name/versionCode/SDK, no realiza análisis de seguridad y no transforma AAB a APK. No se ha probado que el proveedor acepte el tamaño máximo declarado ni que los enlaces resultantes descarguen correctamente.

## 4. Riesgos de seguridad e integridad

### P0 — Reglas de autorización demasiado amplias

- `Application.jsonc`: la regla de actualización permite a cualquier email presente en `data.editors` actualizar el documento completo. El esquema no restringe campos sensibles como `owner_email`, `members`, `editors` o `visibility`.
- `Version.jsonc`: la regla de actualización permite a un editor modificar el registro completo. Entre otros campos, puede afectar `status`, `file_uri`, `app_members` y `app_visibility`.
- `Version.jsonc`: la regla de creación solo comprueba `created_by_id`; no verifica en el propio servidor que `application_id` corresponda a una aplicación que el usuario pueda administrar.

La interfaz oculta ciertas acciones a los editores, pero los controles visuales no sustituyen autorización en el servidor. Es necesario reproducir estos casos con dos usuarios de prueba y mover la validación de las operaciones sensibles a funciones servidoras que comprueben identidad, propiedad y relación con la aplicación.

### P1 — Escrituras encadenadas no atómicas

- `GrantAccessDialog.jsx` crea primero `InstallationAccess` y después actualiza la aplicación y sus versiones.
- `InviteMemberDialog.jsx` crea `Membership` y luego actualiza espacio y aplicaciones en operaciones concurrentes.
- `VersionDialog.jsx` sube el archivo antes de crear el registro de versión.

Si una de las operaciones posteriores falla, pueden quedar permisos, metadatos o archivos huérfanos. Las operaciones necesitan un backend orquestador, estados intermedios y compensación/reintentos.

### P1 — Autorización basada en copias de emails

Los permisos de aplicación se copian como arrays de emails en `Application` y en cada `Version` (`members`, `editors`, `app_members`, `app_editors`). Esto puede desincronizar registros, complica revocaciones y no constituye por sí solo un modelo de permisos relacional robusto.

### P2 — Validación de APK/AAB

La comprobación es solo cliente y por extensión/tamaño. La aceptación de AAB no significa que sea instalable directamente en un emulador Android. El flujo de runtime deberá aceptar APK instalable o tener una conversión AAB→APK explícita y comprobada.

## 5. Arquitectura existente y límites

- Frontend: TanStack Start/React.
- Datos y autenticación: SDK de Base44, con entidades definidas en `base44/entities/`.
- Archivos: integraciones de almacenamiento privado/público de Base44.
- Despliegue configurado: Cloudflare Worker a través del proyecto Base44.
- No hay un backend de runtime independiente ni una abstracción de proveedor.
- No se ha configurado Google Drive en código ni se ha probado un conector por usuario.

El proyecto no trae un proveedor Android integrado. La ejecución remota requiere infraestructura Android real o virtual, un servicio capaz de instalar/arrancar APK y emitir una pantalla controlable, y un canal de interacción navegador-dispositivo. No se debe simular el teléfono en el frontend ni declarar esa fase terminada con un mock.

## 6. Bloqueos de validación actuales

- El entorno de trabajo no puede resolver `github.com`, por lo que no se pudo clonar el repositorio ni instalar dependencias localmente.
- Se añadió un workflow de GitHub Actions para ejecutar `npm install`, `npm run lint` y `npm run build`. Su resultado debe consultarse antes de declarar validada la base.
- No hay lockfile. Debe generarse y revisarse en un entorno con acceso a npm; no se inventará manualmente.
- No se han hecho cambios en la aplicación desplegada ni en el proyecto Base44. El trabajo de código se realiza sobre este repositorio.

## 7. Prioridades antes de cerrar las fases 0–5

1. Obtener resultado reproducible de lint/build y establecer pruebas.
2. Definir arquitectura de runtime Android y evaluar proveedores, compatibilidad, restricciones y coste real.
3. Corregir autorización del lado servidor antes de introducir operaciones privilegiadas.
4. Crear un núcleo de runtime con interfaz de proveedor, estado de sesión, errores y pruebas independientes del proveedor.
5. Implementar y validar la biblioteca APK: inspección de paquete, almacenamiento, recuperación, versiones y límites seguros.
6. Integrar un proveedor Android real y comprobar instalación, arranque, transmisión e interacción en navegador con un APK real.
7. Diseñar almacenamiento persistente ligado a usuario/dispositivo y probar backup/restore tras cerrar y reabrir una sesión.

## 8. Regla para declarar una fase terminada

Una fase solo se marca **completada** cuando su criterio de salida se demuestra mediante pruebas reproducibles. Código escrito, UI visible, mocks, respuestas simuladas o una compilación aislada no demuestran ejecución Android ni restauración de estado.
