# Propuesta: alcance y reglas de negocio

Referencia técnica de lo que se vendió al cliente. La fuente es la propuesta final ([`propuesta/Propuesta_Sistema_Ventas_Inventario_final.pdf`](propuesta/Propuesta_Sistema_Ventas_Inventario_final.pdf)), con los cambios que decidió Moises en el plan ([`06_plan_fases.md`](06_plan_fases.md), sección 9). La arquitectura, el modelo de datos, las fases, el respaldo y los riesgos están en el plan; aquí no se repiten.

Lo que no aparece en la propuesta final no forma parte del sistema. Un cambio pedido después de aprobar los bocetos se anota como solicitud aparte, con su precio y su tiempo (propuesta, sección 6).

## 1. Resumen

Aplicación de escritorio para Windows, instalada en la única computadora de cada sucursal (Principal, Culuco y El Carbón). Reemplaza el libro de ventas. Cada sucursal guarda sus datos en su computadora, funciona sin internet y no comparte nada con las otras: no hay servidor central, vista de oficina ni reportes que junten sucursales.

Fuera de alcance: factura fiscal y SAR, contabilidad, planilla, tienda en línea, conexión con bancos o datáfonos, historial clínico de mascotas, aplicación para celular y acceso desde el navegador.

## 2. Alcance por módulo

| Módulo | Incluye | No incluye |
|---|---|---|
| Sucursales (3) | Instalación en la computadora con Windows de cada sucursal. Cada sucursal guarda en su computadora productos, precios, inventario, ventas, clientes con crédito, cierres y reportes. Vender, registrar mercadería y cerrar caja sin internet. | Compartir información entre sucursales. Consultar el sistema desde otra computadora, ni siquiera dentro de la red del local. Computadoras ni otro equipo. Aplicación para celular o tableta, o acceso desde el navegador. Pasar al sistema las ventas o el historial del libro: se empieza con el inventario contado al arrancar. Copias de seguridad fuera de la computadora: la propuesta escrita las excluye, pero la decisión 1 del plan agrega el respaldo en la nube, acordado por Moises con el cliente fuera de la propuesta (plan, sección 5). |
| Ventas (2.1) | Buscar producto o servicio por nombre o código. Productos y servicios en la misma venta. Cambiar la cantidad o quitar una línea antes de cobrar. Cantidades enteras o por fracción. Precio de la sucursal; en servicios, precio sugerido que se cambia al cobrar. Efectivo, transferencia y tarjeta, combinables, con cálculo del cambio. Descuento por porcentaje o monto, a una línea o al total, con quién lo dio. Venta sin existencia registrada, con registro de quién la hizo. Anulación con motivo. Devolución de uno o varios productos de una venta, con motivo, que resta de la caja del día. Consultar las ventas del día y buscar una venta por número o fecha. | Lector de código de barras, cliente o mascota en ventas de contado, cotizaciones, apartados, pedidos, promociones automáticas, cambio de producto como una sola operación. |
| Ticket (2.2) | Impresora térmica opcional, de 58 a 80 mm (80 mm por defecto). Sucursal, fecha y hora, número de venta, quién atendió, líneas, subtotal, descuentos, total, pago por método y cambio. En crédito: cliente, pagado y a crédito. Reimpresión. Un solo formato, del ancho de la impresora. | Impuestos (decisión 7 del plan: el precio ya es el total). Imprimir devoluciones, abonos, cierres o reportes. La impresora y el papel. Hoja carta. Envío por WhatsApp o correo. Logotipos o formatos de ticket distintos por sucursal. |
| Crédito (2.3) | Cliente por nombre o número de identidad. Venta total o parcial a crédito. Límite que avisa y deja decidir. Abonos con pago mixto, que suman al cierre del día. Saldo, compras y abonos. Editar datos y límite. | Intereses, mora, recordatorios, vencimiento de los créditos, plazos, cuotas, estados de cuenta impresos. Crédito a empresas o a proveedores. |
| Productos e inventario (2.4) | Nombre, código, categoría (medicinas, vacunas, alimento o accesorios), costo, precio, unidad y si vence. Crear productos desde la sucursal. Unidades de venta con su factor (saco = 100 lb, caja = 30 pastillas). Precio y unidad de venta por sucursal. Entrada de mercadería por lote con vencimiento y costo. Primero vence, primero sale. Ajustes con motivo. Consultar las existencias al momento. Desactivar sin perder historial. La carga inicial sale de la web temporal de inventario (decisión 8 del plan). | Pedidos a proveedores, órdenes de compra, cuentas por pagar, traslados entre sucursales, control de recetas o registros sanitarios, fotos, conteos dentro del sistema, etiquetas. |
| Alertas (2.5) | Amarillo a 90 días, rojo a 30, vencido (se vende con aviso), por acabarse con un mínimo general. Días y mínimo configurables. Se ven en inicio y en la lista de productos. | Avisos por mensaje o correo, mínimo por producto. |
| Servicios (2.6) | Precio sugerido, cambio al cobrar sin mínimo y registrado, sucursales donde se ofrece. Vacunación y desparasitación se cobran como producto. | Costo del servicio, veterinario que lo dio, agenda, descuento automático de productos, comisiones. |
| Caja (2.7) | Apertura con fondo fijo. Salidas para gastos con monto y motivo. Resumen por método, abonos, gastos y efectivo esperado. Efectivo contado y diferencia. Un cierre por día; solo el administrador lo reabre. No se vende ni se recibe un abono sin caja abierta (decisión 9 y Fase 7 del plan). | Turnos, contabilidad, depósitos, conciliación bancaria, entradas de efectivo distintas de ventas y abonos. |
| Reportes (2.8) | Los 11 de la sección 6 de este documento, por día, mes o rango, en pantalla y en PDF o Excel. | Estados financieros, contabilidad, planilla, declaraciones de impuestos, reportes entre sucursales, gráficas, reportes fuera de la lista, cambios de columnas después de aprobados, envío automático. |
| Manual (2.9) | Botón de ayuda en cada pantalla, una página por pantalla con capturas, guías y recorridos guiados de las 7 tareas diarias, índice, sin internet. | Videos, manual impreso, ayuda de funciones agregadas después. |

## 3. Un día normal

1. El cajero inicia sesión. Al intentar la primera venta o el primer abono, la app pide abrir caja con el fondo fijo ya escrito.
2. Llega mercadería: el cajero registra la entrada con lote, vencimiento y costo.
3. Durante el día vende productos y servicios, al contado o a crédito, y recibe abonos. El inventario baja solo. Inicio muestra lo por vencer y lo por acabarse.
4. Si saca efectivo para un gasto, lo registra como salida con su motivo.
5. Al cerrar, la app muestra lo vendido por método, los abonos, las salidas y el efectivo esperado. El cajero escribe el efectivo contado y la app calcula la diferencia.
6. El administrador consulta los reportes de su sucursal.

## 4. Reglas de negocio

| Regla | Detalle |
|---|---|
| Inventario por lote | Cada entrada crea un lote con su vencimiento y su costo. La existencia es la suma de los movimientos (RD-28). |
| Primero vence, primero sale | Al vender, la app descuenta primero el lote que vence antes, sin que el cajero elija. Si una línea toma de dos lotes, se reparte sola. |
| Ganancia exacta | La ganancia de cada línea usa el costo del lote del que salió. |
| Precio y costo del momento | La línea de venta guarda precio, costo y descuento del momento. Un cambio de precio no altera reportes pasados. |
| Fracciones | Cantidades en milésimas de la unidad base y dinero en centavos, siempre enteros (RD-26). |
| Venta sin existencia | Si el producto está en el estante pero la app no muestra existencia, la venta suma esa cantidad y la rebaja, con un movimiento propio y el usuario que lo hizo. |
| Vencido | Se vende con un aviso que hay que confirmar. |
| Anular y devolver | Nada se borra (RD-27). La anulación pide motivo, devuelve los productos a su lote y, si era a crédito, quita el monto del saldo. La devolución puede ser de uno o varios productos de la venta, pide motivo y resta de la caja del día. |
| Crédito | El saldo se calcula con ventas a crédito y abonos; no se edita. Pasar el límite muestra un aviso y quien vende decide. |
| Caja | Un cierre por día, con la fecha local (RD-36). Un cierre hecho no se cambia; solo el administrador lo reabre y queda en la auditoría. |
| Servicios | Sin lote, vencimiento, existencia ni costo. En el reporte de ganancia van aparte. |
| Impuestos | No hay. El precio registrado ya es el total. |

## 5. Puestos y permisos

| Acción | Cajero | Administrador |
|---|:---:|:---:|
| Vender al contado y a crédito, recibir abonos, imprimir ticket | Sí | Sí |
| Dar descuentos, anular ventas, registrar devoluciones | Sí | Sí |
| Crear productos, cambiar precios | Sí | Sí |
| Registrar mercadería, hacer ajustes de inventario | Sí | Sí |
| Abrir y cerrar caja, registrar salidas para gastos | Sí | Sí |
| Ver alertas, inventario, costo y ganancia | Sí | Sí |
| Usuarios, configuración de alertas y de la sucursal (días de alerta, cantidad mínima, fondo fijo, ancho del ticket) | No | Sí |
| Reabrir un cierre | No | Sí |
| Todos los reportes | Pendiente de confirmar con Moises | Sí |

El cajero ve el resumen de su cierre en la pantalla de caja. Pendiente de confirmar con Moises: qué reportes ve el cajero. La propuesta (sección 4) da todos los reportes al administrador y deja al cajero ver el costo y la ganancia de los productos, como pidió el cliente (C-33), pero no dice si eso incluye el reporte de ganancia u otros. Los bocetos muestran los reportes solo al administrador, y eso queda por confirmar al aprobarlos.

La propuesta no incluye otros puestos, permisos a la medida de cada persona ni entrar con huella, tarjeta o reconocimiento de rostro (propuesta, sección 4).

Además, sin aparecer en las pantallas del cajero y del administrador ni en el manual (plan, Fase 2):

- Un **superadmin** oculto por sucursal, que solo consulta los datos del negocio y maneja herramientas técnicas (respaldo, modo pruebas, migración inicial, paso a uso normal y, al instalar, nombre de la sucursal; plan, Fase 12). La capa de datos le rechaza cualquier cambio a datos del negocio. No deja auditoría (excepción a RD-33 en [`excepciones.md`](excepciones.md)).
- Un usuario **Soporte técnico** (`soporte`) que no puede iniciar sesión. Es el autor de los arreglos que Moises haga directo en la base y de los movimientos de la migración inicial y del paso a uso normal.

La auditoría registra con usuario y hora cada venta, abono, descuento, cambio de precio, anulación, devolución, ajuste y cierre (RD-33).

## 6. Reportes

| # | Reporte | Qué muestra |
|---|---|---|
| 1 | Cierre de caja | Lo vendido por método de pago, los abonos, las salidas de efectivo, el efectivo esperado, el contado y la diferencia. |
| 2 | Ventas | Ventas del día, del mes o de un rango, separando productos y servicios. |
| 3 | Ganancia | Lo vendido menos lo que costó, por producto y por período. Los servicios van aparte. |
| 4 | Cuentas por cobrar | Saldo de cada cliente con crédito, sus compras a crédito y sus abonos. |
| 5 | Inventario | Existencias de cada producto y su valor en mercadería. |
| 6 | Por vencer y vencidos | Qué vence pronto y cuánto dinero representa. |
| 7 | Por acabarse | Qué productos hay que pedir. |
| 8 | Más vendidos | Lo que más se vende y lo que no se mueve. |
| 9 | Descuentos y devoluciones | Descuentos dados, quién los dio, devoluciones y precios de servicios cambiados al cobrar. |
| 10 | Salidas de caja | Efectivo que salió para gastos, con monto y motivo. |
| 11 | Pérdidas y ajustes | Lo que se rebajó del inventario y por qué motivo. |

## 7. Puesta en marcha y aceptación

La instalación es en las 3 sucursales a la vez, en modo pruebas, junto al libro (propuesta, sección 5; plan, sección 7). El sistema se considera entregado cuando pasa al uso normal en las 3 sucursales, con o sin impresora térmica (propuesta, sección 8). La propuesta (5.1) solo pide usar el sistema junto al libro hasta que los cierres de caja cuadren.

No incluye (propuesta, 5.3 y 9): hacer el conteo físico del inventario, que lo hace el personal de cada sucursal, ni capacitar al personal que entre después del arranque.

Lista interna de comprobación. No sale de la propuesta ni es condición de entrega; sirve para comprobar el sistema antes del paso al uso normal. En cada sucursal, durante varios días seguidos:

1. Todas las ventas se registraron en la app y el cierre cuadró con el libro, o la diferencia quedó explicada.
2. Un lote cercano a vencer aparece en amarillo o rojo y la app vendió primero el lote que vence antes.
3. Una venta anulada devolvió los productos al inventario y, si era a crédito, bajó el saldo del cliente.
4. Una venta con un servicio y un producto rebajó solo el producto, y los reportes mostraron cada uno por separado.
5. Un abono se restó del saldo del cliente y se sumó al cierre del día.
6. Los totales del día y del mes de los reportes coinciden con el libro.
