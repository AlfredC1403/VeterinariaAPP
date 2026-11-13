# Estructura del manual

Cómo se organiza el manual de la aplicación (propuesta, punto 2.9). Lo define la Fase 0 del plan ([`06_plan_fases.md`](06_plan_fases.md)); los bocetos ([`bocetos/bocetos.html`](bocetos/bocetos.html)) ya lo muestran con el botón Ayuda y la sección Ayuda.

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
2. Captura de la pantalla. Hasta la Fase 14 va una marca de texto (RD-13), por ejemplo `[Captura pendiente: Pantalla de venta con dos productos y un servicio agregados]`.
3. Pasos: lista numerada, una acción por paso.
4. Campos obligatorios.
5. Mensajes que pueden aparecer: el texto exacto que muestra la app y, si no lo dice el mensaje, cómo corregirlo.
6. Atajos de teclado, solo en la página de Vender (RD-24).

Los textos son impersonales, sin tú ni usted (RD-22): "Tocar Cobrar", "Ingresar la cantidad".

## Páginas por pantalla

| Página | Pantalla | Fase que la escribe |
|---|---|---|
| Iniciar sesión | Inicio de sesión y cambio de contraseña | 2 |
| Inicio | Resumen del día, caja y alertas | 4 |
| Vender | Venta nueva, cobro y ticket | 5 y 8 |
| Ventas registradas | Búsqueda, detalle, reimpresión, devolución y anulación | 5 |
| Inventario | Lista de productos con existencias y alertas | 4 |
| Detalle del producto | Lotes, precios, edición, ajuste y desactivación | 3 y 4 |
| Entrada de mercadería | Entrada por lote y producto nuevo | 4 |
| Servicios | Precio sugerido y si se ofrece en la sucursal | 3 |
| Clientes con crédito | Lista y cliente nuevo | 6 |
| Ficha del cliente | Saldo, compras, abonos y edición | 6 |
| Caja | Apertura, salidas, resumen, cierre y reapertura | 7 |
| Reportes | Los 11 reportes, período y descarga | 9 |
| Usuarios | Solo administrador | 2 |
| Configuración | Solo administrador | 2 y 4 |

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

El texto de cada guía se escribe con la fase de su pantalla principal. Los recorridos guiados son de la Fase 11 y las capturas de la Fase 14.

## Lo que no aparece en el manual

El superadmin, el usuario Soporte técnico y el respaldo en la nube no se mencionan en ninguna página ni guía (plan, decisiones 1 y 4).
