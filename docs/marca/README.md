# Marca de Veterinaria Castro

## Logo oficial

`logo-oficial.jpg` es el logo oficial que entregó el cliente. Solo lo tiene en JPG. Muestra un caballo a la izquierda, una herradura negra con una vaca al centro y un corazón con una huella, un perro pastor a la derecha, cercas de madera rojas y el nombre "VETERINARIA CASTRO".

La web temporal de inventario usa dos versiones vectoriales sacadas de ese JPG:

| Archivo | Qué es | Dónde se usa |
| --- | --- | --- |
| `inventario-temporal/public/img/logo.svg` | El logo completo, con fondo transparente | Tarjeta crema arriba del menú e inicio de sesión |
| `inventario-temporal/public/favicon.svg` | El icono de la marca | Icono de la pestaña del navegador |

Los trazos de los SVG tienen los colores del JPG del cliente (negro `#000000`, rojo de las cercas `#902310` y rojo oscuro del nombre `#4a0a05`), no los de la paleta de `inventario-temporal/public/css/tokens.css`.

## Icono

El cliente eligió este icono: un cuadrado redondeado rojo de la marca con un cuadrado crema redondeado dentro, y la herradura con la vaca del logo centrada en el crema. Medidas, en un lienzo de 256 × 256:

| Elemento | Medida |
| --- | --- |
| Cuadrado rojo | 256 × 256, esquinas de radio 56, color `--color-brand` |
| Cuadrado crema | En `x` 16 e `y` 16, 224 × 224, esquinas de radio 42, color `--color-paper` |
| Herradura con la vaca | Centrada en un cuadro de 176 × 176 en `x` 40 e `y` 36 |

Los dos colores salen de `inventario-temporal/public/css/tokens.css`. Si cambian, vuelve a generar el icono con los pasos de las secciones siguientes.

A 16 px la vaca no se distingue; se ven la herradura y el borde rojo. Desde 32 px se reconoce la cabeza de la vaca.

La carpeta `icono-app/` tiene los archivos para la aplicación de escritorio:

| Archivo | Qué es |
| --- | --- |
| `icono.svg` | El icono en SVG, igual a `favicon.svg` |
| `icono-16.png` a `icono-1024.png` | El icono en PNG con fondo transparente en 16, 24, 32, 48, 64, 128, 256, 512 y 1024 px |
| `icono.ico` | Icono de Windows con 16, 24, 32, 48, 64 y 256 px; cada tamaño va como PNG dentro del `.ico` |

## Cómo se generan los SVG

`vectorizar.py` lee `logo-oficial.jpg` y escribe `logo.svg`, `favicon.svg` e `icono-app/icono.svg`. Necesita estas herramientas:

| Herramienta | Versión probada |
| --- | --- |
| Python | 3.13 |
| potrace | 1.16 |
| Pillow | 12.3.0 |
| numpy | 2.5.3 |

1. Instala potrace.

   En Ubuntu o Debian, junto con el módulo para entornos virtuales de Python:

   ```bash
   sudo apt install -y potrace python3-venv
   ```

   En macOS:

   ```bash
   brew install potrace
   ```

2. Crea un entorno virtual fuera del repositorio e instala Pillow y numpy en él:

   ```bash
   python3 -m venv ~/venv-marca
   ~/venv-marca/bin/pip install Pillow==12.3.0 numpy==2.5.3
   ```

3. Desde la raíz del repositorio, genera los SVG:

   ```bash
   ~/venv-marca/bin/python docs/marca/vectorizar.py
   ```

   La salida muestra el peso de cada archivo:

   ```text
   inventario-temporal/public/img/logo.svg 160300 bytes
   inventario-temporal/public/favicon.svg 17009 bytes
   docs/marca/icono-app/icono.svg 17009 bytes
   ```

   Si falta potrace, el script termina con `Falta potrace.` y el comando para instalarlo. Si faltan Pillow o numpy, termina con `Faltan Pillow o numpy.` y remite a este archivo.

4. Ejecuta las pruebas del script. No necesitan potrace, Pillow ni numpy, y el CI las ejecuta en cada pull request:

   ```bash
   python3 -B -m unittest discover -s docs/marca -v
   ```

5. Ejecuta las pruebas de la web temporal (`npm test` en `inventario-temporal`). `test/unit/brand-assets.test.js` revisa que los SVG solo tengan elementos de dibujo, la proporción del logo, los colores del icono y de los PNG contra `tokens.css`, los tamaños de los PNG y del `.ico`, y el peso máximo.

El script hace lo siguiente:

1. Amplía el JPG tres veces y lo suaviza, para que los bordes salgan limpios.
2. Separa tres capas por color: negro, rojo de las cercas y rojo oscuro del nombre.
3. Traza cada capa con `potrace` (`-t 6 -a 1.0 -O 0.4`).
4. Redondea las coordenadas a medio píxel del JPG y las escribe en relativo.
5. Para el icono, recorta la capa negra a la herradura, descarta los trazos que quedan completos fuera del recorte y la coloca en el cuadro de 176 × 176 con un `transform`.

Pesos medidos al generarlos:

| Archivo | Trazado directo de potrace | Después de `vectorizar.py` |
| --- | --- | --- |
| `logo.svg` | 249 KB | 157 KB |
| `favicon.svg` e `icono-app/icono.svg` | 140 KB (con los 601 trazos fuera del recorte) | 17 KB (34 trazos) |

## Cómo se generan los PNG y el .ico

`inventario-temporal/scripts/rasterizar-icono.mjs` dibuja `icono-app/icono.svg` con el Chromium de Playwright que usa la web temporal y escribe los PNG y `icono.ico` en `icono-app/`. El `.ico` lo arma el mismo script, sin otra herramienta. Versiones probadas:

| Herramienta | Versión probada |
| --- | --- |
| Node.js | 22.23 |
| Playwright | 1.63.0 |
| Chromium de Playwright | 153.0.8010.12 |

1. Genera antes los SVG con `vectorizar.py`.

2. Desde la raíz del repositorio, entra en la web temporal e instala sus dependencias y el Chromium de Playwright:

   ```bash
   cd inventario-temporal
   npm ci
   npx playwright install chromium
   ```

3. Genera los PNG y el `.ico`:

   ```bash
   node scripts/rasterizar-icono.mjs
   ```

   La salida termina con:

   ```text
   docs/marca/icono-app/icono.ico 27078 bytes
   ```

   Con la misma versión de Chromium, los archivos salen iguales byte por byte. Otra versión puede cambiar algunos píxeles del suavizado de bordes.

   Si falta `icono-app/icono.svg`, el script termina con `Falta docs/marca/icono-app/icono.svg.` Si falta Playwright, termina con `Falta Playwright.` y los comandos del paso 2.

4. Ejecuta las pruebas para revisar los tamaños y los colores de los PNG y del `.ico`:

   ```bash
   npm test
   ```

## Logo anterior

`logo-no-oficial.png` es una versión anterior del logo que el cliente compartió antes de entregar el oficial: el perro es una foto y las cercas son distintas. De ella salieron los colores de la web temporal (rojo, negro y crema). Se conserva como referencia de ese origen; la aplicación ya no la usa.

## Licencias

El logo y `logo-oficial.jpg` son propiedad del cliente. potrace tiene licencia GPL-2.0 y solo se usa como herramienta para generar los SVG: no se distribuye con la aplicación.
