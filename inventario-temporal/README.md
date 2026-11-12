# Inventario temporal

Aplicación web para llevar el inventario de cada sucursal mientras se desarrolla el sistema completo. Cada sucursal tiene su propio catálogo de productos, con precio y costo. Registra entradas por lote con fecha de vencimiento, salidas que descuentan primero el lote que vence antes, y anulaciones con motivo. Avisa al sacar o recibir un lote vencido, muestra alertas de vencimiento y de existencia baja, guarda una auditoría de cada cambio y exporta inventario y movimientos a CSV.

## Stack

| Capa          | Tecnología                                             | Versión |
| ------------- | ------------------------------------------------------ | ------- |
| Servidor      | Node.js, sin framework (`node:http`)                   | 22      |
| Base de datos | PostgreSQL, driver `pg`                                | 16      |
| Interfaz      | HTML, CSS y JavaScript con módulos ES, sin compilación |         |
| Pruebas       | `node:test` y Playwright                               | 1.63    |

## Requisitos

- Node.js 22
- PostgreSQL 16, con un usuario que pueda crear bases de datos para las pruebas
- Chromium de Playwright (solo para las pruebas de punta a punta)

## Configuración

Copia `.env.example` a `.env` y rellena las variables:

| Variable               | Qué es                                                            | Ejemplo                                              | Obligatoria    |
| ---------------------- | ----------------------------------------------------------------- | ---------------------------------------------------- | -------------- |
| `DATABASE_URL`         | Conexión a PostgreSQL                                             | `postgres://usuario:clave@localhost:5432/inventario` | Sí             |
| `PORT`                 | Puerto del servidor                                               | `3000`                                               | No (3000)      |
| `HOST`                 | Interfaz en la que escucha                                        | `127.0.0.1`                                          | No (127.0.0.1) |
| `SECURE_COOKIES`       | Cookie de sesión solo por HTTPS. En desarrollo sin HTTPS, `false` | `true`                                               | No (true)      |
| `SESSION_IDLE_MINUTES` | Minutos sin uso antes de cerrar la sesión                         | `30`                                                 | No (30)        |
| `APP_TIME_ZONE`        | Zona horaria de las sucursales                                    | `America/Tegucigalpa`                                | No             |
| `TEST_DATABASE_URL`    | Conexión con permiso para crear bases, usada por las pruebas      | `postgres://postgres@localhost:5432/postgres`        | Solo pruebas   |

## Ejecución

```bash
npm install
node --env-file=.env src/cli.js create-superadmin <usuario> "<Nombre completo>"
node --env-file=.env src/cli.js create-branch "Principal"
node --env-file=.env src/cli.js create-branch "Culuco"
node --env-file=.env src/cli.js create-branch "El Carbón"
npm run dev
```

Escucha en `http://localhost:3000`. Las migraciones de `migrations/` se aplican al arrancar. La contraseña del superadmin se pide en la terminal, o se toma de la variable `ADMIN_PASSWORD` si está definida.

## Roles

| Rol           | Quién lo usa                  | Qué puede hacer                                                                                                                                                                                                                                                       |
| ------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cajero        | Una persona por sucursal      | Trabaja solo en su sucursal: entradas, salidas, productos, precios, anulaciones y CSV de esa sucursal.                                                                                                                                                                |
| Administrador | El dueño                      | Ve todas las sucursales. Crea y edita productos eligiendo la sucursal, registra entradas, salidas y anulaciones, y descarga los CSV. Agrega categorías y unidades de medida y ve Reportes, que pone las sucursales lado a lado. No ve la auditoría ni lleva sucursal. |
| Superadmin    | El programador que da soporte | Todo lo anterior en cualquier sucursal. Es el único que crea usuarios y sucursales y cambia las alertas.                                                                                                                                                              |

Los permisos están en `RULES`, en `public/js/shared/permissions.js`: el servidor los comprueba en cada ruta y la interfaz los usa para ocultar botones. El superadmin se crea desde la terminal con `create-superadmin`; los demás usuarios, desde **Administración**, **Usuarios**.

## Inicio de sesión

Después de 5 contraseñas equivocadas desde un equipo, el usuario queda bloqueado 15 minutos solo en ese equipo. El equipo es la IP que Nginx pasa en `X-Real-IP` (en IPv6, su bloque `/64`), así que los equipos de una misma red cuentan como uno. Si el usuario queda bloqueado en 3 equipos distintos en 24 horas, se bloquea en todos y se cierran sus sesiones. El superadmin lo desbloquea al cambiarle la contraseña; un superadmin bloqueado se desbloquea con `unblock-user`. Un usuario que no existe se bloquea igual que uno que existe, para no revelar qué usuarios hay.

## Diseño

Colores, tipografías y medidas están en `public/css/tokens.css`; ningún componente los escribe directo. Nunito se sirve desde `public/fonts/` con licencia SIL OFL 1.1, para que la app abra sin internet; los archivos woff2 salen del paquete `@fontsource/nunito@5.3.0`. Los iconos son trazos de Font Awesome Free 7.3.1 (licencia CC BY 4.0) copiados en `public/js/ui/icons.js`. El logo oficial de la veterinaria está en `public/img/logo.svg` (menú e inicio de sesión) y el icono de la pestaña en `public/favicon.svg`. Los dos se generan desde el JPG del cliente con `docs/marca/vectorizar.py`, y los PNG e ICO del icono para la aplicación de escritorio, en `docs/marca/icono-app/`, con `scripts/rasterizar-icono.mjs`. El proceso está en [../docs/marca/README.md](../docs/marca/README.md).

## Trabajo sin conexión

Las entradas y salidas registradas sin internet se guardan en IndexedDB del navegador y se suben solas al volver la conexión (al cargar la app, al iniciar sesión, al volver el internet y cada 30 segundos mientras haya pendientes). El service worker (`public/sw.js`) guarda los archivos de la app; el servidor le agrega la lista de archivos y una versión calculada con su contenido, así cada cambio publicado reemplaza la caché. Las llamadas a `/api/` nunca se guardan en esa caché. Un 502, 503 o 504 (nginx con la app detenida) cuenta como sin conexión: la app abre la copia guardada y encola las operaciones. Sin conexión, la sesión se cierra por inactividad en el navegador con los mismos minutos que en el servidor (`SESSION_IDLE_MINUTES`), y un cierre de sesión hecho sin conexión se envía al servidor antes de volver a usar la sesión.

El service worker solo funciona en `https://` o en `localhost`. Lo pendiente vive solo en el navegador de cada equipo: es una excepción a RD-31 registrada en [../docs/excepciones.md](../docs/excepciones.md).

## Comandos disponibles

| Comando            | Qué hace                                                    |
| ------------------ | ----------------------------------------------------------- |
| `npm run dev`      | Arranca con recarga al guardar, leyendo `.env`              |
| `npm start`        | Arranca para producción                                     |
| `npm test`         | Pruebas unitarias y de integración                          |
| `npm run test:e2e` | Pruebas de punta a punta en Chromium                        |
| `npm run coverage` | Pruebas con cobertura de la lógica de negocio (mínimo 80 %) |
| `npm run lint`     | ESLint y Prettier                                           |
| `npm run format`   | Formatea con Prettier                                       |

Comandos de terminal, con `node --env-file=.env src/cli.js <comando>`:

| Comando                                           | Qué hace                                                      |
| ------------------------------------------------- | ------------------------------------------------------------- |
| `migrate`                                         | Aplica las migraciones pendientes                             |
| `create-superadmin <usuario> "<Nombre completo>"` | Crea un superadmin; pide la contraseña o usa `ADMIN_PASSWORD` |
| `create-branch "<nombre>"`                        | Crea una sucursal                                             |
| `unblock-user <usuario>`                          | Quita el bloqueo de un usuario en todos los equipos           |

## Estructura del proyecto

```text
migrations/      Cambios de la base de datos, uno por archivo
src/domain/      Reglas de negocio sin base de datos (lotes, validación)
src/services/    Consultas y operaciones sobre la base de datos
src/app.js       Rutas de la API y archivos estáticos
public/js/shared Formatos, cantidades, dinero, permisos y la cola sin conexión; los usan el servidor y el navegador
public/js/offline Guardado en el navegador (IndexedDB) de la cola, el usuario y el catálogo
public/js/ui     Componentes propios: select, calendario, modal, paginación, menú lateral e iconos
public/fonts     Tipografía Nunito con su licencia
public/img       Logo de la veterinaria
public/js/views  Pantallas
public/sw.js     Service worker que guarda los archivos de la app para abrirla sin conexión
scripts/         Respaldo diario con prueba de restauración y generación del icono
deploy/          Servicios de systemd
```

## Despliegue

La guía de despliegue está en [../docs/despliegue-inventario-temporal.md](../docs/despliegue-inventario-temporal.md).
