# VeterinariaAPP

Sistema de ventas, inventario y reportes para una veterinaria con 3 sucursales.

- Vende **productos y servicios**, con método de pago y cierre de caja por sucursal.
- Inventario por lote con **alertas en rojo** por vencimiento próximo y por stock bajo.
- Cada sucursal **trabaja sin internet** y sincroniza con un **servidor central** donde la oficina ve todo.
- **No imprime ni emite factura fiscal**: es de uso interno, para control y reportes.

**Estado:** el sistema completo está en diseño. Ya funciona la web temporal de inventario (`inventario-temporal/`).

## Inventario temporal (`inventario-temporal/`)

Web de inventario por sucursal que se usa mientras se desarrolla el sistema completo. Ver [`inventario-temporal/README.md`](inventario-temporal/README.md) y la guía [`docs/despliegue-inventario-temporal.md`](docs/despliegue-inventario-temporal.md).

## Documentos (`docs/`)

| Archivo | Para qué |
|---|---|
| [`04_resumen_y_preguntas_cliente.md`](docs/04_resumen_y_preguntas_cliente.md) | **Lo que se le envía al cliente:** resumen, cómo funcionaría, cómo se paga el servidor y 28 preguntas. |
| [`01_resumen_requerimientos.md`](docs/01_resumen_requerimientos.md) | Requisitos numerados (R-01 a R-20) con su fuente: audios, llamada o indicación de Moises. |
| [`03_propuesta.md`](docs/03_propuesta.md) | Referencia técnica: alcance, reglas de negocio, modelo de datos, arquitectura con sincronización, fases, riesgos y criterios de aceptación. |
| [`02_preguntas_cliente.md`](docs/02_preguntas_cliente.md) | Lista larga de preguntas con el porqué de cada una (respaldo del 04). |
| [`05_reglas_desarrollo.md`](docs/05_reglas_desarrollo.md) | Reglas de desarrollo que siguen todos los cambios (código, pantallas, pruebas, guías). |
| [`00_transcripciones.md`](docs/00_transcripciones.md) | Transcripción automática de los 6 audios del cliente (WA0012 a WA0017). |
