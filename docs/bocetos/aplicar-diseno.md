# Diseños de los bocetos

Los tres diseños comparten las pantallas (`src/screens/`), el marco (`src/main.js`), los controles propios de la web temporal (`inventario-temporal/public/js/ui/`) y sus estilos (`inventario-temporal/public/css/app.css`). Un diseño son estos archivos en `src/designs/<id>/`:

| Archivo      | Qué tiene                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `fonts.css`  | Las `@font-face` del diseño. Sin este archivo, el diseño usa las de la web temporal (Nunito)           |
| `tokens.css` | Colores, letras, radios, sombras y medidas, en claro y en oscuro (`:root[data-theme='dark']`)          |
| `frame.css`  | Lo que no sale de un token en `app.css` ni en `src/styles/`: forma del menú, del encabezado y tarjetas |

`build.mjs` arma cada HTML con estas capas, en este orden:

1. `inventario-temporal/public/css/tokens.css`, sin sus fuentes si el diseño tiene `fonts.css`.
2. `src/designs/<id>/fonts.css`, si existe.
3. `src/styles/tokens.css`: tokens de los bocetos que la web temporal no tiene, con los valores del diseño actual.
4. `src/designs/<id>/tokens.css`.
5. `inventario-temporal/public/css/app.css`.
6. `src/styles/frame.css` (marco), `src/styles/screens.css` y `src/styles/home.css` (pantallas de los bocetos).
7. `src/designs/<id>/frame.css`.

Ningún archivo fuera de los `tokens.css` lleva un color escrito directo (RD-15).

`src/designs/<id>/frame.css` usa las clases del marco de los bocetos (`nav-group`, `nav-badge`, `bell`, `collapse-button`, `new-sale`, `user-card`, `brand-text`) y va encima de `src/styles/frame.css`. Esas clases las crea `renderShell` en `src/main.js`.

## Diseño elegido

El cliente eligió Terracota con los colores del diseño Actual (decisión 14 de [`../06_plan_fases.md`](../06_plan_fases.md)). La app de escritorio ya lo tiene desde la versión 0.2.1: su `app-escritorio/src/renderer/css/tokens.css` es la referencia, no los archivos de este directorio.

| Qué                                                  | De dónde sale                                                                       |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Colores, en claro y en oscuro                        | Actual: la web temporal, `src/styles/tokens.css` y `src/designs/current/tokens.css` |
| Letras, tamaños, radios, sombras y medidas del marco | Terracota: `src/designs/terracotta/fonts.css` y `src/designs/terracotta/tokens.css` |
| Menú, encabezado, títulos, tablas, botones y modales | Terracota: `src/designs/terracotta/frame.css`, con los colores de Actual            |
| Recuadro Vendido hoy de Inicio                       | Actual: `.stat-tile.is-hero` de `src/styles/home.css` y los tokens `--stat-hero-*`  |
| Fondo                                                | Terracota: liso, sin las huellas del diseño Actual                                  |

Al portar una pantalla de `src/screens/` a la app:

1. Copia sus estilos de `src/styles/screens.css` o `src/styles/home.css`, y encima las reglas de esa pantalla que tenga `src/designs/terracotta/frame.css`.
2. No copies los valores de color de `src/designs/terracotta/tokens.css`: los colores ya están en el `tokens.css` de la app.
3. En Inicio, los recuadros del día van blancos con borde, como en Terracota, salvo Vendido hoy. Copia la regla `.dash-top .stat-tile` de `src/designs/terracotta/frame.css` como `.dash-top .stat-tile:not(.is-hero)`, y no copies `.dash-top .stat-tile.is-hero` ni `.stat-tile.is-hero .tile-icon`: Vendido hoy queda rojo en degradado, con el aro al fondo, como en `src/styles/home.css`.
4. Revisa la pantalla en claro y en oscuro a 1024 y 1440 px de ancho y mide el contraste de los textos (4.5:1 o más).

La prueba `app-escritorio/test/e2e/diseno.test.js` comprueba el marco y que los tokens del recuadro Vendido hoy siguen siendo los del diseño Actual.

## Pasar el diseño elegido a la web temporal

El diseño Actual es el de la web temporal: en claro no hay que cambiar nada. Para Terracota (`terracotta`) o Verde (`green`), elige uno de los dos caminos.

### Solo colores y letras

Cambia la paleta, las letras y los radios, y deja el marco de la web temporal como está.

1. Copia los valores del bloque `:root` de `docs/bocetos/src/designs/<id>/tokens.css` sobre los mismos nombres en `inventario-temporal/public/css/tokens.css`. Omite los nombres que `tokens.css` de la web temporal no tiene y el bloque `:root[data-theme='dark']`: la web temporal no tiene modo oscuro.

2. Reemplaza las `@font-face` de Nunito al inicio de `inventario-temporal/public/css/tokens.css` por las de `docs/bocetos/src/designs/<id>/fonts.css`. Copia los `.woff2` que nombran desde `docs/bocetos/node_modules/@fontsource/` a `inventario-temporal/public/fonts/` y cambia cada ruta a `/fonts/<archivo>.woff2`.

3. Ejecuta las pruebas de la web temporal:

   ```bash
   cd inventario-temporal
   npm test
   npm run test:e2e
   ```

4. Revisa cada pantalla a 390, 1024 y 1440 px de ancho y mide el contraste de los textos (4.5:1 o más).

### Con el marco nuevo

Además de lo anterior, la web temporal toma el menú por grupos, la campana, Nueva venta, el menú contraído y el usuario al pie del menú.

1. Haz los pasos 1 y 2 de la sección anterior, incluidos los nombres de `docs/bocetos/src/styles/tokens.css` que use `frame.css`: agrégalos al final del bloque `:root` de `inventario-temporal/public/css/tokens.css`, con los valores del diseño cuando su `tokens.css` los cambie.

2. Pasa a `inventario-temporal/public/js/main.js` el marcado de `renderShell` de `docs/bocetos/src/main.js`: los grupos del menú (`nav-group`), el contador (`nav-badge`), el pie del menú (`sidebar-foot` con Ayuda y `user-card`), el nombre junto al logo (`brand-text`), la campana (`bell`), el botón para contraer (`collapse-button`) y Nueva venta (`new-sale`). Conserva lo que la web temporal ya tiene en el encabezado: el selector de sucursal, el estado de sincronización y Cerrar sesión.

3. Agrega al final de `inventario-temporal/public/css/app.css`, en este orden, el contenido de `docs/bocetos/src/styles/frame.css` y el de `docs/bocetos/src/designs/<id>/frame.css`. Omite las reglas que empiezan con `:root[data-theme='dark']`. No copies `screens.css` ni `home.css`: son de pantallas que la web temporal no tiene.

4. Haz los pasos 3 y 4 de la sección anterior.

## Pasar el diseño elegido a la app final

La app de escritorio (`app-escritorio/`, Fase 1 de `docs/06_plan_fases.md`) tiene un solo archivo de tokens (RD-15) y modo oscuro.

1. Arma su archivo de tokens con, en este orden, el bloque `:root` de `inventario-temporal/public/css/tokens.css`, el de `docs/bocetos/src/styles/tokens.css` y los dos bloques de `docs/bocetos/src/designs/<id>/tokens.css`. Cuando un nombre se repite, queda el último valor. El bloque `:root[data-theme='dark']` va completo.

2. Copia las fuentes del diseño a la carpeta de recursos de la app: las de `fonts.css` del diseño o, para Actual, las de `inventario-temporal/public/fonts/`. Las rutas de `@font-face` apuntan a esa carpeta, sin internet.

3. Porta los controles de `inventario-temporal/public/js/ui/` con sus estilos de `app.css`, el marco de `renderShell` en `docs/bocetos/src/main.js` con `src/styles/frame.css` y el `frame.css` del diseño, y las pantallas de `docs/bocetos/src/screens/` con `screens.css` y `home.css`.

4. Revisa cada pantalla en claro y en oscuro a 1024 y 1440 px de ancho y mide el contraste de los textos (4.5:1 o más).

## Agregar un diseño

1. Crea `src/designs/<id-nuevo>/` con `tokens.css` y `frame.css`, y `fonts.css` si usa otras letras. Copia los de `terracotta` como punto de partida.

2. Agrega el diseño a `src/designs/designs.json` con `id`, `name`, `file` y `description`. `description` es el texto que ve el administrador en la sección Diseños de la web temporal.

3. Genera los archivos:

   ```bash
   npm run build
   ```

   La salida termina con:

   ```text
   Listo: designs/<archivo-nuevo>.html
   ```

La sección Diseños de la web temporal lista los diseños de `designs.json` que tienen su archivo generado, así que el nuevo aparece sin cambiar la web temporal.
