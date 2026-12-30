# Estructura del manual

Cómo se organiza el manual de la aplicación (propuesta, punto 2.9). Lo define la Fase 0 del plan ([`06_plan_fases.md`](06_plan_fases.md)); los bocetos ([`bocetos/designs/`](bocetos/designs/)) ya lo muestran con el botón Ayuda y la sección Ayuda.

## Partes

| Parte | Qué tiene | Cómo se llega |
|---|---|---|
| Página de cada pantalla | Para qué sirve la pantalla, sus pasos, los campos obligatorios, los mensajes que puede mostrar y una captura | Botón Ayuda arriba a la derecha, desde la pantalla |
| Guía de cada tarea diaria | La tarea completa paso a paso, aunque pase por varias pantallas, y un recorrido guiado que señala en la pantalla dónde tocar | Ayuda, Guías de las tareas diarias |
| Índice | Lista de todas las páginas, de las guías y de los atajos de teclado de la venta | Ayuda, en el menú |

El manual va dentro del instalador y se abre sin internet. No incluye videos, versión impresa ni ayuda de funciones agregadas después de la entrega (propuesta, 2.9).

## Formato de cada página

Cada página de pantalla tiene estas secciones, en este orden. Una sección vacía no se muestra.

1. Para qué sirve: una o dos frases.
2. Captura de la pantalla, en `app-escritorio/src/renderer/img/manual/<clave>.png`. El campo `capture` de la página describe qué muestra y es el texto alternativo de la imagen. Las genera `app-escritorio/herramientas/manual/capturas.js` con datos de demostración (Fase 14); hasta esa fase iba una marca de texto (RD-13). En el panel de ayuda que abre F1 con una ventana abierta, más angosto, la captura va al final, después de los mensajes.
3. Pasos: lista numerada, una acción por paso.
4. Campos obligatorios.
5. Mensajes que pueden aparecer: el texto exacto que muestra la app y, si no lo dice el mensaje, cómo corregirlo.
6. Atajos de teclado, solo en la página de Vender (RD-24).

Los textos son impersonales, sin tú ni usted (RD-22): "Tocar Cobrar", "Ingresar la cantidad".

## Páginas por pantalla

Revisado en la Fase 11 contra la app: cada pantalla abre con F1 una página que existe (lo comprueba `app-escritorio/test/unit/help.test.js`). La columna Página tiene el título que muestra el índice.

| Página | Pantalla | Páginas relacionadas | Fase que la escribe |
|---|---|---|---|
| Iniciar sesión | Inicio de sesión y cambio de la clave | | 2 |
| Inicio | Resumen del día, caja y alertas | | 4 |
| Vender | Venta nueva | Cobrar y pago mixto, Descuentos, Atajos de teclado, Ticket de venta | 5 y 8 |
| Ventas registradas | Búsqueda y detalle de una venta | Anular una venta, Devoluciones, Reimprimir un ticket | 5 y 8 |
| Inventario | Lista de productos con existencias y alertas | Qué significa cada alerta | 4 |
| Historial de un producto | Detalle del producto, desde Inventario: lotes, ajuste y anulaciones | Ajustar inventario | 3 y 4 |
| Registrar mercadería | Entrada de mercadería y producto nuevo | | 4 |
| Productos | Lista y detalle de productos | Unidades y fracciones | 3 |
| Servicios | Precio sugerido y si se ofrece en la sucursal | | 3 |
| Categorías y unidades | Catálogos del producto | | 3 |
| Clientes con crédito | Lista y cliente nuevo | Vender a crédito | 6 |
| Recibir un abono | Ficha del cliente: saldo, compras y abonos | | 6 |
| Caja | Caja del día y cajas anteriores | Abrir caja, Salidas para gastos, Cerrar caja, Reabrir un cierre | 7 |
| Reportes | Los 11 reportes | Descargar en PDF o Excel y una página por reporte | 9 |
| Configurar la impresora | Impresora | | 8 |
| Usuarios | Solo administrador | | 2 |
| Auditoría | Solo administrador | | 2 |
| Configuración de la sucursal | Solo administrador | | 2 y 4 |
| Cómo abrir la ayuda | Índice de la ayuda | Recorridos guiados | 1 y 11 |

Cada fase escribe o actualiza la página de las pantallas que toca, en el mismo PR (RD-11). La página de Iniciar sesión no está en los bocetos: los bocetos entran directo con el puesto elegido en la barra gris de arriba.

## Guías de las tareas diarias

| Guía | Pantallas que recorre |
|---|---|
| Hacer una venta | Vender, cobro, ticket |
| Vender a crédito | Vender, cobro a crédito, ticket |
| Recibir un abono | Clientes con crédito, ficha del cliente, abono |
| Registrar una devolución | Ventas registradas, detalle de la venta, devolución |
| Registrar mercadería | Entrada de mercadería, producto nuevo si hace falta |
| Hacer un ajuste de inventario | Inventario, detalle del producto, ajuste |
| Cerrar la caja | Caja, salidas para gastos, cierre |

El texto de cada guía se escribe con la fase de su pantalla principal. Las capturas son de la Fase 14. Si una pantalla cambia, su captura se regenera en el mismo PR con `node herramientas/manual/capturas.js --solo <clave>`.

## Recorridos guiados

Cada guía tiene un recorrido (Fase 11), que se empieza con el botón Empezar el recorrido guiado de la guía. Un globo muestra el paso y un recuadro rojo marca dónde tocar, en la pantalla real, mientras se hace la tarea. Se maneja con Siguiente, Anterior y Salir del recorrido, o con Alt+Flecha derecha, Alt+Flecha izquierda y Alt+S, también con una ventana abierta. El globo muestra los atajos como Alt+→ y Alt+←, en una sola línea, para que quepa debajo de la ventana Cobrar en 1366x768.

- El recorrido no guarda nada ni toca botones por su cuenta. Solo abre la pantalla de un paso, y nunca con una ventana abierta, para no perder lo escrito.
- Si lo que señala un paso todavía no está en pantalla (una ventana sin abrir, una lista vacía), el globo dice cómo hacerlo aparecer.
- Si el paso es de otra pantalla (se cambió a mano, o hay una ventana abierta), el globo dice cuál es y cómo llegar. Cada pantalla de un paso tiene ese texto en `away`.
- Los pasos están en `app-escritorio/src/renderer/js/help/tours.js`. Si una pantalla cambia un botón o un campo que un paso señala, el paso se corrige en el mismo PR; la prueba `app-escritorio/test/e2e/fase11.test.js` falla si un paso deja de encontrar lo que señala.
- El botón aparece a quien puede hacer la tarea: al cajero y al administrador.

## Lo que no aparece en el manual

El superadmin, el usuario Soporte técnico y el respaldo en la nube no se mencionan en ninguna página ni guía (plan, decisiones 1 y 4).
