# Diseños de los bocetos

Los tres diseños comparten las pantallas (`src/screens/`), los controles propios de la web temporal (`inventario-temporal/public/js/ui/`) y sus estilos (`inventario-temporal/public/css/app.css`). Un diseño son tres archivos en `src/designs/<id>/`:

| Archivo      | Qué tiene                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------- |
| `fonts.css`  | Las `@font-face` de las letras del diseño                                                     |
| `tokens.css` | Colores, letras, radios, sombras y medidas, en claro y en oscuro (`:root[data-theme='dark']`) |
| `frame.css`  | Lo que los tokens no alcanzan a cambiar: forma del menú, del encabezado y de las tarjetas     |

`build.mjs` arma cada HTML con estas capas, en este orden:

1. `inventario-temporal/public/css/tokens.css`, sin sus fuentes.
2. `src/designs/<id>/fonts.css`.
3. `src/styles/tokens.css`: tokens de los bocetos que la web temporal no tiene, con los valores del diseño actual.
4. `src/designs/<id>/tokens.css`.
5. `inventario-temporal/public/css/app.css`.
6. `src/styles/frame.css`, `src/styles/screens.css` y `src/styles/home.css`.
7. `src/designs/<id>/frame.css`.

Ningún archivo fuera de `src/designs/<id>/` y `src/styles/tokens.css` lleva un color, un tamaño de letra o un espaciado escrito directo (RD-15).

## Pasar el diseño elegido a la web temporal

El diseño actual es el de la web temporal: no hay que cambiar nada. Para Terracota o Verde, desde la raíz del repositorio:

1. Copia los valores de `docs/bocetos/src/designs/<id>/tokens.css` sobre los mismos nombres en `inventario-temporal/public/css/tokens.css`. `<id>` es `terracotta` o `green`. Los nombres que no existen en `tokens.css` se agregan al final del bloque `:root`.

2. Copia también los tokens de `docs/bocetos/src/styles/tokens.css` que use `frame.css` del diseño y que `inventario-temporal/public/css/tokens.css` no tenga.

3. Reemplaza las `@font-face` de Nunito al inicio de `inventario-temporal/public/css/tokens.css` por las de `docs/bocetos/src/designs/<id>/fonts.css`, y copia los `.woff2` de `docs/bocetos/node_modules/@fontsource/` a `inventario-temporal/public/fonts/`, con las rutas `/fonts/<archivo>.woff2`.

4. Agrega el contenido de `docs/bocetos/src/designs/<id>/frame.css` al final de `inventario-temporal/public/css/app.css`.

5. Ejecuta las pruebas de la web temporal:

   ```bash
   cd inventario-temporal
   npm test
   npm run test:e2e
   ```

6. Revisa cada pantalla de la web temporal en claro y a 390, 1024 y 1440 px de ancho. Las pantallas que la web temporal tiene y los bocetos no (Movimientos, Administración, inicio de sesión) usan los mismos tokens, así que cambian solas; revisa que el contraste siga en 4.5:1 o más.

## Agregar un diseño

1. Crea `src/designs/<id-nuevo>/` con `fonts.css`, `tokens.css` y `frame.css`. Copia los de `terracotta` como punto de partida.

2. Agrega el diseño a `src/designs/designs.json` con `id`, `name`, `file` y `description`. `description` es el texto que ve el administrador en la sección Diseños.

3. Genera los archivos:

   ```bash
   npm run build
   ```

   La salida termina con:

   ```text
   Listo: designs/<archivo-nuevo>.html
   ```

La sección Diseños de la web temporal lista los diseños de `designs.json` que tienen su archivo generado, así que el nuevo aparece sin cambiar la web temporal.
