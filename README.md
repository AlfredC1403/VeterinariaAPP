# VeterinariaAPP

Sistema de ventas, inventario y reportes para una veterinaria con 3 sucursales.

- Vende **productos y servicios**, con método de pago y cierre de caja por sucursal.
- Inventario por lote con **alertas en rojo** por vencimiento próximo y por stock bajo.
- Cada sucursal **trabaja sin internet** y sincroniza con un **servidor central** donde la oficina ve todo.
- **No imprime ni emite factura fiscal**: es de uso interno, para control y reportes.

**Estado:** el sistema completo está en diseño. Ya funciona la web temporal de inventario (`inventario-temporal/`).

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
| [`04_resumen_y_preguntas_cliente.md`](docs/04_resumen_y_preguntas_cliente.md) | **Lo que se le envía al cliente:** resumen, cómo funcionaría, cómo se paga el servidor y 28 preguntas. |
| [`01_resumen_requerimientos.md`](docs/01_resumen_requerimientos.md) | Requisitos numerados (R-01 a R-20) con su fuente: audios, llamada o indicación de Moises. |
| [`03_propuesta.md`](docs/03_propuesta.md) | Referencia técnica: alcance, reglas de negocio, modelo de datos, arquitectura con sincronización, fases, riesgos y criterios de aceptación. |
| [`02_preguntas_cliente.md`](docs/02_preguntas_cliente.md) | Lista larga de preguntas con el porqué de cada una (respaldo del 04). |
| [`05_reglas_desarrollo.md`](docs/05_reglas_desarrollo.md) | Reglas de desarrollo que siguen todos los cambios (código, pantallas, pruebas, guías). |
| [`00_transcripciones.md`](docs/00_transcripciones.md) | Transcripción automática de los 6 audios del cliente (WA0012 a WA0017). |
| [`despliegue-inventario-temporal.md`](docs/despliegue-inventario-temporal.md) | Instalación de la web temporal de inventario en un VPS con Ubuntu: dominio, base de datos, HTTPS y respaldo diario. |
| [`excepciones.md`](docs/excepciones.md) | Excepciones a las reglas de desarrollo pedidas por Moises. |
| [`marca/README.md`](docs/marca/README.md) | Logo, icono y cómo se generan sus archivos. |
