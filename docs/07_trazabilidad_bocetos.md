# Trazabilidad de los bocetos

Cada punto "Incluye" de la propuesta ([`03_propuesta.md`](03_propuesta.md), sección 2), y dónde se ve en los bocetos ([`bocetos/designs/`](bocetos/designs/), un archivo por diseño con las mismas pantallas). Es la revisión de la Fase 0 del plan ([`06_plan_fases.md`](06_plan_fases.md)).

En la columna Estado:

- **Boceto**: se ve y se puede probar en los bocetos.
- **Fuera del boceto**: no es una pantalla (instalación, almacenamiento, funcionamiento sin internet). La columna Dónde dice en qué fase se construye y se prueba.

Los bocetos se abren con doble clic, sin servidor ni internet. La barra gris de arriba cambia entre cajero y administrador, y el botón Modo oscuro cambia los colores.

## Sucursales

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Instalación en la computadora con Windows de cada sucursal | Fase 12, instalador | Fuera del boceto |
| Cada sucursal guarda en su computadora productos, precios, inventario, ventas, clientes, cierres y reportes | El nombre de la sucursal arriba en cada pantalla; los reportes dicen "Solo de esta sucursal". La base local es de la Fase 1 | Boceto |
| Vender, registrar mercadería y cerrar caja sin internet | El archivo de los bocetos ya funciona sin internet. La prueba sin red es de la Fase 1 | Fuera del boceto |

## Ventas (2.1)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Buscar producto o servicio por nombre o código | Vender, campo Buscar (F2), con flechas y Enter | Boceto |
| Productos y servicios en la misma venta | Vender: la lista de líneas acepta los dos | Boceto |
| Cambiar la cantidad o quitar una línea antes de cobrar | Vender: campo de cantidad (F4) y botón Quitar de cada línea | Boceto |
| Cantidades enteras o por fracción | Vender: "Concentrado para ganado" se vende por saco o por libra; "Meloxicam" por caja o pastilla | Boceto |
| Precio de la sucursal | Vender y Detalle del producto, Precio en esta sucursal | Boceto |
| En servicios, precio sugerido que se cambia al cobrar | Vender: el precio de un servicio es un campo, con el sugerido debajo | Boceto |
| Efectivo, transferencia y tarjeta, combinables, con cálculo del cambio | Cobrar (F8): Agregar otro método, Efectivo recibido y Cambio; atajos Alt+1, Alt+2 y Alt+3 | Boceto |
| Descuento por porcentaje o monto, a una línea o al total, con quién lo dio | Vender: Descuento en cada línea y Descuento al total, con Porcentaje o Monto. Quién lo dio se ve en el reporte Descuentos y devoluciones | Boceto |
| Venta sin existencia registrada, con quién la hizo | Vender: al agregar un producto sin existencia aparece el aviso Sin existencia registrada | Boceto |
| Anulación con motivo | Vender, Ventas registradas, detalle de la venta, Anular venta. Una venta con devolución ya no se anula, y con la caja de hoy cerrada no se anula | Boceto |
| Devolución de uno o varios productos, con motivo, que resta de la caja del día | Detalle de la venta, Registrar devolución. Devuelve lo cobrado con su parte del descuento al total; en una venta a crédito rebaja primero el saldo del cliente. Lo que sale en efectivo aparece como Devoluciones en Caja. Con la caja de hoy cerrada no se puede devolver | Boceto |
| Consultar las ventas del día y buscar una venta por número o fecha | Vender, pestaña Ventas registradas | Boceto |

## Ticket (2.2)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Impresora térmica opcional, de 58 a 80 mm | Configuración (administrador), Ancho del ticket. La impresión real es de la Fase 8 | Boceto |
| Sucursal, fecha y hora, número, quién atendió, líneas, subtotal, descuentos, total, pago por método y cambio | Ticket que aparece al confirmar el cobro | Boceto |
| En crédito: cliente, pagado y a crédito | Ticket de una venta a crédito | Boceto |
| Reimpresión | Detalle de la venta, Reimprimir ticket | Boceto |
| Un solo formato, del ancho de la impresora | Ticket | Boceto |

## Crédito (2.3)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Cliente por nombre o número de identidad | Clientes con crédito, Cliente nuevo; búsqueda por nombre o identidad | Boceto |
| Venta total o parcial a crédito | Cobrar, A crédito (Alt+4): lo que no se paga queda a crédito | Boceto |
| Límite que avisa y deja decidir | Cobrar a crédito: aviso cuando el saldo pasa el límite; chip Pasa el límite en la lista | Boceto |
| Abonos con pago mixto, que suman al cierre del día | Ficha del cliente, Recibir abono; Abonos de clientes en Caja | Boceto |
| Saldo, compras y abonos | Ficha del cliente | Boceto |
| Editar datos y límite | Ficha del cliente, Editar datos y límite | Boceto |

## Productos e inventario (2.4)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Nombre, código, categoría, costo, precio, unidad y si vence | Entrada de mercadería, Producto nuevo | Boceto |
| Crear productos desde la sucursal | Entrada de mercadería, Producto nuevo | Boceto |
| Unidades de venta con su factor (saco = 100 lb, caja = 30 pastillas) | Detalle del producto, tabla de unidades; Cambiar precios, Agregar una unidad de venta | Boceto |
| Precio y unidad de venta por sucursal | Detalle del producto, Precio en esta sucursal y Cambiar precios | Boceto |
| Entrada de mercadería por lote con vencimiento y costo | Entrada de mercadería | Boceto |
| Primero vence, primero sale | Detalle del producto: los lotes van ordenados por vencimiento; la venta rebaja primero el que vence antes | Boceto |
| Ajustes con motivo | Detalle del producto, Ajuste de inventario | Boceto |
| Consultar las existencias al momento | Inventario | Boceto |
| Desactivar sin perder historial | Detalle del producto, Desactivar producto; filtro Desactivados en Inventario | Boceto |
| La carga inicial sale de la web temporal | Fase 15, migración | Fuera del boceto |

## Alertas (2.5)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Amarillo a 90 días, rojo a 30, vencido, por acabarse con un mínimo general | Inicio, Requiere atención; chips en Inventario | Boceto |
| Vencido se vende con aviso | Vender: al agregar un producto con lote vencido aparece Lote vencido | Boceto |
| Días y mínimo configurables | Configuración (administrador), Alertas | Boceto |
| Se ven en inicio y en la lista de productos | Inicio e Inventario, filtro Alerta | Boceto |

## Servicios (2.6)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Precio sugerido | Servicios | Boceto |
| Cambio al cobrar sin mínimo y registrado | Vender: precio editable del servicio; reporte Descuentos y devoluciones | Boceto |
| Sucursales donde se ofrece | Servicios, Se ofrece en esta sucursal. Un servicio que no se ofrece no aparece al vender | Boceto |
| Vacunación y desparasitación se cobran como producto | Las vacunas y el desparasitante de los datos de ejemplo son productos con lote | Boceto |

## Caja (2.7)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Apertura con fondo fijo | Caja, Abrir caja; también al intentar la primera venta o el primer abono | Boceto |
| Salidas para gastos con monto y motivo | Caja, Salida para gastos | Boceto |
| Resumen por método, abonos, gastos y efectivo esperado | Caja, Resumen del día | Boceto |
| Efectivo contado y diferencia | Caja, Cierre: la diferencia se calcula al escribir | Boceto |
| Un cierre por día; el cajero y el administrador lo reabren con motivo (decisión 15 del plan) | Caja, Cierres anteriores, Reabrir. Al cerrar otra vez, el cierre nuevo reemplaza al reabierto | Boceto |
| No se vende ni se recibe un abono sin caja abierta | Cobrar y Recibir abono piden abrir la caja | Boceto |

## Reportes (2.8)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Los 11 reportes | Reportes, selector Reporte. Ventas y Ganancia restan descuentos y devoluciones. La ganancia usa por ahora el costo del lote más antiguo; el costo del lote del que salió cada unidad es de la Fase 9 | Boceto |
| Por día, mes o rango | Reportes, selector Período | Boceto |
| En pantalla y en PDF o Excel | Reportes, tabla y botones Descargar PDF y Descargar Excel. La descarga real es de la Fase 9 | Boceto |

## Manual (2.9)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| Botón de ayuda en cada pantalla | Botón Ayuda arriba a la derecha: abre la página de la pantalla actual | Boceto |
| Una página por pantalla con capturas | Una página por pantalla, con la marca de captura pendiente (RD-13). Las capturas son de la Fase 14 | Boceto |
| Guías y recorridos guiados de las 7 tareas diarias | Ayuda, Guías de las tareas diarias (la lista). Los recorridos son de la Fase 11 | Boceto |
| Índice | Ayuda | Boceto |
| Sin internet | El manual va dentro del archivo, como irá dentro del instalador | Boceto |

La estructura completa del manual está en [`08_estructura_manual.md`](08_estructura_manual.md).

## Puestos y permisos (sección 5)

| Punto de la propuesta | Dónde se ve | Estado |
|---|---|---|
| El cajero y el administrador venden, cobran, dan descuentos, anulan, devuelven, crean productos, cambian precios, registran mercadería, hacen ajustes, abren y cierran caja | Todas las pantallas como cajero | Boceto |
| Usuarios, configuración de alertas y de la sucursal, solo administrador | Usuarios y Configuración aparecen en el menú solo como administrador; como cajero muestran que son del administrador | Boceto |
| Reabrir un cierre, el cajero y el administrador (decisión 15 del plan) | Caja, Cierres anteriores | Boceto |
| Los 11 reportes de la sucursal, con costo, ganancia y movimientos, para los dos puestos | Reportes, como cajero y como administrador | Boceto |
