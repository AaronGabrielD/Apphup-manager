# Implementación de persistencia Android — fase 5

**Fecha de revisión:** 1 de enero de 2027
**Estado:** componentes de persistencia y política de autorización probados (113/113 tests); conexión de acciones servidoras y validación con Genymotion real aún pendientes.

## Qué significa conservar datos

El APK es el instalador. Los datos creados dentro de Android (preferencias, bases de datos privadas, sesiones, documentos) son otro artefacto. Guardar el APK en la biblioteca privada de AppHub no conserva esos datos.

Android protege el directorio privado de cada aplicación. AppHub no debe suponer que puede copiar `/data/data/<package>` directamente desde una VM no rooteada. La app probada debe ofrecer una exportación/importación propia para archivos compatibles, o el proveedor debe garantizar una imagen de dispositivo que preserve esos datos.

## Estado implementado en el repositorio

| Componente | Estado de código | Límite de verificación |
|---|---|---|
| Modelo `AndroidRuntimeBackup` | Implementado: propietario, aplicación, versión, sesión, tipo, receta, archivo, hash, tamaño y estado. | No aplicado a la app Base44 desplegada. |
| RLS de respaldos/sesiones | Lectura por `owner_id`; escrituras solo con rol admin/servicio. | Aplicado en la app Base44 de pruebas y revisado por lectura de esquemas; no aplicado a producción. |
| `backup-lifecycle.js` | Implementado: saving/ready/failed, SHA-256, tamaño, referencia de receta, checks de propietario/aplicación/paquete. | Cubierto por la suite CI aprobada. |
| `runtime-persistence-service.js` | Implementado: metadatos de versión/paquete canónicos, reserva previa de guardado, registro seguro de errores, restauración desde receta y reserva positiva de minutos; intenta detener VM huérfana si falla la escritura. | Pruebas unitarias y de integración simulada; todavía no está conectado a una acción servidora de producción. |
| Adaptador `gmsaas` | Implementado: argv sin shell, timeout, verificación de UUID/receta/imagen y búsqueda de receta única por API. | No probado con cuenta Genymotion real. |
| Bridge REST + runner HTTPS | Implementado en `genymotion-persistence-bridge.server.js`; conecta cliente Genymotion, runner y adaptador de snapshots. | Requiere los tres secretos del entorno servidor y runner levantado. |
| Stores Base44 | Implementado: `base44-runtime-stores.server.js` y `base44-runtime-persistence.server.js`; lecturas de historial y escrituras ligadas a `owner_id`. | Suite automatizada con entidades simuladas; esquemas/RLS verificados en la app Base44 de pruebas. Falta probar operaciones reales con Genymotion. |
| Runner local | Implementado bajo `tools/genymotion-backup-runner`; token Bearer, localhost, sin CORS, operación única, payload limitado y sin comandos arbitrarios. | No instalado ni conectado mediante túnel. |
| Prueba integrada de persistencia | Implementada en `tests/runtime/runtime-persistence-integration.test.js`: recorre stores, servicio, runner HTTPS simulado, verificación REST de receta y restauración a nueva sesión. | Respuestas externas simuladas; no crea VM ni demuestra que datos privados sobrevivan. |
| Historial en UI | Implementado como consulta autenticada y panel solo lectura para el propietario. | Visible en la vista previa de la app Base44 de pruebas; no publicado. |
| Autorización de restauración | `runtime-action-policy.js` + `runtime-action-service.js`: precio y gasto calculados en servidor, duración limitada, concurrencia y presupuesto mensual; falla cerrado si falta historial o configuración. | Unit tests; aún no conectado a `server-fns.js` porque no hay secretos configurados en el entorno de pruebas. |
| Exportación propia de la aplicación | Validación de metadatos (URI privada, tamaño y SHA-256) implementada. | Falta un flujo real de export/import específico de la APK. |
| Google Drive | No integrado. | No hay OAuth ni conexión de Drive configurada. |

## Genymotion: por qué el guardado usa CLI

La documentación oficial de la API REST define las instancias como desechables: se recrean desde una receta y al detenerlas se destruyen los cambios realizados durante la sesión. La ruta REST de inicio y parada no sirve por sí sola para persistir el estado.

Genymotion documenta el comando `gmsaas instances saveas <instance_uuid> --osimage-name <image_name> --recipe-name <recipe_name>`. El comando detiene la instancia para guardarla y crea una receta e imagen propias. En JSON devuelve `instance_uuid`, `recipe_name`, `osimage_name` y `exit_code`. AppHub verifica esos campos y después consulta `/v3/recipes/`; solo marca la copia lista cuando encuentra una única receta con el nombre exacto y un UUID válido.

Fuentes oficiales:
- API REST SaaS: https://developer.genymotion.com/saas/
- `gmsaas instances saveas`: https://docs.genymotion.com/tools/saas/gmsaas/gmsaas_commands/
- Instalación, autenticación y `gmsaas doctor`: https://docs.genymotion.com/tools/saas/gmsaas/

## Componentes y flujo

```text
Panel Android del propietario
  └── server-fns.js (requireUser + valida propiedad)
        ├── Historial: filtra por owner_id + application_id
        └── Capacidades: deshabilita guardar/restaurar si no hay runner

Servicio de persistencia (server-only)
  ├── AndroidRuntimeSession / AndroidRuntimeBackup
  ├── backup-lifecycle.js
  ├── Genymotion SaaS API (listar recetas / iniciar / parar)
  └── snapshotAdapter
        └── HTTPS → ejecutor local → gmsaas instances saveas
```

1. El servidor autentica al propietario y comprueba la sesión Android que le pertenece.
2. Crea una copia en estado `saving` y cambia la sesión a `stopping` antes de llamar al proveedor. Es una protección de doble envío secuencial, no un bloqueo distribuido: Base44 no ofrece compare-and-swap en esta implementación.
3. El adaptador local ejecuta solo `gmsaas instances saveas` mediante una lista de argumentos fija, sin intérprete de comandos.
4. El resultado debe informar la misma instancia, el nombre exacto de receta/imagen y `exit_code = 0`.
5. El servidor busca la receta exacta a través de la API. Cero o más de una coincidencia significa que no se marca como restaurable.
6. Cuando la receta se verifica, registra UUID/nombre/imagen, marca la copia `ready` y marca la sesión `stopped` porque Genymotion detuvo la instancia.
7. Si saveas falla con resultado incierto, la copia queda `failed` y la sesión permanece `stopping` para impedir un reintento ciego. Si el adaptador confirma que la VM sí se detuvo pero la consulta de receta falló, la sesión queda `stopped` y el respaldo no es restaurable. En ambos casos se necesita reconciliar el estado antes de repetir la operación.
8. Para restaurar, la capa de persistencia crea primero un nuevo registro `AndroidRuntimeSession`, inicia una instancia desechable nueva a partir de la receta verificada y guarda su UUID en estado `provisioning`. Si la escritura del UUID falla, intenta detener la VM para no dejar una instancia huérfana. El dato de prueba de la APK tiene que comprobarse de nuevo dentro de ese dispositivo.

## Runner local

El ejecutor se aloja en el PC del propietario, no requiere un VPS de pago. Necesita Node.js 22, Python 3.10+, Android SDK y `gmsaas` configurado. El README dentro de `tools/genymotion-backup-runner` contiene los pasos para PowerShell y un túnel HTTPS. El proceso local solo escucha en `127.0.0.1`; el túnel expone el servicio a HTTPS y la ruta exige un secreto AppHub distinto del token Genymotion.

El mismo usuario de Genymotion debe ser propietario de la instancia y de la receta creada. No está preparado todavía para separar las credenciales de varias personas; la expansión multiusuario sigue fuera de alcance en esta fase.

## Secretos que faltan para la conexión

Cuando el propietario decida habilitar esta conexión, los siguientes valores deberán configurarse únicamente en el panel de secretos del entorno servidor Base44:

- `GENYMOTION_API_TOKEN`: token privado para la API REST y la lista de recetas.
- `GENYMOTION_BACKUP_RUNNER_URL`: URL HTTPS del túnel privado al runner local.
- `GENYMOTION_BACKUP_RUNNER_TOKEN`: secreto Bearer compartido entre backend y runner local.

No se deben añadir al repositorio, a archivos `.env` versionados, a variables `VITE_*`, al navegador ni a mensajes del chat. El código de servidor actual no lee esos secretos ni intenta iniciar sesiones; la consulta de capacidades comunica que el runner aún no está configurado.


## Endurecimiento y pruebas añadidas — 31 de diciembre de 2026

- El servicio toma `version_id` y `package_name` de la sesión guardada; los datos del cliente solo pueden servir como comprobación de consistencia.
- La restauración toma paquete y versión desde el respaldo propietario y listo; exige una reserva de minutos estrictamente positiva antes de crear otra instancia.
- Si el resultado del proveedor es ambiguo, la sesión se mantiene en `stopping`; el servicio no asume que la VM sigue activa ni permite repetir el guardado como si nada hubiera ocurrido.
- La política de coste exige tarifa por minuto y gasto mensual previo confiables. El límite se calcula sobre `gasto del mes + coste estimado`, no solo sobre el coste individual de la nueva sesión. La ausencia de cualquiera de esos datos bloquea el inicio.
- El inspector calcula CRC-32/ISO-HDLC localmente para validar la entrada ZIP; no importa un export inexistente de `fflate`.
- La integración simulada cubre guardado → `gmsaas saveas` delegado → verificación REST de receta → creación de una nueva sesión a partir de esa receta. Los tests verifican que los tokens no se guarden en el registro de respaldo.
- El comando de tests ejecuta archivos `*.test.js` explícitos; la forma anterior pasaba directorios a Node y no iniciaba la suite.

**Límite importante:** la prueba integrada usa `fetch` y entidades simuladas. Valida la composición del software, no la cuenta SaaS, la VM real, la instalación de la APK ni la persistencia de datos privados de Android.

## Limitaciones abiertas

- No hay prueba en una cuenta real de Genymotion. El plan de prueba y el precio/consumo deben confirmarse en la cuenta antes de iniciar dispositivos.
- No hay APK real de prueba ni dato de usuario probado tras un ciclo de guardado/restauración.
- No hay prueba de que cada tipo de aplicación conserve su estado privado usando una receta/imagen de Genymotion. La verificación debe hacerse con un dato creado dentro de la APK, cerrar la instancia, restaurar una instancia nueva y leer ese dato.
- `application_export` aún no genera ni importa un backup de datos automáticamente. Solo exige metadatos de archivo privado, tamaño y hash cuando un exportador real se conecte.
- Google Drive no está conectado ni configurado.
- La app Base44 de pruebas ejecuta actualmente 113/113 pruebas, ESLint y build correctamente. La copia local BCD también pasa 113/113 pruebas con Node.js; el `npm install` local quedó lento/incompleto, por lo que ESLint/build se han verificado en Base44.
- GitHub Actions sigue reflejando el head anterior de 97/97 pruebas; los cambios más recientes aún no están en el PR y necesitan CI nuevo después de sincronizarlos.
- Los esquemas de `AndroidRuntimeSession` y `AndroidRuntimeBackup` y sus reglas RLS están aplicados en la app Base44 de pruebas. No se ha cambiado ni publicado la app Base44 original.

## Qué falta para declarar la fase 5 completada de extremo a extremo

- [ ] Configurar Genymotion y runner local sin exponer tokens.
- [x] Aplicar y revisar las entidades/RLS en la app Base44 de pruebas, no producción.
- [ ] Conectar `runtime-action-service.js` a acciones servidoras autenticadas; `server-fns.js` aún ofrece historial y consulta de capacidades.
- [ ] Configurar secretos en el entorno de prueba y conectar el runner local mediante HTTPS. No poner tokens en GitHub ni en el navegador.
- [ ] Crear una sesión con una APK real y un dato persistente de prueba.
- [ ] Guardar la receta, confirmar la sesión detenida y ver el respaldo `ready` en el historial.
- [ ] Crear una nueva instancia desde esa receta y comprobar el dato dentro de la app.
- [ ] Probar al menos un caso de error y confirmar que no se reporta una copia restaurable.
- [ ] Obtener CI verde en GitHub Actions para el commit actualizado.

**Conclusión:** la política de autorización y el servicio de acciones están implementados y probados; el servicio evita confiar en valores de coste enviados por el cliente. La fase 5 aún no puede declararse oficialmente terminada: las funciones de servidor no están conectadas, el entorno externo no está configurado y falta la prueba real de guardado/restauración que demuestre que un dato privado de la APK sobrevive en una instancia nueva.

## Política de autorización de runtime (preparada, pendiente de conexión)

`src/lib/runtime/persistence/runtime-action-policy.js` contiene la política server-side para habilitar restauraciones únicamente cuando se cumplan todas estas condiciones:

- Están presentes los secretos del proveedor y del runner, y la URL del runner usa HTTPS.
- Se define `GENYMOTION_PRICE_PER_MINUTE_CENTS` en céntimos por minuto.
- El uso pagado sigue deshabilitado por defecto; solo se habilita con `RUNTIME_PAID_USAGE_ENABLED=true`.
- Existe un presupuesto mensual positivo en `RUNTIME_MONTHLY_BUDGET_CENTS`.
- La reserva respeta cinco minutos máximos por sesión, una sesión concurrente y treinta minutos mensuales.
- El historial del propietario puede leerse y contabilizarse sin registros malformados ni truncamiento.

La política calcula el coste en servidor y falla de forma cerrada cuando no puede verificar el precio, el presupuesto o el historial. El navegador no proporciona precio, gasto acumulado ni recuento de sesiones.

**Estado:** helper y wrapper de acciones con pruebas unitarias implementados. El wrapper calcula la reserva de uso desde el historial ligado al propietario; sin configuración de proveedor bloquea la restauración. A fecha de esta revisión, la lista de secretos de la app de pruebas está vacía. Antes de escribir el adaptador servidor que lee secretos hay que configurarlos en Dashboard → Secrets. No guardar secretos en Git, en variables `VITE_*` ni en el navegador.

Variables que el futuro adaptador necesita:

- `GENYMOTION_API_TOKEN`
- `GENYMOTION_BACKUP_RUNNER_URL` (URL HTTPS pública del túnel hacia el runner)
- `GENYMOTION_BACKUP_RUNNER_TOKEN` (mínimo 32 caracteres, debe coincidir con `APPHUB_RUNNER_TOKEN` en el equipo)
- `GENYMOTION_PRICE_PER_MINUTE_CENTS`
- `RUNTIME_MONTHLY_BUDGET_CENTS`
- `RUNTIME_PAID_USAGE_ENABLED` (mantener `false` hasta autorizar explícitamente el gasto)

No se inicia ninguna VM durante configuración o pruebas unitarias.