# Prueba de larga duración

Abre la app con una base de datos temporal y hace una venta solo con el teclado cada pocos segundos durante horas. Cada 20 ventas recorre Inicio, Inventario, Ventas registradas y Reportes. Cada minuto mide la memoria, los nodos y listeners de la página y el tiempo de las ventas, y al terminar escribe un resumen con el veredicto. La base temporal se borra al terminar.

## Requisitos

- Node.js 22
- Las dependencias de `app-escritorio` instaladas con `npm install`
- En Linux sin pantalla: `xvfb-run`

## Ejecución en Windows

1. Configura Windows para que la computadora no se suspenda mientras dure la prueba. Con la computadora suspendida no hay ventas y los tiempos del resumen no sirven.
2. Abre PowerShell en la carpeta `app-escritorio`.
3. Ejecuta la prueba de 12 horas con la app desde el código:

   ```powershell
   node herramientas\prueba-larga\correr.js --horas 12
   ```

   Para probar el programa empaquetado con `npm run dist`, agrega `--ejecutable`:

   ```powershell
   node herramientas\prueba-larga\correr.js --horas 12 --ejecutable "dist\win-unpacked\Veterinaria Castro.exe"
   ```

4. Cada minuto aparece una línea como esta:

   ```text
   12 min: 143 ventas, ventana 3.4 MB, principal 6.9 MB, 349 nodos, venta 235 ms
   ```

5. Al terminar, la consola muestra el resumen y la ruta del archivo donde quedó.

## Ejecución en Linux

```bash
xvfb-run -a node herramientas/prueba-larga/correr.js --horas 12
```

## Ejecución en GitHub

GitHub corta cada job a las 6 horas, así que ahí la prueba dura como mucho 5.5 horas. La de 12 horas se corre en una computadora propia.

1. En el repositorio, abre **Actions** y elige **Prueba de larga duración**.
2. Haz clic en **Run workflow**, deja `5.5` en las horas o escribe menos, y confirma.
3. Al terminar, el CSV y el resumen quedan en el artefacto `prueba-larga` de esa ejecución.

## Opciones

| Opción         | Qué es                                                                       | Por defecto                            |
| -------------- | ---------------------------------------------------------------------------- | -------------------------------------- |
| `--horas`      | Duración de la prueba, en horas. Acepta decimales, como `0.25`               | `12`                                   |
| `--segundos`   | Segundos entre una venta y la siguiente, en enteros                          | `5`                                    |
| `--ejecutable` | Programa empaquetado que se abre. Sin esta opción, la app se abre del código | La app desde el código                 |
| `--salida`     | Carpeta donde quedan el CSV y el resumen                                     | `herramientas/prueba-larga/resultados` |

La prueba dura lo que dice `--horas`, más un minuto para abrir la app y crear los productos. Una prueba de menos de 1 hora no da veredicto: sirve para comprobar que la herramienta funciona en esa computadora.

## Resultados

Cada prueba deja dos archivos en la carpeta de `--salida`, con la fecha y hora de inicio en el nombre. Por ejemplo, `prueba-larga-2026-12-21-093015.csv` y `prueba-larga-2026-12-21-093015.txt`. Si ya existen archivos con ese nombre, se agrega `-2` al final.

| Archivo | Qué tiene                                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------------------------- |
| `.csv`  | Una fila por minuto con la memoria, los nodos, los listeners y los tiempos. Se actualiza en cada muestra mientras corre |
| `.txt`  | El veredicto, la memoria al inicio y al final, cada revisión con su límite y los mensajes de las ventas que fallaron    |

La memoria se revisa por su crecimiento en la segunda mitad de la prueba, cada 1000 ventas. El tiempo de venta y el del recorrido de pantallas del último 10 % se comparan con los del segundo 10 %, porque el primero incluye el arranque de la app.

## Códigos de salida

| Código | Significado                                                                                                     |
| ------ | --------------------------------------------------------------------------------------------------------------- |
| `0`    | Pasa: la memoria no crece más que el límite, las ventas no se vuelven lentas y ninguna falló                    |
| `1`    | No pasa: el resumen dice qué revisión falló. También sale con `1` si cinco ventas seguidas fallan               |
| `2`    | No pudo correr (una opción equivocada, la carpeta de salida no se pudo crear, la app no abrió) o se interrumpió |
| `3`    | Duró menos de 1 hora, sin ventas fallidas: el resumen tiene las mediciones, pero no un veredicto                |

En PowerShell, el código de la última ejecución está en `$LASTEXITCODE`.

## Detener la prueba

Presiona `Ctrl+C` una vez. La prueba termina la venta en curso, escribe el resumen con lo medido hasta ese momento y sale con el código `2`. Si presionas `Ctrl+C` otra vez, sale sin escribir el resumen.
