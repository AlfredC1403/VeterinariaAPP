# Capturas del manual

Genera las capturas de la Ayuda de la app en `src/renderer/img/manual/`, una por cada página y cada guía. Arma una base de demostración con productos de veterinaria, clientes inventados y cinco semanas de ventas que terminan el día en que se ejecuta. Después abre la app con una copia de esa base para cada captura, deja la pantalla en el estado que describe el campo `capture` de la página en `src/renderer/js/help/pages.js` y guarda la imagen a 1366x768, con la escala de pantalla fija en 100 % aunque Windows tenga otra.

## Fecha y hora de la corrida

Los datos salen siempre de la misma semilla, pero se cuentan desde el día de la corrida y las ventas de hoy llegan hasta la hora real. Por eso cada corrida cambia las capturas que muestran datos de hoy (Inicio, Caja, Ventas registradas, el ticket) y las fechas de todas.

- Solo corre entre las 9:00 y las 23:30, hora de Honduras. Fuera de ese horario avisa y termina con código de salida 2, porque las escenas cierran caja y cobran con la hora real y no alcanzaría el día.
- Conviene correrlo de tarde: la caja de hoy tiene más ventas y las escenas terminan lejos de la medianoche.
- Los reportes por mes muestran el mes de hace 15 días, que siempre tiene al menos dos semanas de datos.

## Requisitos

- Node.js 22
- Las dependencias de `app-escritorio` instaladas con `npm install`
- En Linux sin pantalla: `xvfb-run`

## Ejecución en Linux

1. Abre una terminal en la carpeta `app-escritorio`.
2. Genera todas las capturas:

   ```bash
   xvfb-run -a -s "-screen 0 1920x1080x24" node herramientas/manual/capturas.js
   ```

   Cada captura escribe una línea con su clave y lo que tardó. Las 54 tardan unos dos minutos.

3. Para regenerar solo algunas, pasa sus claves separadas por comas. Una clave que no existe, `--solo` sin claves o una opción desconocida muestran el uso y terminan con código de salida 2:

   ```bash
   xvfb-run -a -s "-screen 0 1920x1080x24" node herramientas/manual/capturas.js --solo vender,cobrar-y-pago-mixto
   ```

4. Revisa las imágenes nuevas con `git diff --stat src/renderer/img/manual` y ábrelas antes de hacer commit.

Si una escena no llega al estado que espera, la línea dice `no se pudo` con el motivo, el script sigue con las demás y termina con código de salida 1.

## Ejecución en Windows

1. Abre PowerShell en la carpeta `app-escritorio`.
2. Ejecuta:

   ```powershell
   node herramientas\manual\capturas.js
   ```

La ventana de la app se abre y se cierra una vez por captura. No uses el equipo mientras corre: un clic o una tecla cambia la pantalla que se guarda.

## Agregar o cambiar una captura

| Archivo         | Qué tiene                                                                                                                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `escenas.js`    | Una escena por página: quién entra, qué hace en la pantalla y qué parte guarda (`window`, `content`, `dialog`, `element:<selector>` o `ticket`). Con `tall: true` guarda la página entera, hasta 2000 px de alto. |
| `datos-demo.js` | Los productos, servicios, clientes, usuarios y ventas de la base de demostración.                                                                                                                                 |
| `capturas.js`   | Abre la app para cada escena y guarda la imagen.                                                                                                                                                                  |

Una página nueva de la Ayuda necesita su escena con la misma clave. `test/unit/help.test.js` falla si una página no tiene escena o imagen, o si sobra una imagen.
