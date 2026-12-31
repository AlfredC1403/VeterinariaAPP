# VeterinariaAPP

Sistema de ventas e inventario para una veterinaria con 3 sucursales.

- Aplicación de escritorio para Windows, instalada en la computadora de cada sucursal, con sus datos en SQLite. Funciona sin internet y no comparte datos entre sucursales.
- Ventas de productos y servicios, al contado o a crédito, con pago mixto, descuentos, anulaciones y devoluciones.
- Inventario por lote con vencimiento, alertas de lo por vencer y lo por acabarse, y cierre de caja diario.
- Ticket opcional en impresora térmica, 11 reportes con descarga en PDF y Excel, y manual de ayuda dentro de la app.
- Uso interno: no emite factura fiscal.

**Estado:** Fase 14 del plan terminada (manual con una captura de cada pantalla, dentro de la aplicación de escritorio en `app-escritorio/`, versión 1.0.0). Sigue la Fase 15, migración desde la web temporal. Ya funciona la web temporal de inventario (`inventario-temporal/`).

## App de escritorio (`app-escritorio/`)

Aplicación con Electron y SQLite que guarda en la computadora sin internet. Tiene el inicio de sesión con usuario y clave, Usuarios, Auditoría y Configuración de la sucursal, el catálogo de productos y servicios, el inventario por lotes con entradas y ajustes, la pantalla Vender, que se usa entera con el teclado, Ventas registradas, con anulaciones y devoluciones, Clientes con crédito, con la venta a crédito, el saldo de cada cliente y sus abonos, Caja, con la apertura, las salidas para gastos y el cierre del día, el ticket de venta, con la pantalla Impresora y la reimpresión, y los 11 reportes, con descarga en PDF y Excel. También tiene la ayuda, los recorridos guiados, la copia diaria y el instalador para Windows, que también actualiza; la instalación se explica en [`docs/instalacion-app-escritorio.md`](docs/instalacion-app-escritorio.md). Ver [`app-escritorio/README.md`](app-escritorio/README.md) y los cambios por versión en [`app-escritorio/NOVEDADES.md`](app-escritorio/NOVEDADES.md).

## Inventario temporal (`inventario-temporal/`)

Web de inventario que se usa mientras se desarrolla el sistema completo:

- Sucursales Principal, Culuco y El Carbón, cada una con su propio catálogo de productos.
- Tres roles: un cajero por sucursal, el administrador del dueño (registra productos, entradas y salidas en cualquier sucursal) y el superadmin del programador, que crea usuarios y sucursales.
- Entradas por lote con vencimiento, salidas que descuentan primero el lote que vence antes, aviso de lote vencido, alertas de vencimiento y existencia baja, anulaciones con motivo y auditoría.
- Entradas y salidas sin internet, que se suben solas al volver la conexión.
- Bloqueo del usuario por equipo tras 5 contraseñas equivocadas, y en todos los equipos si se bloquea en 3.

Ver [`inventario-temporal/README.md`](inventario-temporal/README.md), la guía de despliegue [`docs/despliegue-inventario-temporal.md`](docs/despliegue-inventario-temporal.md) y los cambios por versión en [`inventario-temporal/NOVEDADES.md`](inventario-temporal/NOVEDADES.md).

## Documentos (`docs/`)

| Archivo | Para qué |
|---|---|
| [`06_plan_fases.md`](docs/06_plan_fases.md) | Plan de desarrollo: decisiones técnicas, modelo de datos, respaldo, las 16 fases con sus pruebas y ayudas, y riesgos. |
| [`bocetos/designs/`](docs/bocetos/designs/) | Bocetos navegables de la aplicación para que el cliente apruebe las pantallas, uno por diseño propuesto (Actual, Terracota y Verde). El cliente eligió Terracota con los colores de Actual. Cada archivo se abre con doble clic; el administrador también los ve en la web temporal, en Diseños. Cómo generarlos en [`bocetos/README.md`](docs/bocetos/README.md). |
| [`07_trazabilidad_bocetos.md`](docs/07_trazabilidad_bocetos.md) | Cada punto "Incluye" de la propuesta y dónde se ve en los bocetos. |
| [`08_estructura_manual.md`](docs/08_estructura_manual.md) | Partes del manual: una página por pantalla, una guía por tarea diaria y el índice. |
| [`03_propuesta.md`](docs/03_propuesta.md) | Alcance por módulo, reglas de negocio, permisos, reportes y aceptación, según la propuesta final. |
| [`propuesta/Propuesta_Sistema_Ventas_Inventario_final.pdf`](docs/propuesta/Propuesta_Sistema_Ventas_Inventario_final.pdf) | Propuesta final enviada al cliente. |
| [`01_resumen_requerimientos.md`](docs/01_resumen_requerimientos.md) | Requisitos numerados (R-01 a R-33) con su fuente y si siguen, cambiaron o se quitaron. |
| [`respuestas_cuestionario.md`](docs/respuestas_cuestionario.md) | Las 35 respuestas del cliente al cuestionario. |
| [`05_reglas_desarrollo.md`](docs/05_reglas_desarrollo.md) | Reglas de desarrollo que siguen todos los cambios (código, pantallas, pruebas, guías). |
| [`excepciones.md`](docs/excepciones.md) | Excepciones a las reglas de desarrollo pedidas por Moises. |
| [`despliegue-inventario-temporal.md`](docs/despliegue-inventario-temporal.md) | Instalación de la web temporal de inventario en un VPS con Ubuntu: dominio, base de datos, HTTPS y respaldo diario. |
| [`marca/README.md`](docs/marca/README.md) | Logo, icono y cómo se generan sus archivos. |

Documentos históricos, anteriores a la propuesta final. Describen un servidor central con sincronización que ya no forma parte del sistema:

| Archivo | Para qué |
|---|---|
| [`04_resumen_y_preguntas_cliente.md`](docs/04_resumen_y_preguntas_cliente.md) | Primer resumen y 28 preguntas que se enviaron al cliente. |
| [`02_preguntas_cliente.md`](docs/02_preguntas_cliente.md) | Lista larga de preguntas con el porqué de cada una. |
| [`00_transcripciones.md`](docs/00_transcripciones.md) | Transcripción automática de los 6 audios del cliente (WA0012 a WA0017). |
