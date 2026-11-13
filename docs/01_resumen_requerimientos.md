# Resumen de requerimientos

## Fuentes

- **[A12] a [A17]:** los 6 audios que el cliente le mandó a Moises (WA0012 a WA0017, 4 min 27 s). Se transcribieron con dos modelos de voz automáticos (ver `00_transcripciones.md`).
- **[Llamada]:** lo que Moises habló con el cliente en una llamada aparte.
- **[Moises]:** lo que Moises indica como requisito o decisión.
- **[Cuestionario]:** las 35 respuestas de Miguel Castro (`respuestas_cuestionario.md`), citadas como `C-<número>`.
- **[Propuesta]:** la propuesta final enviada al cliente (`propuesta/Propuesta_Sistema_Ventas_Inventario_final.pdf`), citada por sección.

Donde dos fuentes chocan, manda lo que decidió Moises en el plan (`06_plan_fases.md`, sección 9) y, después, la propuesta final. La columna **Estado** dice si cada requisito sigue igual (Sigue), cambió (Cambió) o se quitó (Quitado).

## 1. En una frase

Una aplicación de escritorio **sencilla y que se vea bien** para una **veterinaria con 3 sucursales** (Principal, Culuco y El Carbón), que reemplaza el libro manual: registra **ventas de productos y servicios**, al contado o a crédito, con pago mixto; imprime un **ticket opcional**; lleva el **inventario por lote con vencimiento**; avisa de lo **por vencer y por acabarse**; hace el **cierre de caja** diario y da **11 reportes**. Cada sucursal tiene su propia computadora con sus propios datos, **funciona sin internet** y **no comparte información** con las otras. **No emite factura fiscal.**

## 2. Contexto

- **Negocio:** veterinaria con 3 sucursales [A12, Llamada]. Venden **productos** (medicinas, vacunas, alimento, accesorios) y dan **servicios** (consulta, baño, cirugía, servicios de campo) [A13, Llamada, C-6, C-16].
- **Hoy:** todo se lleva **a mano**, las ventas en un libro [A14, Llamada].
- **Lo que más les preocupa:** la fecha de vencimiento *"representa un problema bastante grande"* [A13].
- **Equipo:** una computadora con Windows por sucursal, sin lector de código de barras ni impresora [C-1, C-2, C-3].
- **Personas:** Miguel Castro respondió el cuestionario [Cuestionario]. La propuesta pide que el cliente apruebe los bocetos antes de programar, sin nombrar a nadie [Propuesta 6]. En los audios se mencionan **David** [A13] y **Julio** [A16].

## 3. Requerimientos

### Sucursales y usuarios

| ID | Requerimiento | Fuente | Estado |
|---|---|---|---|
| R-01 | Sistema sencillo, pero que "se mire bien". | A12 | Sigue. |
| R-02 | Se usa en las **3 sucursales**. | A12 | Sigue. |
| R-03 | Cada persona entra con **su propio usuario y clave**. Puestos: cajero (también hace de encargado) y administrador. | A12, A15, C-32, Propuesta 4 | Cambió: antes era un usuario por sucursal. |
| R-04 | Cada sucursal es **autónoma**: su propio inventario, sus ventas y su cierre. Los datos **no se mezclan**. | A15, A17, Propuesta 3 | Sigue. |
| R-05 | Desde la oficina se ven las ventas, los cierres y el inventario de todas las sucursales. | A12, A16, Moises | **Quitado** en la propuesta final (3): cada sucursal ve solo lo suyo. |
| R-06 | Servidor central solo para la base de datos. | Moises | **Quitado**: no hay servidor central. |
| R-07 | Cada sucursal **trabaja sin internet**. | Moises, Propuesta 3 | Cambió: ya no sincroniza con nadie. Funciona aunque nunca tenga internet. |
| R-08 | El cliente paga el servidor por transferencia a Moises. | Moises | **Quitado**: no hay servidor que pagar. |

### Productos, servicios e inventario

| ID | Requerimiento | Fuente | Estado |
|---|---|---|---|
| R-09 | El inventario se **actualiza automáticamente**: una venta lo rebaja y una entrada lo suma. | A13 | Sigue. |
| R-10 | Cada producto lleva **nombre, código, categoría, costo, precio de venta, unidad** y si lleva vencimiento. El vencimiento se anota por lote al registrar mercadería. | A13, C-9, Propuesta 2.4 | Cambió: el vencimiento va en el lote, no en el producto. |
| R-11 | Alerta **amarilla** a 90 días del vencimiento, **roja** a 30 y **vencido**, que se vende con aviso. Días configurables. | A13, C-10, C-11, Propuesta 2.5 | Cambió: antes solo rojo. |
| R-12 | Alerta en rojo cuando un producto llega a la **cantidad mínima general**, la misma para todos. | Moises, C-12, Propuesta 2.5 | Cambió: antes era un mínimo por producto. |
| R-13 | Ver las existencias de cada producto de la sucursal al momento. | A15 | Sigue. |
| R-14 | **Servicios** con precio sugerido que se cambia al cobrar, **sin costo**, ofrecidos según la sucursal. | Moises, C-16 a C-18, Propuesta 2.6 | Cambió: ya no hay costo opcional. |

### Ventas y caja

| ID | Requerimiento | Fuente | Estado |
|---|---|---|---|
| R-15 | Registrar la venta **directo en el sistema**: productos y servicios en una misma venta. | A14, Moises | Sigue. |
| R-16 | Métodos de pago **efectivo, transferencia y tarjeta**, combinables en una venta, con cálculo del cambio. | A14, C-21, C-22 | Cambió: el cliente confirmó los tres métodos y se agregó el pago mixto. |
| R-17 | **Cierre de caja** diario por sucursal: fondo fijo, salidas para gastos, efectivo contado y diferencia. Un cierre por día. | A14, A15, A17, C-25 a C-28 | Cambió: se agregaron fondo fijo, salidas para gastos, diferencia y un cierre por día. |
| R-18 | No hay factura fiscal ni SAR. **Ticket interno opcional** en impresora térmica, sin impuestos. | Llamada, Propuesta 2.2, Moises | Cambió: antes no se imprimía nada. |

### Reportes

| ID | Requerimiento | Fuente | Estado |
|---|---|---|---|
| R-19 | Venta total del día y del mes. | A17 | Sigue, dentro del reporte de ventas. |
| R-20 | **11 reportes** en tabla, por día, mes o rango, con descarga en PDF y Excel. | Moises, C-30, Propuesta 2.8 | Cambió: sin comparativo entre sucursales y sin gráficas. |

### Agregados por el cuestionario, la propuesta final y Moises

Requisitos nuevos, que no estaban en los documentos anteriores. Por eso no llevan columna de estado.

| ID | Requerimiento | Fuente |
|---|---|---|
| R-21 | Vender por **fracción**: alimento por libra, pastillas sueltas. | C-8, Propuesta 2.1 y 2.4 |
| R-22 | **Precio de venta por sucursal** para un mismo producto. | C-13, Propuesta 2.4 |
| R-23 | **Descuentos** por porcentaje o monto, a un producto o al total, con registro de quién los dio. | C-23, Propuesta 2.1 |
| R-24 | **Ventas a crédito** a clientes registrados, con límite que avisa, abonos con pago mixto, saldo e historial. | C-24, Propuesta 2.3 |
| R-25 | **Anular** una venta con motivo y **devolver** productos de una venta. Nada se borra. | C-29, Propuesta 2.1 |
| R-26 | Vender un producto que está en el estante aunque el sistema no muestre existencias, dejando registro. | Propuesta 2.1 |
| R-27 | Entradas de mercadería **por lote** con vencimiento; se descuenta primero el lote que vence antes. | Propuesta 2.4 |
| R-28 | Ajustes de inventario con motivo: dañado, perdido, vencido. | Propuesta 2.4 |
| R-29 | **Manual de ayuda dentro de la app**: botón por pantalla, guías de las 7 tareas diarias, recorridos guiados, índice, sin internet. | Propuesta 2.9 |
| R-30 | **Auditoría** de cada venta, abono, descuento, cambio de precio, anulación, devolución, ajuste y cierre. | Propuesta 4 |
| R-31 | Puesta en marcha en las **3 sucursales a la vez**, con una etapa de prueba junto al libro. | C-35, Propuesta 5 |
| R-32 | La carga inicial del inventario sale de la **web temporal de inventario**, no de un Excel. | Moises (plan, decisión 8) |
| R-33 | Un **superadmin oculto** por sucursal, que solo consulta y maneja herramientas técnicas, y un usuario **Soporte técnico** que no inicia sesión y firma los arreglos que Moises haga directo en la base. Ninguno aparece en las pantallas del cajero y del administrador ni en el manual. | Moises (plan, decisión 4 y Fase 2) |

## 4. Decisiones que salen de estos requisitos

La arquitectura, el modelo de datos y las decisiones técnicas están en `06_plan_fases.md`. En resumen:

1. **Aplicación de escritorio** (Electron) con **SQLite** local en cada computadora. Sin servidor central ni sincronización entre sucursales.
2. **Respaldo cifrado en la nube**, administrado por Moises, que no aparece en pantallas ni en el manual (plan, sección 5). Moises lo acordó con el cliente fuera de la propuesta escrita, que dice lo contrario en su sección 3 ("No incluye copias de seguridad fuera de la computadora"); la decisión 1 del plan lo cambia.
3. **Dos alertas en rojo (R-11, R-12):** cada una lleva su etiqueta ("Por vencer" y "Por acabarse") y se muestran en la pantalla de inicio y en la lista de productos.
4. **Servicios sin costo (R-14):** el reporte de ganancia los muestra aparte y no los cuenta como 100 % de ganancia.
5. **Sin impuestos (R-18):** el precio registrado ya es el total (plan, decisión 7).

## 5. Pendiente

Nada del alcance queda abierto. Los detalles de cada pantalla se cierran con los bocetos de la Fase 0 y la aprobación por escrito del cliente.
