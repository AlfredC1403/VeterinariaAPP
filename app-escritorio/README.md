# App de escritorio

Aplicación de ventas e inventario para Windows. Se instala en la computadora de cada sucursal, guarda sus datos en SQLite y funciona sin internet. La pantalla no carga nada de fuera de la aplicación.

## Stack

| Capa              | Tecnología                                             | Versión |
| ----------------- | ------------------------------------------------------ | ------- |
| Aplicación        | Electron                                               | 45.3.2  |
| Proceso principal | Node.js con módulos ES                                 | 22      |
| Base de datos     | SQLite en modo WAL, con `better-sqlite3`               | 13.2.0  |
| Interfaz          | HTML, CSS y JavaScript con módulos ES, sin compilación |         |
| Pruebas           | `node:test` y Playwright en modo Electron              | 1.63.0  |

## Requisitos

- Node.js 22
- En Linux, para las pruebas de punta a punta sin pantalla: `xvfb-run`

## Configuración

| Variable             | Qué es                                                                                                         | Ejemplo              | Obligatoria |
| -------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------- | ----------- |
| `VETCASTRO_DATA_DIR` | Carpeta de la base de datos. Sin ella, la app usa `datos` dentro de la carpeta de datos del usuario de Windows | `C:\datos-de-prueba` | No          |

## Ejecución

```bash
npm install
npm start
```

## Comandos disponibles

| Comando            | Qué hace                                                           |
| ------------------ | ------------------------------------------------------------------ |
| `npm start`        | Abre la aplicación                                                 |
| `npm run lint`     | Revisa el código con ESLint y el formato con Prettier              |
| `npm run format`   | Corrige el formato con Prettier                                    |
| `npm test`         | Pruebas unitarias y de integración                                 |
| `npm run coverage` | Pruebas con cobertura; falla si baja del 80 %                      |
| `npm run test:e2e` | Pruebas de punta a punta. En Linux: `xvfb-run -a npm run test:e2e` |

## Estructura

```text
src/main/        proceso principal: ventana, base de datos y funciones que pide la pantalla
src/main/db/     apertura de la base y migraciones numeradas (migrations/NNN_nombre.sql)
src/preload/     puente entre la pantalla y el proceso principal
src/renderer/    pantalla: HTML, CSS (tokens.css tiene todos los colores y medidas), JavaScript, fuentes e imágenes
test/            pruebas unitarias, de integración y de punta a punta
```

Cada cambio a la base va en una migración nueva. Una migración ya aplicada no se edita: la app no abre si su contenido cambió.

La app guarda copias de la base en la carpeta `copias`, junto a la carpeta de datos (con `VETCASTRO_DATA_DIR=C:\prueba\datos`, en `C:\prueba\copias-datos`):

| Archivo                  | Cuándo se crea                                                           |
| ------------------------ | ------------------------------------------------------------------------ |
| `copia-diaria.db`        | Al abrir la app y cada hora, si todavía no hay copia del día en Honduras |
| `antes-de-actualizar.db` | Al abrir una versión con migraciones nuevas, antes de aplicarlas         |

Cada copia nueva se comprueba con `integrity_check` antes de reemplazar a la anterior. Si la comprobación falla, la anterior queda igual y el error va a `error_log`, una vez por día. La fecha de modificación de `copia-diaria.db` es la fecha de la copia: con ella la app sabe si ya hay copia del día.
