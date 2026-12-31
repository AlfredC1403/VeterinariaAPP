# Novedades

## Versión 1.0.0

Es la primera versión para usar en las sucursales. Junta todo lo de las versiones anteriores:

- Cada persona entra con su usuario y su clave. El cajero y el administrador cambian la clave inicial la primera vez. Todo lo que se registra queda en la Auditoría con quién lo hizo y a qué hora.
- Productos y servicios con sus precios, categorías y unidades, e inventario por lotes con fecha de vencimiento, entradas de mercadería y ajustes con motivo.
- La pantalla Vender, que se usa entera con el teclado, con pago en efectivo, tarjeta, transferencia, pago mixto y venta a crédito. Ventas registradas, con anulaciones y devoluciones.
- Clientes con crédito, con el saldo de cada uno y sus abonos.
- Caja, con la apertura, las salidas para gastos y el cierre del día.
- El ticket de venta en la impresora térmica, si la sucursal la tiene.
- Los 11 reportes, con descarga en PDF y Excel.
- La Ayuda, con una página por pantalla y los recorridos guiados de las tareas diarias.
- Una copia diaria de los datos en la misma computadora.

Lo nuevo en esta versión:

- La pantalla Iniciar sesión muestra la versión instalada, debajo de Ayuda para entrar.
- Las actualizaciones llegan con un instalador. Antes de actualizar, guarda una copia de los datos. Si algo sale mal, la versión anterior sigue funcionando con los mismos datos.
- La Ayuda muestra una imagen de cada pantalla, con datos de ejemplo, en cada página y en cada guía. Se ve sin internet.

## Versión 0.11.0

- Cada guía de las tareas diarias de la Ayuda tiene un recorrido guiado: hacer una venta, vender a crédito, recibir un abono, registrar una devolución, registrar mercadería, hacer un ajuste de inventario y cerrar la caja.
- El recorrido se empieza con el botón Empezar el recorrido guiado de cada guía. Un globo dice qué hacer en cada paso y un recuadro rojo marca en la pantalla dónde tocar, mientras se hace la tarea de verdad.
- Se avanza con Siguiente y se vuelve con Anterior, o con Alt+Flecha derecha y Alt+Flecha izquierda, también con una ventana abierta. Salir del recorrido o Alt+S lo terminan en cualquier paso.
- El recorrido no guarda nada por su cuenta: solo queda guardado lo que se confirma en la pantalla, igual que siempre.
- En la Ayuda, nueva página Recorridos guiados.

## Versión 0.10.0

- Las pantallas del cajero y del administrador no cambian en esta versión. Hay mejoras internas en cómo se guardan los datos de la sucursal.

## Versión 0.9.0

- Nueva pantalla Reportes, en el grupo General del menú. La usan el cajero y el administrador. Tiene los 11 reportes: Cierre de caja, Ventas, Ganancia, Cuentas por cobrar, Inventario, Por vencer y vencidos, Por acabarse, Más vendidos y sin movimiento, Descuentos y devoluciones, Salidas de caja y Pérdidas y ajustes.
- Los reportes de movimientos se piden por día, por mes o por un rango de fechas. Inventario, Por vencer y vencidos y Por acabarse muestran cómo está todo en el momento de abrirlos.
- Ventas separa productos y servicios. Las ventas anuladas se ven aparte, con su motivo, y no cuentan en los totales.
- Ganancia usa lo que costó cada unidad según el lote del que salió. Los servicios se muestran aparte, sin costo.
- Cierre de caja muestra cada caja con lo esperado, lo contado y si sobró o faltó, y cuánto se vendió con cada método de pago, incluido lo vendido a crédito.
- Cada reporte se descarga en PDF o en Excel con todas sus filas, la sucursal, el periodo y quién lo generó. En el Excel los montos son números que se pueden sumar, y lo anulado va en su propia columna.
- En la Ayuda, una página por reporte y la página Descargar en PDF o Excel.

## Versión 0.8.0

- Nueva pantalla Impresora, en el grupo Administración del menú. La usan el cajero y el administrador. Ahí se elige la impresora de tickets instalada en Windows y el ancho del papel, de 58 a 80 mm (80 mm si no se cambia), y se ve cómo queda el ticket.
- Con la impresora elegida, el botón Imprimir ticket de prueba saca un ticket de ejemplo para revisar que la impresora responde.
- Al cobrar, el ticket sale solo. Lleva la sucursal, la fecha y la hora, el número de venta, quién atendió, los productos y servicios con sus descuentos, el total, cómo se pagó, el efectivo recibido y el cambio. En una venta a crédito lleva también el cliente, lo pagado y lo que queda a crédito. El ticket no muestra impuestos: el precio ya es el total.
- Sin impresora elegida, las ventas se guardan igual y no se intenta imprimir.
- Si la impresora falla, la venta queda guardada. La ventana de la venta avisa que el ticket no salió y tiene el botón Reimprimir ticket. Si la ventana ya se había cerrado, aparece un aviso con el número de la venta.
- En Ventas registradas, el detalle de cada venta tiene Reimprimir ticket. La reimpresión lleva la fecha en que se volvió a imprimir y, si corresponde, lo devuelto. Una venta anulada sale marcada como VENTA ANULADA y con la frase Ticket sin valor al pie.
- El ancho del ticket ya no está en Configuración de la sucursal: pasó a la pantalla Impresora.
- La Auditoría registra cada cambio de impresora o de ancho del papel.
- En la Ayuda, nuevas páginas de Ticket de venta, Reimprimir un ticket y Configurar la impresora.

## Versión 0.7.0

- Nueva pantalla Caja, en el grupo General del menú. Muestra la caja del día: con cuánto se abrió, el efectivo que debería haber en la gaveta y de dónde sale, lo cobrado por cada método de pago, las ventas, abonos y devoluciones del día, y las salidas para gastos. Debajo están las cajas de cada día.
- Cada día se abre una caja con el fondo fijo de Configuración ya escrito, que se puede corregir si se contó otro monto. Si se intenta cobrar, recibir un abono, anular o devolver sin la caja abierta, la ventana para abrirla aparece sola y después se sigue con lo que se estaba haciendo.
- Las salidas para gastos, como el agua o la gasolina, se registran con monto y motivo y se restan del efectivo esperado. Una salida registrada por error se anula con su motivo.
- Al final del día se cierra la caja con el efectivo contado. Mientras se escribe aparece si cuadra, si sobra o si falta, y cuánto. El cierre queda guardado con una nota opcional y ya no cambia.
- Si después del cierre falta registrar algo del día, el cajero o el administrador reabren la caja con un motivo, registran lo que faltaba y la cierran de nuevo. Los dos cierres quedan a la vista.
- Si la caja de ayer quedó abierta, al entrar la aplicación pide cerrarla con lo contado antes de abrir la de hoy.
- Si la fecha de la computadora está atrasada, la aplicación lo avisa y no deja registrar ventas hasta corregirla.
- Inicio tiene el recuadro Caja de hoy, con el efectivo que debería haber en la gaveta o lo que falta hacer con la caja.
- La Auditoría registra la apertura, las salidas y sus anulaciones, cada cierre con lo esperado, lo contado y la diferencia, y cada reapertura con su motivo.
- En la Ayuda, nuevas páginas de Caja, Abrir caja, Salidas para gastos, Cerrar caja y Reabrir un cierre, y la guía Cerrar la caja.

## Versión 0.6.0

- Nueva pantalla Clientes con crédito, en el grupo General del menú. Lista los clientes con su límite y lo que debe cada uno, y arriba dice cuánto deben entre todos. Se buscan por nombre o por identidad, sin importar tildes ni guiones, y se puede ver solo a quienes deben o a los desactivados.
- Un cliente se crea con su nombre, su identidad y su teléfono (los dos opcionales) y el límite de crédito. Se pueden corregir sus datos y subir o bajar el límite en cualquier momento.
- Un cliente desactivado ya no compra a crédito, pero conserva su historial y puede seguir abonando lo que debe. Activarlo lo devuelve a la venta a crédito.
- En la ventana Cobrar, Alt+4 marca Vender a crédito. Se busca al cliente por nombre o identidad y se ve su saldo y su límite. La venta puede quedar toda a crédito o con una parte pagada en el momento, con uno o varios métodos.
- Si con la venta el cliente pasa su límite, la ventana avisa cuánto quedaría debiendo. Quien vende decide: marca la casilla para seguir o cobra más en el momento. Si después cambia lo pagado, hay que volver a marcarla.
- Cada cliente tiene su página con lo que debe, su límite y lo que todavía se le puede fiar, y el historial de compras a crédito, abonos, devoluciones y anulaciones con el saldo que dejó cada una.
- Los abonos se reciben en efectivo, por transferencia, con tarjeta o con varios métodos a la vez, con el cambio calculado. El abono no puede pasar lo que se debe y recibe su número, por ejemplo P-A-000001.
- Un abono registrado por error se anula con su motivo: el saldo vuelve a subir y el abono queda en el historial como anulado.
- Anular una venta a crédito baja del saldo todo lo que se fió en ella. Una devolución baja primero lo que se debe de esa venta, y lo que el cliente ya había abonado se le devuelve en efectivo.
- Si una anulación deja al cliente con menos de 0, la diferencia queda como saldo a favor y se descuenta de lo que compre después a crédito.
- Ventas registradas muestra las ventas fiadas como A crédito, con el nombre del cliente, y el detalle de la venta lleva a la página del cliente.
- La Auditoría registra los clientes creados, cambiados, desactivados y activados, cada venta a crédito, los abonos y sus anulaciones.
- En la Ayuda, nuevas páginas de Clientes con crédito, Vender a crédito y Recibir un abono, y las guías Vender a crédito y Recibir un abono.

## Versión 0.5.0

- Nueva pantalla Vender, en el grupo General del menú. Se busca el producto o servicio por nombre o código y se agrega con Enter. Toda la venta se hace con el teclado: F2 vuelve a la búsqueda, F4 cambia la cantidad, F6 da un descuento al total y F8 cobra. Las teclas están en el panel Atajos de teclado de la pantalla.
- Un producto desactivado no aparece al buscar.
- Un producto con fracción se vende con decimales, por ejemplo 2.5 libras, o en otra forma de venta, como un saco.
- En un servicio se puede cobrar otro precio, y el detalle de la venta muestra el precio sugerido junto al cobrado.
- Descuentos por porcentaje o por monto, a una línea o al total. Al redondear, medio centavo o más sube al centavo siguiente, y cada descuento queda en la Auditoría con quién lo dio.
- Cobro en efectivo, por transferencia, con tarjeta o con varios métodos a la vez. Con el efectivo recibido, la ventana calcula el cambio y lo muestra en grande al guardar. Un segundo Enter en Cobrar no registra la venta dos veces.
- La venta, el pago y la rebaja del inventario se guardan juntos: si algo falla, no queda nada a medias. La existencia sale primero del lote que vence antes y, si no alcanza, completa con el siguiente.
- Un producto con existencia 0 en el sistema se puede vender si está en el estante: la venta registra lo que faltaba y queda en la Auditoría. Si el lote que sale primero ya venció, la pantalla avisa antes de agregarlo.
- Nueva pantalla Ventas registradas, también en el grupo General. Muestra las ventas de hoy o de otra fecha, se buscan por número, y cada una se abre con sus productos, descuentos, pagos y cambio.
- Anular una venta con su motivo: lo vendido vuelve a los lotes de los que salió y la venta queda como Anulada. Si se vendió sin existencia registrada, la anulación también quita esa existencia y el inventario queda como antes de la venta.
- Devoluciones de una parte de la venta, con su motivo: lo devuelto vuelve al inventario y el monto se resta de lo vendido del día. La venta queda como Con devolución, también cuando se devuelve todo.
- Inicio muestra Vendido hoy, con lo vendido menos lo devuelto y sin las ventas anuladas. El recuadro abre Ventas registradas.
- En la Ayuda, nuevas páginas de Vender, Cobrar y pago mixto, Descuentos, Atajos de teclado, Ventas registradas, Anular una venta y Devoluciones, y las guías Hacer una venta y Registrar una devolución.

## Versión 0.4.0

- Nuevo grupo Inventario en el menú de la izquierda, con Inventario y Entrada de mercadería.
- Pantalla Entrada de mercadería: se registra lo que llegó a la sucursal, uno o varios productos a la vez, cada uno con su cantidad, su costo y, si vence, la fecha del lote. La cantidad se escribe en la unidad en que llegó, por ejemplo 2 sacos de 100 libras, y la pantalla muestra el costo total. Si un producto todavía no existe, se crea ahí mismo.
- Cada entrada forma un lote. Al restar existencia sale primero lo del lote que vence antes, y si ese lote no alcanza, completa con el siguiente.
- Pantalla Inventario: cuánto hay de cada producto al día de hoy, con su lote más próximo a vencer. Se busca por nombre o código y se filtra por categoría y por alerta: vencidos, vencen en 30 días o menos, vencen en 31 a 90 días, y agotados o por acabarse. Al abrir un producto y volver, la lista conserva la búsqueda, los filtros y la página.
- En la página de cada producto se ve su existencia, sus lotes y el historial de cada entrada y ajuste, con el saldo después de cada uno y quién lo hizo.
- Ajustar inventario: lo dañado, perdido o vencido sale del inventario con su motivo, y un conteo resta o suma lo que no cuadra. La existencia nunca se escribe a mano.
- Nada se borra: una entrada o un ajuste equivocado se anula con su motivo. La existencia vuelve a como estaba y la operación y su anulación quedan a la vista en el historial y en la Auditoría.
- Inicio muestra cuántos productos requieren atención por cada alerta, y cada recuadro abre Inventario con ese filtro. En el menú, junto a Inventario, aparece el número de productos con alguna alerta.
- Los días de la alerta amarilla y la roja, y la cantidad mínima, son los de Configuración de la sucursal. La cantidad mínima vale para todos los productos, cada uno en su unidad, y un producto sin existencia siempre aparece como Agotado.
- Para no alterar lo ya contado: si un producto vence no se cambia mientras tiene existencia, la fracción no se le quita si le queda existencia con decimales, y a cuánto equivale cada forma de venderlo ya no se cambia después de su primera entrada o ajuste.
- En la Ayuda, nuevas páginas de Inventario, Registrar mercadería, Ajustar inventario, Historial de un producto y Qué significa cada alerta, y la sección Guías de las tareas diarias, con las guías Registrar mercadería y Hacer un ajuste de inventario.

## Versión 0.3.0

- Nuevo grupo Catálogo en el menú de la izquierda, con Productos, Servicios y Categorías y unidades. El cajero y el administrador crean, cambian y desactivan lo que hay en cada pantalla.
- Pantalla Categorías y unidades: las categorías agrupan los productos, como Medicinas o Alimento, y las unidades dicen en qué se cuenta cada uno, como libra o pastilla. Se agregan, se les cambia el nombre y se desactivan. Una categoría o unidad desactivada ya no se elige en productos nuevos, y los productos que ya la tienen la conservan.
- Pantalla Productos: cada producto lleva código, nombre, categoría, unidad, costo y precio de venta, y se marca si se vende con fracción, por ejemplo 2.5 libras, y si lleva fecha de vencimiento. Se busca por parte del nombre o del código, sin importar mayúsculas ni tildes, y se filtra por categoría.
- En la página de cada producto se agregan otras formas de venderlo, cada una con su precio en esta sucursal: por ejemplo Saco de 100 libras a L 950.00, además del precio por libra. Un producto admite hasta 10 de estas formas.
- Pantalla Servicios: consultas, baños, cirugías y demás, con su precio sugerido. Cada sucursal crea los suyos. El precio sugerido aparecerá al cobrar, cuando la pantalla de venta esté lista.
- Nada se borra: un producto o un servicio desactivado sale de la lista de activos y conserva todo lo registrado. Para volver a usarlo, se busca con Mostrar: Desactivados y se activa.
- Cada producto, servicio, categoría y unidad creado, y cada cambio de nombre, costo o precio, queda en la Auditoría con el valor anterior y el nuevo.
- Productos, Servicios y Usuarios recuerdan cada una su búsqueda, sus filtros y su página al ir a otra pantalla y volver, hasta cerrar la sesión. Quitar filtros deja el cursor en la búsqueda, listo para escribir otra.

## Versión 0.2.1

- Diseño nuevo, el que eligió la veterinaria. El menú de la izquierda pasa de rojo a blanco, con las secciones agrupadas, y la sección abierta queda marcada en rojo. Los títulos ya no van en rojo y el fondo es liso, sin las huellas. Las letras son nuevas y se leen mejor en listas y formularios. El rojo y el crema son los mismos de antes, en modo claro y en modo oscuro.
- El nombre de la sucursal va en la franja de arriba, junto al menú, dentro de un recuadro con el ícono de una tienda. Si el nombre es largo, ocupa dos líneas.
- Los botones Ayuda y Modo oscuro, arriba a la derecha, ahora muestran solo su ícono: el signo de pregunta y la luna. Al pasar el mouse aparece qué hace cada uno.
- En modo oscuro, el texto gris de ejemplo dentro de los campos, como "Nombre o usuario" o "aaaa-mm-dd", ahora se lee mejor.

## Versión 0.2.0

- Cada persona entra con su usuario y su clave. El cajero y el administrador eligen una clave propia la primera vez que entran.
- Después de 5 intentos con la clave equivocada, el usuario queda bloqueado 15 minutos.
- Si la aplicación no se usa durante 15 minutos, la sesión se cierra sola sin perder lo guardado. Al entrar de nuevo, vuelve a la pantalla en la que se estaba.
- Arriba a la derecha está el nombre de quien entró, con las opciones Cambiar la clave y Cerrar sesión.
- Pantalla Usuarios: el administrador crea usuarios para cada persona, les cambia el nombre, el usuario con el que entran o el puesto, los desactiva para que ya no entren y les restablece la clave si la olvidaron o quedaron bloqueados. Lo que registró una persona desactivada se conserva.
- Pantalla Auditoría: el administrador ve quién hizo cada acción y cuándo, como entrar, salir, los intentos con la clave equivocada y los cambios de usuarios y de la configuración. Se filtra por persona, por acción y por fechas, y los registros no se pueden cambiar ni borrar.
- Pantalla Configuración de la sucursal: el administrador cambia el nombre de la sucursal, los días antes de vencer para la alerta amarilla y la roja, la cantidad mínima, el fondo fijo de la caja y el ancho del papel del ticket. Por ahora solo el nombre se ve en la aplicación; los demás valores se usarán cuando lleguen los productos, las alertas, la caja y el ticket.

## Versión 0.1.0

- Primera versión de la aplicación de escritorio. Abre en la computadora de la sucursal, guarda los datos en ella y funciona sin internet. Las letras, el logo y la ayuda vienen con la aplicación.
- Programa de instalación para Windows, para probar la aplicación en la computadora de la sucursal antes del instalador definitivo.
- Modo oscuro: el botón Modo oscuro, arriba a la derecha, cambia a colores oscuros y la computadora recuerda la elección.
- Ayuda dentro de la aplicación: el botón Ayuda, o la tecla F1, abre la página de la pantalla en la que se está. En Ayuda del menú está el índice con un buscador.
- Si algo falla en una pantalla, aparece un aviso corto y se puede seguir trabajando sin perder lo guardado. Si la pantalla se cierra sola, vuelve a abrirse sola.
- Copia diaria de los datos: cada día la aplicación guarda una copia de los datos en otra carpeta de la misma computadora, y otra antes de cada actualización. Si una copia nueva sale dañada, se conserva la anterior.
