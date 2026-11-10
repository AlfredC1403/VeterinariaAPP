# Marca de Veterinaria Castro

## Logo oficial

`logo-oficial.jpg` es el logo oficial que entregó el cliente. Solo lo tiene en JPG. Muestra un caballo a la izquierda, una herradura negra con una vaca al centro y un corazón con una huella, un perro pastor a la derecha, cercas de madera rojas y el nombre "VETERINARIA CASTRO".

La web temporal de inventario usa dos versiones vectoriales sacadas de ese JPG:

| Archivo | Qué es | Dónde se usa |
| --- | --- | --- |
| `inventario-temporal/public/img/logo.svg` | El logo completo, con fondo transparente | Tarjeta crema arriba del menú e inicio de sesión |
| `inventario-temporal/public/favicon.svg` | La herradura con la vaca, sobre un cuadrado crema redondeado | Icono de la pestaña del navegador |

El favicon es provisional. El icono definitivo se decide aparte; para cambiarlo basta con reemplazar `favicon.svg`.

Los colores de los SVG son los del JPG del cliente (negro `#000000`, rojo de las cercas `#902310` y rojo oscuro del nombre `#4a0a05`), no los de la paleta de `inventario-temporal/public/css/tokens.css`. El crema del favicon sale de `--color-paper` en ese archivo: si cambia, vuelve a generar los SVG.

## Cómo se generan

`vectorizar.py` lee `logo-oficial.jpg` y escribe los dos SVG. Necesita estas herramientas:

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
   inventario-temporal/public/favicon.svg 16866 bytes
   ```

   Si falta potrace, el script termina con `Falta potrace.` y el comando para instalarlo. Si faltan Pillow o numpy, termina con `Faltan Pillow o numpy.` y remite a este archivo.

4. Ejecuta las pruebas del script. No necesitan potrace, Pillow ni numpy, y el CI las ejecuta en cada pull request:

   ```bash
   python3 -B -m unittest discover -s docs/marca -v
   ```

5. Ejecuta las pruebas de la web temporal (`npm test` en `inventario-temporal`). `test/unit/brand-assets.test.js` revisa que los SVG solo tengan elementos de dibujo, la proporción del logo y el peso máximo.

El script hace lo siguiente:

1. Amplía el JPG tres veces y lo suaviza, para que los bordes salgan limpios.
2. Separa tres capas por color: negro, rojo de las cercas y rojo oscuro del nombre.
3. Traza cada capa con `potrace` (`-t 6 -a 1.0 -O 0.4`).
4. Redondea las coordenadas a medio píxel del JPG y las escribe en relativo.
5. Para el favicon, recorta la capa negra a la herradura y descarta los trazos que quedan completos fuera del recorte.

Pesos medidos al generarlos:

| Archivo | Trazado directo de potrace | Después de `vectorizar.py` |
| --- | --- | --- |
| `logo.svg` | 249 KB | 157 KB |
| `favicon.svg` | 140 KB (con los 601 trazos fuera del recorte) | 17 KB (34 trazos) |

## Logo anterior

`logo-no-oficial.png` es una versión anterior del logo que el cliente compartió antes de entregar el oficial: el perro es una foto y las cercas son distintas. De ella salieron los colores de la web temporal (rojo, negro y crema). Se conserva como referencia de ese origen; la aplicación ya no la usa.

## Licencias

El logo y `logo-oficial.jpg` son propiedad del cliente. potrace tiene licencia GPL-2.0 y solo se usa como herramienta para generar los SVG: no se distribuye con la aplicación.
