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
| Empaquetado       | `electron-builder`, instalador NSIS                    | 26.18.1 |

## Requisitos

- Node.js 22
- En Linux, para las pruebas de punta a punta sin pantalla: `xvfb-run`

## Configuración

| Variable                  | Qué es                                                                                                                                                                                                                      | Ejemplo                            | Obligatoria |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----------- |
| `VETCASTRO_DATA_DIR`      | Carpeta de la base de datos. Sin ella, la app usa `datos` dentro de la carpeta de datos del usuario de Windows. No puede estar dentro de la carpeta del programa, porque el instalador la borra al actualizar o desinstalar | `C:\datos-de-prueba`               | No          |
| `VETCASTRO_IDLE_MINUTES`  | Minutos sin uso antes de cerrar la sesión. Sin ella, 15. La usan las pruebas de punta a punta                                                                                                                               | `0.05`                             | No          |
| `VETCASTRO_TEST_PRINTERS` | Carpeta de las impresoras de prueba. Con ella, la app ve dos impresoras falsas y la de prueba deja cada ticket ahí como texto. La usan las pruebas de punta a punta                                                         | `C:\prueba\tickets`                | No          |
| `VETCASTRO_APP_EXE`       | Ejecutable que abre `npm run test:packaged`. Sin ella, el de `dist\win-unpacked` o `dist/linux-unpacked`                                                                                                                    | `C:\prueba\Veterinaria Castro.exe` | No          |

## Ejecución

```bash
npm install
npm start
```

## Comandos disponibles

| Comando            | Qué hace                                                           |
| ------------------ | ------------------------------------------------------------------ |
| `npm run lint`     | Revisa el código con ESLint y el formato con Prettier              |
| `npm run format`   | Corrige el formato con Prettier                                    |
| `npm test`         | Pruebas unitarias y de integración                                 |
| `npm run coverage` | Pruebas con cobertura; falla si baja del 80 %                      |
| `npm run test:e2e` | Pruebas de punta a punta. En Linux: `xvfb-run -a npm run test:e2e` |

## Instalador

Para armar el instalador de Windows, probar el programa sin instalarlo y probar la instalación, ejecuta en Windows:

```powershell
npm run dist
npm run test:packaged
npm run test:installer
```

El instalador queda en `dist\veterinaria-castro-<versión>-instalador.exe` y el programa sin instalar en `dist\win-unpacked`. La primera vez, `electron-builder` descarga las herramientas de NSIS. `npm run test:installer` instala de verdad en el usuario de Windows que lo ejecuta y necesita el historial de git completo: úsalo en una máquina de pruebas sin la aplicación instalada. La lógica propia del instalador está en `build/installer.nsh`.

La instalación y la actualización en una sucursal están en [`docs/instalacion-app-escritorio.md`](../docs/instalacion-app-escritorio.md).

En Linux no se arma el instalador. Para armar el programa en `dist/linux-unpacked` y probarlo, ejecuta:

```bash
npm run dist:dir
xvfb-run -a npm run test:packaged
```

## Estructura

```text
src/main/        proceso principal: ventana, base de datos y funciones que pide la pantalla
src/main/db/     apertura de la base y migraciones (migrations/NNN_nombre.sql). La app no abre si se edita una ya aplicada
src/preload/     puente entre la pantalla y el proceso principal
src/renderer/    pantalla: HTML, CSS (tokens.css tiene todos los colores y medidas), JavaScript, fuentes e imágenes
test/            pruebas unitarias, de integración, de punta a punta y del programa empaquetado
herramientas/    respaldo en la nube y prueba de larga duración (guía en herramientas/prueba-larga/README.md)
```

La app guarda copias de la base en la carpeta `copias`, junto a la carpeta de datos. Con `VETCASTRO_DATA_DIR`, la carpeta se llama `copias-<nombre de la carpeta de datos>`. Por ejemplo, con `C:\prueba\datos` las copias van a `C:\prueba\copias-datos`:

| Archivo                  | Cuándo se crea                                                           |
| ------------------------ | ------------------------------------------------------------------------ |
| `copia-diaria.db`        | Al abrir la app y cada hora, si todavía no hay copia del día en Honduras |
| `antes-de-actualizar.db` | Al abrir una versión con migraciones nuevas, antes de aplicarlas         |

Cada copia nueva se comprueba con `integrity_check` antes de reemplazar a la anterior. Si la comprobación falla, la anterior queda igual y el error va a `error_log`, una vez por día. La app usa la fecha de modificación de `copia-diaria.db` para saber si ya hay copia del día.
