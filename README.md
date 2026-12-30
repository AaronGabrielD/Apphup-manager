# AppHub Manager

AppHub Manager es el punto de partida para una plataforma web que organiza builds móviles y busca ofrecer ejecución Android remota desde el navegador.

## Estado honesto del proyecto

La instantánea actual proviene del proyecto previo de Base44. Contiene una aplicación TanStack Start/React para registrar apps, versiones, espacios, miembros y archivos privados. Esos flujos aún necesitan pruebas de extremo a extremo.

**La ejecución Android remota todavía no está operativa de extremo a extremo.** La rama de trabajo contiene el contrato de proveedor Genymotion, el componente Web Player, el validador de APK y la base del ciclo de persistencia, pero no existe una sesión Android real probada, ni instalación automática desde la biblioteca, ni prueba de restauración de datos de usuario. No confundas guardar un APK con ejecutarlo.

Consulta:
- [Auditoría técnica](docs/PROJECT_AUDIT.md)
- [Arquitectura Android remota](docs/ANDROID_RUNTIME_ARCHITECTURE.md)
- [Implementación de persistencia — fase 5](docs/PERSISTENCE_IMPLEMENTATION.md)

## Stack de la instantánea

- React 19 y TanStack Start
- Vite
- Cloudflare Workers runtime
- SDK y entidades de Base44
- JavaScript / JSX

## Requisitos para desarrollo local

- Node.js 22
- npm
- Dependencias instaladas desde `package.json`

Comandos:

```bash
npm install
npm run lint
npm test
npm run build
```

El workflow de GitHub Actions ejecuta las mismas validaciones al hacer push a `main`, `develop` o `feature/**`, y al abrir pull requests hacia `main` o `develop`.

## Estrategia de ramas

- `main`: instantánea base estable.
- `develop`: integración de cambios durante las fases 0–5.
- Ramas de trabajo: cambios concretos y acotados, integrados solo tras validar.

## Coste y credenciales

No se debe añadir ninguna clave privada, token, archivo `.env` ni credencial de proveedor al repositorio. Los servicios de emulación que cobran por minuto no se activarán automáticamente. Toda integración de proveedor requiere límites de uso y control de apagado.

## Alcance de este ciclo

Se trabajará hasta la fase 5 inclusive. Las fases 6 (ampliación multiusuario) y 7 (iOS) quedan aplazadas. La integración/publicación final en Base44 es una etapa posterior y no se realiza desde este repositorio sin autorización explícita.
