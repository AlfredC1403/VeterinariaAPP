# Marca de Veterinaria Castro

## Logo oficial

`logo-oficial.jpg` es el logo oficial que entregó el cliente. Solo lo tiene en JPG. Muestra un caballo a la izquierda, una herradura negra con una vaca al centro y un corazón con una huella, un perro pastor a la derecha, cercas de madera rojas y el nombre "VETERINARIA CASTRO".

La web temporal de inventario usa dos versiones vectoriales sacadas de ese JPG:

| Archivo | Qué es | Dónde se usa |
| --- | --- | --- |
| `inventario-temporal/public/img/logo.svg` | El logo completo, con fondo transparente | Tarjeta crema arriba del menú e inicio de sesión |
| `inventario-temporal/public/favicon.svg` | La herradura con la vaca, sobre un cuadrado crema redondeado | Icono de la pestaña del navegador |

El favicon es provisional. El icono definitivo se decide aparte; para cambiarlo basta con reemplazar `favicon.svg`.

Los colores de los SVG son los del JPG del cliente (negro `#000000`, rojo de las cercas `#902310` y rojo oscuro del nombre `#4a0a05`), no los de la paleta de `inventario-temporal/public/css/tokens.css`. El crema del favicon es `--color-paper`.

## Cómo se generan

`vectorizar.py` lee `logo-oficial.jpg` y escribe los dos SVG. Requiere `potrace`, Pillow y numpy. Desde la raíz del repositorio:

```bash
python3 docs/marca/vectorizar.py
```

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
