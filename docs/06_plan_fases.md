# Plan de desarrollo por fases: sistema de ventas e inventario

Versión 5 · 2026-11-16 · Incluye las respuestas de Moises a las decisiones de las versiones 1 y 2, la migración desde la web temporal movida al final (decisión 13) y el diseño que eligió el cliente (decisión 14).

Este plan cubre lo que promete la propuesta final al cliente ([`propuesta/Propuesta_Sistema_Ventas_Inventario_final.pdf`](propuesta/Propuesta_Sistema_Ventas_Inventario_final.pdf), noviembre de 2026), con las respuestas del cuestionario ([`respuestas_cuestionario.md`](respuestas_cuestionario.md)), las reglas de desarrollo ([`05_reglas_desarrollo.md`](05_reglas_desarrollo.md), citadas como RD-xx) y lo que decidió Moises (sección 9).

## 1. Qué se construye

Una aplicación de escritorio para Windows que se instala en la única computadora de cada sucursal (Principal, Culuco y El Carbón). Cada computadora guarda sus propios datos y funciona sin internet, incluso si una sucursal no vuelve a tener conexión nunca. Las sucursales no comparten información entre sí: no hay servidor central, ni vista de oficina, ni reportes que junten sucursales.

Módulos que promete la propuesta:

| Sección de la propuesta | Módulo |
|---|---|
| 2.1 | Ventas de productos y servicios, cantidades por fracción, descuentos, pago mixto con cálculo del cambio, venta sin existencia registrada, anulaciones y devoluciones. |
| 2.2 | Ticket en impresora térmica, opcional, con reimpresión. Sin opción de impuestos (decisión de Moises, sección 9). |
| 2.3 | Clientes con crédito, límite con aviso, abonos con pago mixto, saldo e historial. |
| 2.4 | Productos con categoría, unidades y fracciones, precio por sucursal, entradas por lote con vencimiento, primero vence primero sale, ajustes con motivo. La carga inicial sale de la web temporal de inventario, no de un Excel (decisión de Moises). |
| 2.5 | Alertas: amarillo a 90 días, rojo a 30, vencido (se vende con aviso) y cantidad mínima general. Días y mínimo configurables. |
| 2.6 | Servicios con precio sugerido que se cambia al cobrar, ofrecidos según la sucursal. |
| 2.7 | Caja: apertura con fondo fijo, salidas para gastos, cierre con efectivo contado y diferencia, un cierre por día. La propuesta dice que solo el administrador reabre; por la decisión 15, también lo hace el cajero. |
| 2.8 | 11 reportes en tabla, por día, mes o rango, con descarga en PDF y Excel. |
| 2.9 | Manual dentro de la app: botón de ayuda por pantalla, una página por pantalla con capturas, guías de las 7 tareas diarias, recorridos guiados, índice, funciona sin internet. |
| 4 | Puestos: cajero y administrador. Auditoría de cada operación. |
| 5 | Instalación en las 3 sucursales a la vez, prueba en paralelo con el libro y paso al uso normal. |

Además, por decisión de Moises (no aparece en las pantallas ni en el manual):

- **Respaldo silencioso en la nube**, cifrado (sección 5). El cliente sabe que existe y acordó que restaurar desde ese respaldo tiene un costo aparte.
- **Superadministrador oculto** en cada computadora, igual al superadmin de la web temporal. Solo consulta los datos del negocio y maneja las herramientas técnicas; no puede crear, cambiar ni anular nada de lo que hace el cajero (Fase 2).
- **Modo pruebas** durante la etapa de prueba: lo que se registra se conserva, y al pasar al uso normal Moises decide con Miguel qué se lleva (sección 7).
- **Actualizaciones solo con el instalador**: no hay actualización automática (Fase 12).

### Lo que cambió respecto a los documentos anteriores

`docs/01_resumen_requerimientos.md`, `docs/03_propuesta.md` y el `README.md` describían una arquitectura con servidor central, sincronización y vista de oficina. La propuesta final la quitó. La Fase 0 actualizó esos documentos para que ningún agente construya algo que ya no se vendió.

| Antes (03_propuesta) | Ahora (propuesta final y decisiones de Moises) |
|---|---|
| Servidor central y sincronización | Cada sucursal sola, sin compartir datos |
| Sin impresión | Ticket térmico opcional, 80 mm por defecto |
| Crédito después del MVP | Crédito incluido |
| Cajero, encargado y administrador | Cajero (también hace de encargado), administrador y superadministrador oculto |
| Comparativo entre sucursales | No incluido |
| Carga inicial desde Excel | Inventario migrado desde la web temporal |
| Copia diaria local | Copia diaria local y respaldo silencioso en la nube |

## 2. Decisiones técnicas

| Tema | Decisión | Por qué |
|---|---|---|
| Aplicación | **Electron** con interfaz web y proceso principal en Node.js 22. Confirmado por Moises. | Reutiliza de la web temporal los tokens de diseño, los componentes propios, las funciones de dinero, cantidades, vencimiento y FEFO, y las pruebas con Playwright. |
| Base de datos | **SQLite** en modo WAL con `synchronous=FULL`, en una carpeta de datos fuera de la carpeta del programa. Acceso con `better-sqlite3`. | Ver la comparación con PostgreSQL abajo. |
| Todo local | Fuentes, imágenes, iconos, logo y manual van dentro del instalador. Ninguna pantalla carga nada de internet. | Puede haber sucursales sin internet por meses o siempre. Una prueba de punta a punta bloquea toda la red y recorre la app entera. |
| Dinero | Entero en centavos (`L 1,250.00` = `125000`). | RD-26. |
| Cantidades | Entero en milésimas de la unidad base (`2.5 lb` = `2500`). | RD-26. Cubre libras y pastillas sueltas sin flotantes. |
| Identificadores | UUID generado al crear cada registro, más un número de venta correlativo por sucursal para mostrar (`P-000123`). | RD-30: un doble clic o un reintento no duplica la venta. |
| Fechas | Se guardan en UTC y se muestran en la hora de Honduras (UTC-6). El cierre usa la fecha local. | RD-36. |
| Migraciones | Archivos SQL numerados, aplicados por el instalador al actualizar, con copia de la base antes de aplicar. | RD-38 y RD-34. |
| Instalador | `electron-builder` con instalador NSIS para Windows 10 y 11. Instala y actualiza, nunca borra datos (Fase 12). | Decisión de Moises: las actualizaciones llegan solo con el instalador. |
| Pruebas | `node:test` para unitarias e integración, Playwright en modo Electron para punta a punta, y CI en `windows-latest`. | Mismas herramientas que ya usa el repo. |
| Repo | Carpeta nueva `app-escritorio/` junto a `inventario-temporal/`, con su propio flujo de CI. | La web temporal sigue en uso mientras se construye la app. |

Cada dependencia nueva se justifica en su PR (RD-40). Las previstas: `electron`, `electron-builder`, `better-sqlite3`, una librería para escribir Excel (o un generador propio de `.xlsx` si sale corto) y el cliente de la API de Google Drive u OneDrive.

### SQLite o PostgreSQL

Moises preguntó si SQLite aguanta miles de ventas al mes durante 5 años, o si conviene instalar PostgreSQL. Se hizo una prueba con SQLite (WAL, `synchronous=FULL`) con este volumen, que es más de lo que se espera de una sucursal:

- 360,000 ventas (6,000 al mes por 60 meses), 1,080,000 líneas de venta, 1,080,000 movimientos de inventario, 360,000 pagos, 360,000 registros de auditoría, 500 productos.

| Medición | Resultado |
|---|---|
| Tamaño de la base a los 5 años | 929 MB |
| Total vendido en un mes | 1 ms |
| Ventas por producto de un mes | 21 ms |
| Ventas por producto de un año | 245 ms |
| Existencia de los 500 productos sumando 1 millón de movimientos | 1,533 ms sin índice adecuado; **61 ms** con un índice `(item_id, qty)` |
| Kardex de un producto | menos de 1 ms |
| Buscar una venta por número | 16 ms sin índice; menos de 1 ms con índice único |
| Copia completa de la base | 3.3 s |
| Comprobación de integridad | 16 s |
| Copia comprimida | 365 MB |

La prueba corrió en el contenedor de desarrollo; en la computadora de una sucursal puede tardar de 2 a 4 veces más, y aun así queda bajo un segundo para lo que se usa al vender. La Fase 13 lo repite en una computadora como las de la sucursal.

Conclusión: **SQLite es la mejor opción para este caso.** Detalle:

| Tema | SQLite (WAL, `synchronous=FULL`) | PostgreSQL instalado en cada PC |
|---|---|---|
| Pérdida de datos | Con `synchronous=FULL`, una venta confirmada sobrevive a un corte de luz. Lo que no se confirmó se descarta completo. Es la base más usada del mundo en equipos que se apagan sin aviso. | También es seguro ante cortes, pero corre como servicio de Windows que puede no arrancar, quedarse sin espacio en su propia carpeta o romperse con una actualización de Windows. |
| Crecimiento | 1 GB en 5 años con volumen alto. El límite real de SQLite está en terabytes. | Igual de cómodo con este volumen. |
| Índices | Los mismos índices B-tree que PostgreSQL. La prueba mostró que con índices bien puestos todo queda en milisegundos. | Igual. |
| Instalación | Un archivo dentro de la carpeta de datos. Nada que configurar. | Un servicio, un puerto, un usuario y una clave en cada PC. Complica el instalador de "solo dar siguiente". |
| Actualizar | La app aplica sus migraciones. | Cambiar de versión mayor de PostgreSQL exige exportar y volver a importar. |
| Respaldo | Copia en línea con la API de respaldo, sin detener la app. | `pg_dump`, que hay que instalar y vigilar. |
| Cuándo convendría PostgreSQL | | Si un día varias computadoras de la misma sucursal vendieran a la vez sobre la misma base. La propuesta no lo incluye. |

Lo que la prueba deja como reglas de diseño:

- Índice para cada consulta frecuente: ventas por fecha, líneas por venta y por producto, movimientos por producto y por lote, número de venta único, pagos por venta. La existencia se calcula con un índice que cubre `(item_id, qty)`, sin tabla de saldos aparte (RD-28 sigue intacta).
- Las tablas no se purgan nunca (RD-27). Con lo medido no hace falta.
- La copia comprimida de 365 MB es demasiado para subirla entera cada día. Por eso el respaldo en la nube sube solo los cambios (sección 5).

## 3. Modelo de datos (nombres en inglés, RD-43)

| Tabla | Para qué |
|---|---|
| `branch_settings` | Datos de esta sucursal: nombre, fondo fijo, días de alerta, cantidad mínima, impresora y ancho del ticket, modo pruebas. Una sola fila. |
| `users`, `login_attempts` | Usuarios con rol `cajero`, `administrador` o `superadmin`, clave con hash, bloqueos. Incluye un usuario `soporte` sin clave ni acceso a la app, que solo sirve como autor de los arreglos que Moises haga directo en la base. |
| `audit_log` | Auditoría (RD-33). Solo se agregan filas; disparadores de SQLite impiden `UPDATE` y `DELETE`. No registra al superadmin. |
| `categories`, `units` | Catálogos, con desactivar en lugar de borrar. |
| `items` | Productos y servicios en una tabla, con `kind`. Código, nombre, categoría, costo, precio, unidad base, si vence, activo. |
| `item_sale_units` | Unidades de venta de un producto con su factor (saco = 100 lb, caja = 30 pastillas) y su precio. |
| `lots` | Lote con vencimiento y costo. |
| `inventory_movements` | Entrada, venta, devolución, ajuste, anulación, venta sin existencia, inventario inicial migrado. El stock es la suma (RD-28). |
| `sales`, `sale_lines`, `sale_line_lots` | Venta, sus líneas con precio, costo y descuento del momento, y de qué lotes salió cada línea. |
| `payments` | Pagos de una venta o de un abono, por método. Permite pago mixto. |
| `returns`, `return_lines` | Devoluciones parciales. |
| `customers`, `credit_payments` | Clientes con crédito y abonos. El saldo se calcula, no se guarda editable. |
| `cash_sessions`, `cash_withdrawals` | Apertura y cierre del día, salidas de efectivo para gastos, reaperturas. |
| `error_log` | Errores con fecha, usuario y pantalla (RD-35). |
| `backup_state` | Estado interno del respaldo: hasta qué cambio se subió, último paquete confirmado, reintentos. No se muestra en pantallas. |

Las tablas que cambian (productos, clientes, configuración, usuarios) llevan `updated_at` y un contador de cambios, para que el respaldo sepa qué filas subir.

## 4. Cómo se trabaja cada fase

Todas las fases siguen el mismo ciclo, que sale de las reglas.

1. **Un PR por cambio** (RD-08), con sus pruebas unitarias (RD-09) y de integración si toca la base (RD-10).
2. **Cuatro roles por PR** (RD-06): desarrollador, revisor funcional, revisor de código y validador, cada uno en un agente distinto. El resumen de las revisiones va en la descripción del PR.
3. **Fusión automática** cuando el validador cerró sus hallazgos y el CI está en verde (RD-44).
4. **Cada fase cierra con su prueba integral**: una o varias pruebas de punta a punta que recorren los flujos completos de la fase sobre la app instalada en Windows, encadenados con lo de fases anteriores. Por ejemplo, la prueba integral de la Fase 7 hace entrada de mercadería, ventas con pago mixto, una devolución, un abono, una salida para gastos y el cierre, y comprueba que el efectivo esperado cuadra al centavo.
5. **Cada fase escribe sus páginas de ayuda, solo texto** (RD-11, RD-12): para qué sirve la pantalla, pasos, campos obligatorios y mensajes de validación, con la marca `[Captura pendiente: ...]` donde irá cada captura (RD-13). Las capturas se agregan en la Fase 14.
6. **Cada fase agrega sus novedades** al archivo de cambios de la app, en lenguaje del cliente (RD-42).
7. **Al cerrar la fase**, un PR corto de cierre que deja la prueba integral en el CI, revisa que la ayuda de cada pantalla nueva existe, actualiza este plan si algo cambió y pone al día la línea **Estado** del `README.md`.

**Criterio de salida común a todas las fases:** pruebas en verde (incluida la integral), cobertura de lógica de negocio de al menos 80 % (RD-10), ayudas escritas con sus marcas de captura, novedades al día, ningún `TODO` sin tarea (RD-07) y todos los PR fusionados.

## 5. Respaldo silencioso en la nube

Moises ya lo acordó con el cliente: los datos de cada sucursal quedan respaldados y cifrados en Google Drive o en OneDrive, administrados por Moises. Si algún día necesitan restaurar, ese servicio se cobra aparte. Por eso nada en la app ni en el manual muestra o menciona el respaldo. Este acuerdo no está en la propuesta escrita, que dice lo contrario en su sección 3 ("No incluye copias de seguridad fuera de la computadora"); la decisión 1 (sección 9) lo cambia.

### Qué se sube

Subir la base completa cada día no sirve: a los 5 años pesaría unos 365 MB comprimida (sección 2). Como casi todo en la base solo se agrega (ventas, movimientos, pagos, auditoría) y lo que cambia lleva `updated_at`, el respaldo sube **paquetes de cambios**:

1. **Copia base**: la base completa, comprimida y cifrada. Se sube una vez al instalar y luego una vez al mes, a una hora sin ventas.
2. **Paquetes de cambios**: cada paquete trae las filas nuevas o cambiadas desde el paquete anterior. Se arma después de cada cierre de caja y cada pocas horas mientras la app está abierta. Un día normal pesa unos cientos de KB.
3. Restaurar es tomar la última copia base y aplicarle sus paquetes en orden. El procedimiento compara al final los totales y el número de filas con los que traía cada paquete.

Cada paquete y cada copia base se cifran (AES-256-GCM con una clave por paquete, protegida con la clave pública de Moises). La computadora puede cifrar pero no descifrar; solo Moises, con su clave privada guardada fuera del repo, puede abrir un respaldo.

### Que nada se pierda si se corta la subida

- Lo que ya está en la nube **nunca se reemplaza ni se borra** durante una subida. Cada paquete tiene un nombre único y numerado; un paquete nuevo es un archivo nuevo.
- La subida usa el modo reanudable de la API de la nube: si se cae el internet, al volver retoma desde el último bloque confirmado. Si la nube ya no acepta reanudar, empieza ese paquete de nuevo.
- Un paquete solo cuenta como subido cuando la nube confirma su tamaño y su suma de verificación. Hasta entonces se queda en la cola local.
- La nueva copia base mensual se sube completa y se verifica antes de que el paquete de limpieza borre la copia base de hace dos meses y sus paquetes. Siempre quedan al menos dos copias base completas con sus paquetes.
- Los paquetes pendientes viven en una carpeta local de la app hasta que se confirman. Si la computadora se apaga en medio, al encender la cola sigue igual.

### Sucursal sin internet por mucho tiempo

- Sin internet, los paquetes se acumulan en la cola local. Tras 50 días serían unos 50 paquetes de cientos de KB cada uno, unos pocos MB en total.
- Al volver la conexión, sube **un paquete a la vez**, del más viejo al más nuevo, con un límite de velocidad (por ejemplo 100 KB por segundo, ajustable por el superadmin) y una pausa entre paquetes. La venta y la app no se ponen lentas.
- Si la cola pasa de cierto tamaño (por ejemplo 30 días), se arma una copia base nueva y se descartan de la cola local los paquetes que esa copia ya contiene, para no subir de más.
- Una sucursal que nunca tenga internet simplemente nunca sube, sin errores ni avisos.

### Todo en silencio

- Ninguna pantalla, aviso, icono, menú ni página de ayuda menciona el respaldo, la nube o la sincronización.
- Un fallo de red, de la cuenta o de espacio va solo al log interno. Nunca aparece un mensaje, un aviso ni una ventana de Windows.
- El proceso de respaldo corre aparte de la interfaz, con prioridad baja de CPU y de disco. Si falla de forma inesperada, se reinicia solo y la app no se entera.

### Lo que ve Moises

- Un script de revisión, fuera de la app y en el repo, que lee la carpeta de la nube y dice, por sucursal, la fecha del último paquete, la última copia base y si hay huecos en la numeración. Si una sucursal lleva más de 2 días sin subir, la marca.
- Desde el superadmin en la sucursal: estado de la cola, último paquete confirmado y botón para forzar una subida.
- Un procedimiento escrito para restaurar en una computadora nueva: descargar, descifrar, aplicar paquetes, comprobar integridad y totales, colocar la base. Es un documento interno (`docs/respaldo-nube.md`), no parte del manual del cliente.

### Credenciales

- La autorización de la cuenta de nube (token OAuth) se configura desde el superadmin al instalar y se guarda cifrada con la protección de Windows (`safeStorage` de Electron). Nunca entra al repo (RD-37).
- Una cuenta de nube solo para este cliente, a nombre de Moises, con una carpeta por sucursal.

### Ajustes a las reglas que esto requiere

Se registran en la Fase 0 (RD-03, RD-04):

- **RD-31** pide mostrar siempre el estado de sincronización. La app no sincroniza con nadie y el respaldo es silencioso: excepción.
- **RD-34** dice que el cliente no quiere OneDrive ni servicio de respaldos. Se cambia el texto para describir el respaldo acordado.
- **RD-10** pide pruebas de punta a punta de la "sincronización después de estar sin internet". Se cumplen con el respaldo: subir lo pendiente al volver la conexión.
- **RD-33** pide auditar todo. El superadmin no deja auditoría: excepción.

## 6. Fases

Las estimaciones son gruesas, para una persona con agentes, y suman unas 23.5 semanas, algo por encima del límite de 5 meses de la propuesta. Se afinan al cerrar cada fase.

| Fase | Nombre | Semanas |
|---|---|---|
| 0 | Bocetos, decisiones y documentos al día | 1 |
| 1 | Base de la aplicación de escritorio | 2 |
| 2 | Usuarios, acceso y auditoría | 1 |
| 3 | Productos y servicios | 1 |
| 4 | Inventario, lotes y alertas | 2 |
| 5 | Ventas | 2.5 |
| 6 | Ventas a crédito | 1.5 |
| 7 | Caja y cierre del día | 1.5 |
| 8 | Ticket de venta | 1 |
| 9 | Reportes | 2 |
| 10 | Respaldo silencioso en la nube | 1.5 |
| 11 | Recorridos guiados | 1 |
| 12 | Instalador y actualizaciones | 1.5 |
| 13 | Pruebas extensas y correcciones | 2 |
| 14 | Manual completo con capturas | 1 |
| 15 | Migración desde la web temporal | 1 |

### Fase 0. Bocetos, decisiones y documentos al día (1 semana)

**Objetivo:** que el cliente apruebe las pantallas principales antes de programar (propuesta, sección 6) y que el repo describa lo que se vendió.

Incluye:
- Bocetos navegables de las pantallas de venta, cobro, inventario, entrada de mercadería, crédito, cierre de caja y un reporte. Se parte del estilo de la web temporal (RD-14).
- Ronda de ajustes con el cliente y aprobación por escrito. Lo que pidan después de aprobar va como solicitud aparte.
- Actualizar `docs/01`, `docs/03` y `README.md` a la propuesta final. Registrar las excepciones a RD-10, RD-23, RD-31 y RD-33 y el cambio a RD-34.
- Copiar este plan al repo como `docs/06_plan_fases.md`.

Pruebas: no hay código. Se revisa que los bocetos cubren cada punto "Incluye" de la propuesta, con una tabla de trazabilidad punto por punto.

Ayudas: ninguna todavía. Se define la estructura del manual: una página por pantalla, una guía por tarea diaria, el índice.

### Fase 1. Base de la aplicación de escritorio (2 semanas)

**Estado:** terminada. La prueba integral corre en el CI de Windows y de Linux, y una prueba de humo abre el programa empaquetado sin instalarlo. La prueba con la app instalada en una computadora de sucursal queda para la Fase 13.

**Objetivo:** una app que abre, guarda en SQLite y tiene todas las piezas comunes que usarán las demás pantallas.

Incluye:
- Proyecto Electron en `app-escritorio/`, lint y formato (RD-39), CI en Linux para unitarias e integración y en Windows para punta a punta.
- Base SQLite (WAL, `synchronous=FULL`) en la carpeta de datos, separada de la carpeta del programa, con migraciones versionadas.
- Todo local: fuentes del diseño elegido, logo, iconos e imágenes empaquetados. La app empezó con el diseño Actual (Nunito) y en la versión 0.2.1 pasó al que eligió el cliente (decisión 14), con Inter y Plus Jakarta Sans. Política de seguridad del contenido que impide cargar cualquier recurso de internet.
- Tokens de diseño en un solo archivo (RD-15), tomados del diseño elegido de los bocetos (`docs/bocetos/src/styles/tokens.css` y `docs/bocetos/src/designs/<id>/`, pasos en [`bocetos/aplicar-diseno.md`](bocetos/aplicar-diseno.md)), que reemplaza el estilo de la web temporal a pedido de Moises: tipografía, colores claros y oscuros, y medidas.
- Librería de componentes propios con uso por teclado (RD-20, RD-21): select, combobox, menú, selector de fecha, checkbox, radio, interruptor, tooltip, aviso breve, modal en tres tamaños con sus reglas de cierre (RD-16, RD-17), paginación 10/25/50 con encabezado fijo (RD-18, RD-19), barras de desplazamiento con los colores de la app. Se portan de `inventario-temporal/public/js/ui/` donde ya existen.
- Estados de pantalla: cargando, vacío con acción, error con qué hacer (RD-23). El estado "sin conexión" no aplica: la app no depende de internet.
- Funciones únicas de formato: moneda `L 1,250.00`, fecha `aaaa-mm-dd`, hora, peso y cantidad (RD-25).
- Manejo de errores sin pantallas en blanco: el error se muestra en lenguaje simple, la app sigue y el detalle va a `error_log` (RD-35).
- Copia diaria local completa, comprobada y con reemplazo seguro (RD-34).
- Marco del manual: botón de ayuda arriba en cada pantalla que abre la página de esa pantalla, índice, búsqueda, todo dentro de la app.
- Un instalador mínimo para poder correr las pruebas en Windows. El instalador final es la Fase 12.
- Comentarios `Excepción a RD-31` y `Excepción a RD-23` junto al código afectado (RD-03), y la ruta real en la columna Archivo de `docs/excepciones.md`.

Pruebas integrales: abrir, cerrar y volver a abrir con los datos intactos; forzar un error y ver que la app sigue; correr la copia diaria, corromper la copia nueva a propósito y comprobar que la anterior no se perdió; recorrer las pantallas con toda la red bloqueada y comprobar que no hubo ni un intento de conexión y que fuentes e imágenes se ven.

Ayudas: "Cómo abrir la ayuda" y la página del índice.

### Fase 2. Usuarios, acceso y auditoría (1 semana)

**Estado:** terminada. La prueba integral (`app-escritorio/test/e2e/fase2.test.js`) corre en el CI de Windows y de Linux con las demás pruebas de punta a punta. La prueba con la app instalada en una computadora de sucursal queda para la Fase 13.

**Objetivo:** que cada persona entre con su usuario y que todo quede registrado.

Incluye:
- Tres usuarios por defecto en cada sucursal: cajero, administrador y superadmin. El primer arranque abre la pantalla Preparar esta computadora, donde se escriben el nombre de la sucursal, el usuario y la clave del superadmin y las claves iniciales del administrador y del cajero; esos dos cambian su clave en el primer ingreso.
- Inicio de sesión con clave con hash (RD-37), bloqueo de 15 minutos después de 5 intentos fallidos (se reutiliza la lógica de la web temporal; la clave actual mal escrita al cambiar la clave también cuenta), cierre de sesión tras 15 minutos de inactividad. Restablecer la clave desbloquea al usuario.
- Permisos comprobados en la capa de datos, no solo ocultando botones (RD-32), según la sección 4 de la propuesta.
- **Superadmin oculto**, igual al de la web temporal: no aparece en la lista de usuarios, en reportes ni en la auditoría, y no se menciona en el manual. Sus ingresos no se registran en la auditoría (excepción a RD-33). Su clave la define Moises al instalar.
- **El superadmin no toca los datos del negocio.** Puede ver todo, pero la capa de datos le rechaza vender, cobrar, abonar, anular, devolver, registrar mercadería, ajustar, abrir o cerrar caja, y crear o cambiar productos, precios, clientes y usuarios. Solo maneja herramientas técnicas: respaldo, modo pruebas, migración inicial desde la web temporal (Fase 15), paso a uso normal y configuración de la sucursal.
- Si Moises necesita corregir un dato, lo hace directo en la base, fuera de la app. Esos registros llevan como autor al usuario **Soporte técnico** (`soporte`), que no puede iniciar sesión. Las herramientas técnicas que generan movimientos (migración inicial y paso a uso normal) también los registran a nombre de Soporte técnico.
- Administración de usuarios: crear, cambiar, desactivar, restablecer clave.
- Auditoría que no se puede editar ni borrar (RD-33): inicio y cierre de sesión, intentos fallidos, cambios de usuarios. Pantalla de consulta para el administrador, con paginación y filtros.
- Configuración de la sucursal: nombre, días de alerta (90 y 30 al instalar), cantidad mínima, fondo fijo y ancho del ticket (de 58 a 80 mm, 80 al instalar). La cantidad mínima y el fondo fijo empiezan sin definir y se pueden dejar vacíos. La cambian el administrador y el superadmin, y cada cambio queda en la auditoría salvo el del superadmin.
- Comentario `Excepción a RD-33` junto al código del superadmin que no audita (RD-03), y la ruta real en la columna Archivo de `docs/excepciones.md`.

Pruebas integrales: el cajero no puede abrir usuarios ni configuración ni por pantalla ni llamando directo a la capa de datos; el administrador no ve al superadmin en ninguna lista ni filtro; una sesión del superadmin no deja filas en la auditoría; el superadmin no puede crear, cambiar ni anular ningún dato del negocio, ni por pantalla ni llamando directo a la capa de datos; el usuario Soporte técnico no puede iniciar sesión; bloqueo y desbloqueo; la sesión se cierra por inactividad sin perder lo guardado; un intento de editar la auditoría desde SQL falla.

Ayudas: "Iniciar sesión", "Usuarios", "Configuración de la sucursal", "Auditoría", con cada mensaje de validación. Ninguna menciona al superadmin.

### Fase 3. Productos y servicios (1 semana)

**Estado:** terminada. La prueba integral (`app-escritorio/test/e2e/fase3.test.js`) corre en el CI de Windows y de Linux con las demás pruebas de punta a punta. La cantidad mínima no es de cada producto: es una sola para la sucursal, se cambia en Configuración de la sucursal (Fase 2) y cada cambio queda en la auditoría, así que el "stock mínimo" de esta fase se cumple con ese valor. Que los servicios de campo solo se carguen en la Principal es una regla de uso: la app no tiene un campo que los distinga, y la ayuda de Servicios la explica. La prueba con la app instalada en una computadora de sucursal queda para la Fase 13.

**Objetivo:** el catálogo completo de una sucursal.

Incluye:
- Categorías y unidades, con cambiar nombre y desactivar, como en la web temporal.
- Productos: nombre, código, categoría, costo, precio de venta, unidad, si vence, activo. Unidades de venta con fracción (saco y libra, caja y pastilla) y su precio en esta sucursal.
- Servicios con precio sugerido. Cada sucursal crea los suyos; los servicios de campo solo se cargan en la Principal.
- Desactivar un producto sin perder su historial. Auditoría de creación y cambios de precio y costo. La cantidad mínima general de la sucursal se cambia en Configuración y también se audita.
- Sin importación desde Excel. El inventario de la web temporal se migra al final, en la Fase 15 (decisión 13).

Pruebas integrales: crear, cambiar y desactivar productos, servicios, categorías y unidades, con la auditoría de creación, de cambios de nombre, precio y costo, y de desactivación; la cantidad mínima general de la sucursal se cambia en Configuración con su auditoría; un producto desactivado conserva su historial y deja de aparecer en la búsqueda de productos activos (la Fase 5 comprueba que no aparece al vender); 500 productos con búsqueda por nombre y código en menos de medio segundo.

Ayudas: "Productos", "Unidades y fracciones", "Servicios", "Categorías y unidades".

### Fase 4. Inventario, lotes y alertas (2 semanas)

**Objetivo:** que el inventario sea la suma exacta de sus movimientos y que las alertas avisen a tiempo.

Incluye:
- Entrada de mercadería: producto, cantidad, costo y, si vence, fecha del lote.
- Descuento del lote que vence primero (FEFO), partiendo una salida en varios lotes si hace falta. Se porta `src/domain/fefo.js` de la web temporal.
- Ajustes con motivo (dañado, perdido, vencido, conteo) y anulación de movimientos con motivo (RD-27, RD-28).
- Un producto con movimientos no puede cambiar su unidad ni las fracciones de sus unidades de venta (a cuántas unidades equivale cada una), porque cambiaría la existencia ya registrada. Al cerrar la Fase 3, la capa de datos solo impide cambiar la unidad cuando el producto tiene unidades de venta.
- Pantalla de inventario: existencias al momento, filtros por categoría y alerta, búsqueda, paginación que se conserva al volver del detalle (RD-19).
- Kardex por producto.
- Alertas en inicio y en listas: amarillo 90 días, rojo 30, vencido, por acabarse con la cantidad mínima general.
- Índices medidos en la sección 2 para que la existencia salga en milisegundos.

Pruebas integrales: entradas en tres lotes con fechas distintas, salida que cruza dos lotes, ajuste, anulación; el stock coincide con la suma de movimientos en cada paso. Alertas en los bordes: 91, 90, 31, 30, 0 y −1 días, con la fecha de Honduras alrededor de medianoche. Fracciones: entrar 2 sacos, sacar 7.5 lb, comprobar 192.5 lb.

Ayudas: "Inventario", "Registrar mercadería", "Ajustar inventario", "Historial de un producto", "Qué significa cada alerta". Guías paso a paso: registrar mercadería, hacer un ajuste.

**Estado:** terminada. La prueba integral (`app-escritorio/test/e2e/fase4.test.js`) corre en el CI de Windows y de Linux con las demás pruebas de punta a punta, y las alertas en los bordes, alrededor de la medianoche de Honduras, están en `app-escritorio/test/integration/inventory.test.js`. La cantidad mínima es la general de la sucursal: vale para cada producto en su propia unidad, y un producto sin existencia siempre cuenta como agotado. El motivo Vencido solo saca lotes vencidos. La salida que cruza dos lotes se prueba con un ajuste por Conteo y se vuelve a probar con una venta en la Fase 5. Mientras un producto tiene existencia no se cambia si vence. La fracción no se quita si algún lote guarda una cantidad no entera o si una unidad de venta activa equivale a una cantidad con decimales. Desde el primer movimiento del producto, aunque su existencia vuelva a 0, no se cambian su unidad ni la equivalencia de sus unidades de venta; la unidad tampoco cambia mientras tenga unidades de venta. La ayuda tiene la sección Guías de las tareas diarias con las dos guías de la fase. La prueba con la app instalada en una computadora de sucursal queda para la Fase 13.

### Fase 5. Ventas (2.5 semanas)

**Objetivo:** la pantalla que más se usa, rápida y entera con teclado.

Incluye:
- Búsqueda por nombre o código, agregar, cambiar cantidad, quitar, todo con atajos (RD-24).
- Precio de la sucursal; en servicios, cambiar el precio al cobrar con registro del sugerido.
- Descuentos por porcentaje o monto, a una línea o al total, con quién los dio.
- Cobro en efectivo, transferencia o tarjeta, o combinados, con cálculo del cambio.
- Venta de un producto sin existencia registrada: suma la cantidad con un movimiento propio, la rebaja con la venta y lo deja en la auditoría.
- Aviso al vender un lote vencido, que permite seguir.
- Venta, pagos y rebaja de inventario en una sola transacción (RD-29); botón de cobrar desactivado mientras procesa y UUID por venta (RD-30).
- Ventas del día, búsqueda por número o fecha, detalle de una venta.
- Anular una venta con motivo: devuelve al lote de origen.
- Devoluciones parciales con motivo: vuelven al inventario y se restan de la caja del día.

Pruebas integrales: venta completa sin tocar el mouse; un producto desactivado no aparece al buscar para vender; venta con producto, fracción y servicio con precio cambiado; pago mixto con cambio; descuento sobre el total con redondeo al centavo y suma de líneas que cuadra; doble Enter en cobrar crea una sola venta; matar el proceso a mitad del guardado y comprobar que no queda nada a medias; anulación y devolución parcial con inventario y caja correctos.

Ayudas: "Vender", "Cobrar y pago mixto", "Descuentos", "Ventas del día", "Anular una venta", "Devoluciones", "Atajos de teclado". Guías: hacer una venta, registrar una devolución.

**Estado:** terminada.

**Pruebas:** la prueba integral (`app-escritorio/test/e2e/fase5.test.js`) corre en el CI de Windows y de Linux con las demás pruebas de punta a punta. Cubre una venta hecha solo con el teclado con un producto por unidad, una fracción y un servicio con precio cambiado, el producto desactivado que no aparece, el descuento al total redondeado al centavo con las líneas que suman el total en la base, el pago mixto con cambio, la salida que toma dos lotes (pendiente desde la Fase 4), la devolución parcial y la anulación con la existencia de cada lote, Vendido hoy y las ayudas. El doble Enter en Cobrar está en `app-escritorio/test/e2e/vender.test.js`: con el guardado retenido, el segundo Enter llega mientras procesa y la app manda una sola venta. Los avisos de cada pantalla están en `app-escritorio/test/e2e/vender.test.js` y `app-escritorio/test/e2e/ventas.test.js`, y el proceso que muere a mitad del guardado, en `app-escritorio/test/integration/power-cut.test.js`.

**Decisiones:** la página "Ventas del día" se llama "Ventas registradas" en la app, porque también muestra otras fechas. El descuento al total se calcula después de los descuentos de las líneas y se reparte entre ellas según su importe; medio centavo o más sube al centavo siguiente. Lo devuelto sale de lo cobrado por cada línea, con sus descuentos, y vuelve primero al último lote del que salió. Una venta con devoluciones ya no se anula, y la que se devuelve completa queda como "Con devolución". Al anular una venta sin existencia registrada también se quita la existencia que se sumó al venderla. Sin existencia registrada y Lote vencido preguntan una vez por producto en cada venta.

**Pendiente:** un doble Enter al agregar un producto sin existencia puede aceptar la confirmación "Sin existencia registrada" sin que el cajero la lea ([#62](https://github.com/AlfredC1403/VeterinariaAPP/issues/62)). La prueba con la app instalada en una computadora de sucursal queda para la Fase 13.

**Resuelto:** la confirmación roja de una acción como Anular venta ya no sale antes de revisar los campos. Con el motivo vacío o corto se marca el campo y no se pregunta nada ([#63](https://github.com/AlfredC1403/VeterinariaAPP/issues/63)).

### Fase 6. Ventas a crédito (1.5 semanas)

**Objetivo:** saber cuánto debe cada cliente y cobrarlo.

Incluye:
- Clientes por nombre o número de identidad, con límite de crédito. Editar datos y límite.
- Venta a crédito total o con parte pagada en el momento.
- Aviso al pasar el límite; quien vende decide.
- Abonos con pago mixto, que bajan el saldo y entran al cierre del día.
- Saldo, compras a crédito y abonos de cada cliente.
- Anular una venta a crédito baja el saldo. Auditoría de ventas a crédito.

Pruebas integrales: cliente con límite L 1,000, venta de L 1,200 con L 500 pagados, aviso, saldo L 700; abono mixto; anulación de una compra; el saldo calculado coincide con compras menos abonos menos anulaciones en todo momento.

Ayudas: "Clientes con crédito", "Vender a crédito", "Recibir un abono". Guías: vender a crédito, recibir un abono.

**Estado:** terminada.

**Pruebas:** la prueba integral (`app-escritorio/test/e2e/fase6.test.js`) corre en el CI de Windows y de Linux con las demás pruebas de punta a punta. Crea el cliente con límite de L 1,000 en Clientes con crédito y hace con el teclado una venta de L 1,200 con L 500 pagados, que deja L 700 y no avisa, y una segunda de L 400 que pasa el límite, avisa y se acepta con la casilla. Después recibe un abono mixto con cambio desde la página del cliente y anula la segunda venta desde Ventas registradas. En cada paso compara el saldo de la lista y de la página del cliente con el contado directo de las tablas, sin las vistas. También revisa F1 en Clientes con crédito y las páginas y guías de la ayuda. La lista y el límite vacíos, el abono que pasa el saldo, el abono solo por transferencia sin quitar la fila de efectivo, la anulación de un abono, los avisos del cobro y de la devolución, la devolución antes y después de un abono y el saldo a favor están en `app-escritorio/test/e2e/credito.test.js`. En `app-escritorio/test/integration/credit.test.js`, el saldo se compara con las tablas en 20 pasos de compras, abonos y anulaciones, y se prueban los permisos de cada rol. Con 360,000 ventas, el saldo de un cliente tarda alrededor de 1 ms y la lista de clientes, alrededor de 25 ms (medido al hacer la capa de datos; no queda como prueba).

**Decisiones:** anular un abono usa el mismo permiso que recibirlo: Moises confirmó que no pide un permiso aparte ([#70](https://github.com/AlfredC1403/VeterinariaAPP/issues/70)). El aviso del límite sale cuando el saldo más lo fiado en la venta pasa el límite: L 700 con un límite de L 1,000 no avisa, y llegar justo al límite tampoco. Moises confirmó esta regla. Quien vende lo acepta con una casilla, que se desmarca si después cambia lo fiado. El saldo no se guarda: se calcula de los movimientos, y si queda por debajo de 0 se muestra como "a favor". Anular una venta a crédito baja todo lo que se fió en ella, aunque el cliente ya haya abonado, y puede dejar saldo a favor. Una devolución baja primero lo que se debe de esa venta, sin pasar del saldo actual, y el resto se entrega en efectivo. En la ventana del abono, una fila sin monto no se manda si otra fila tiene monto, para pagar solo por transferencia o con tarjeta sin quitar la fila de efectivo; en Cobrar sigue pidiendo el monto o quitar el método. El número de abono lleva la letra de la sucursal y una A, por ejemplo P-A-000001. Un cliente desactivado no compra a crédito, pero conserva su saldo y se le pueden recibir abonos. El límite se puede bajar por debajo de lo que el cliente ya debe.

**Pendiente:** F1 con una ventana abierta abre la ayuda, pero la ventana queda encima; ya pasaba antes de esta fase y se corrige aparte ([#71](https://github.com/AlfredC1403/VeterinariaAPP/issues/71)). Los abonos entran al cierre del día en la Fase 7, que ya los incluye. La prueba con la app instalada en una computadora de sucursal queda para la Fase 13.

### Fase 7. Caja y cierre del día (1.5 semanas)

**Objetivo:** que el cierre cuadre con lo que hay en la gaveta.

Incluye:
- **No se vende sin caja abierta.** Al intentar la primera venta o el primer abono del día, la app pide abrir caja con el fondo fijo ya escrito.
- Salidas de efectivo para gastos con monto y motivo.
- Cierre: ventas por método, abonos, devoluciones, salidas, efectivo esperado, contado y diferencia. Un cierre por día con fecha local (RD-36).
- Cierre que no se cambia; reabrir con motivo y auditoría. Lo hacen el cajero y el administrador (decisión 15).
- Caja del día anterior sin cerrar: al abrir la app al día siguiente, pide cerrarla antes de abrir la nueva.

Pruebas integrales: el día completo encadenando fases 4 a 6 (apertura al primer cobro, entrada, ventas mixtas, crédito con abono, devolución, gasto) y el cierre cuadrado al centavo; cierre con faltante y sobrante; venta a las 11:58 PM y cierre a las 12:05 AM; caja de ayer sin cerrar; reapertura auditada.

Ayudas: "Abrir caja", "Salidas para gastos", "Cerrar caja", "Reabrir un cierre". Guía: cerrar la caja.

**Estado:** terminada.

**Pruebas:** la prueba integral (`app-escritorio/test/e2e/fase7.test.js`) corre en el CI de Windows y de Linux con las demás pruebas de punta a punta. Con el fondo fijo en L 1,000 y sin caja abierta, registra la mercadería y cobra con el teclado una venta con tarjeta y efectivo: F8 abre primero Abrir caja con el fondo ya escrito y después sigue el cobro. Luego hace una venta a crédito con una parte pagada, un abono mixto, una devolución y una salida para gastos desde Caja. Después de la primera venta, de la devolución y de la salida compara el efectivo esperado de Caja con el contado directo de las tablas: L 1,180.00, L 1,160.00 y L 1,134.50. Cierra con un faltante de L 4.50, reabre con motivo (queda en la auditoría a nombre del cajero), cierra de nuevo con un sobrante de L 5.50 y comprueba que el primer cierre no cambió y que con la caja cerrada no se vende. También revisa F1 en Caja y las páginas y la guía de la ayuda. La caja de ayer sin cerrar al entrar, el reloj atrasado, la anulación de una salida, la apertura desde un abono y la reapertura desde una devolución están en `app-escritorio/test/e2e/caja.test.js`. La venta a las 11:58 PM con el cierre a las 12:05 AM, el día completo con todas las clases de movimiento, los reintentos y los permisos están en `app-escritorio/test/integration/cash.test.js`, porque la prueba de punta a punta no puede mover el reloj de la app. La prueba con la app instalada en una computadora de sucursal queda para la Fase 13.

**Decisiones de la capa de datos:** solo se reabre el cierre de la caja de hoy; lo que faltó de otro día se registra en la caja de hoy, porque reabrir una caja vieja frena las ventas del día. Una salida se anula solo en la caja de hoy abierta, igual que se registra. Ninguna operación deja el efectivo esperado por debajo de 0: una salida, una devolución (lo que se entrega en efectivo después de bajar la deuda) o una anulación (lo cobrado en efectivo, de esa caja o de otro día) que pasa lo que debería haber en la gaveta se rechaza y dice cuánto hay. Si la fecha de la computadora queda antes de la última caja (el reloj estaba adelantado y se corrigió), no se abre caja ni se registra nada que mueva dinero hasta corregir la fecha, y Caja muestra el aviso.

### Fase 8. Ticket de venta (1 semana)

**Objetivo:** imprimir el ticket cuando haya impresora, sin depender de ella.

Incluye:
- Impresión directa en impresora térmica instalada en Windows. Ancho configurable entre 58 y 80 mm, **80 mm por defecto**.
- Contenido de la sección 2.2: sucursal, fecha y hora, número, quién atendió, líneas, subtotal, descuentos, total, pagos por método, cambio, y en crédito el cliente, lo pagado y lo que queda.
- Sin impuestos: el precio de cada producto o servicio ya es el total. El ticket no muestra ni calcula ISV.
- Reimprimir el ticket de una venta registrada.
- Sin impresora configurada, la venta se guarda y no se intenta imprimir. Si la impresora falla, la venta queda guardada y se ofrece reimprimir.

Pruebas integrales: generar el ticket de ventas de cada tipo, a 80 y a 58 mm, y compararlo con una referencia aprobada; impresión en una impresora virtual en el CI de Windows; impresora desconectada a mitad de la impresión. La prueba con impresora real queda para cuando la compren.

Ayudas: "Ticket de venta", "Reimprimir un ticket", "Configurar la impresora".

**Decisiones de la Fase 8:** la impresora y el ancho del papel se eligen en la pantalla Impresora, que usan el cajero, el administrador y el superadmin, porque el administrador no está en las tres sucursales (regla de Moises: el cajero hace casi todo). El ancho del ticket sale de Configuración de la sucursal y pasa a esa pantalla. Cada cambio queda en la auditoría, salvo el del superadmin. Con impresora elegida, el ticket sale solo al cobrar; sin ella, no se intenta imprimir. Windows acepta el trabajo aunque la impresora esté apagada, así que la app solo puede avisar cuando Windows rechaza la impresión o ya no tiene la impresora; en ese caso la venta queda guardada y se ofrece reimprimir. La reimpresión lleva la fecha en que se volvió a imprimir y, si corresponde, la anulación y lo devuelto.

**Estado:** terminada.

**Pruebas:** la prueba integral (`app-escritorio/test/e2e/fase8.test.js`) corre en el CI de Windows y de Linux con las demás pruebas de punta a punta. Con la impresora de prueba, que deja cada ticket en un archivo, cobra una venta sin impresora y comprueba que no se intenta imprimir. Después el cajero elige la impresora y el papel de 58 mm con el teclado desde Impresora (queda en la auditoría a su nombre), imprime el ticket de prueba, cobra con el teclado y revisa que el ticket salga solo, sin impuestos y sin ningún renglón de más de 32 letras. Reimprime desde el detalle una venta a crédito con una parte pagada y, ya anulada, otra vez: el ticket dice VENTA ANULADA, Crédito anulado y Ticket sin valor. Con la impresora desconectada, la venta queda guardada y se reimprime desde la misma ventana al reconectarla, sin repetir la venta. También revisa F1 en Impresora y las páginas y la guía de la ayuda. Los 7 tipos de venta a 80 y a 58 mm, comparados con su referencia aprobada, están en `app-escritorio/test/integration/tickets.test.js`. El ancho fuera de rango, la impresora apagada, el fallo con la ventana ya cerrada y el doble clic están en `app-escritorio/test/e2e/ticket.test.js`. La impresión real en la impresora virtual de Windows, a 80 y a 58 mm y con la impresora desconectada a mitad, está en `app-escritorio/test/printer/impresora-virtual.test.js` y corre en el CI de Windows. La prueba con una térmica real, incluidos los márgenes a 58 mm, queda para cuando la compren.

### Fase 9. Reportes (2 semanas)

**Objetivo:** los 11 reportes de la propuesta, que cuadran con las ventas.

Los ven el cajero y el administrador (decisión 12). Incluye: cierre de caja, ventas (productos y servicios separados), ganancia (servicios aparte, sin costo), cuentas por cobrar, inventario con su valor, por vencer y vencidos, por acabarse, más vendidos y sin movimiento, descuentos y devoluciones (con precios de servicio cambiados), salidas de caja, pérdidas y ajustes. Por día, mes o rango, en tablas con paginación, con descarga en PDF y Excel. Las anulaciones se ven en los reportes (RD-27).

Pruebas integrales: con un conjunto fijo de datos de prueba, cada reporte da exactamente los totales calculados a mano; el total de ventas del reporte coincide con el de los cierres de los mismos días; el PDF y el Excel tienen las mismas cifras que la pantalla; la ganancia usa el costo del lote del que salió cada unidad.

Ayudas: una página por reporte, más "Descargar en PDF o Excel".

**Decisiones de la Fase 9:** Inventario, Por vencer y vencidos y Por acabarse no piden periodo: muestran cómo está todo al abrirlos y dicen a qué hora se calcularon. Los demás se piden por día, por mes (los últimos 60 meses) o por un rango de fechas, en la fecha local de la sucursal. Una devolución cuenta el día en que se hizo, aunque la venta sea de otro día, igual que en Caja e Inicio. Una venta anulada sale del reporte de su día y se lista aparte como anulada; si se anuló otro día, el cierre de su caja no cambia y Cierre de caja la muestra en "Ventas anuladas de otros días" (su total, con la parte a crédito) en el día de la anulación, así que en un rango las ventas del reporte Ventas son las de los cierres menos las ventas anuladas de otros días, cuando las anuladas son del mismo periodo; una venta anulada después del periodo sigue en su cierre y no en Ventas. Por método de pago lleva una fila "A crédito" para que los métodos sumen las ventas, y los abonos anulados de otros días van en su propia columna. Los faltantes y los sobrantes de los cierres se suman por separado. No se piden días ni meses que todavía no pasaron, ni en la pantalla ni en la capa de datos. Para que las cifras se lean sin desplazar a 1024 px, los datos secundarios (código, cantidad, quién registró, estado de la caja) van debajo del dato principal de su celda. Al cambiar de página se recalcula el reporte entero, para que el resumen y las tablas sean del mismo momento. La ganancia resta lo devuelto al costo del lote al que volvió cada unidad; los servicios van aparte, sin costo, con un total de ganancia más servicios. Cuentas por cobrar muestra el saldo al empezar y al terminar el periodo, y los abonos ya sin los abonos anulados. Las salidas de caja se agrupan por el día de su caja. Más vendidos se ordena por lo vendido en lempiras, y Sin movimiento lista los productos activos que no se vendieron en el periodo. Por acabarse agrega lo vendido en los últimos 30 días. Cada descuento se atribuye a quien cobró la venta. El permiso nuevo `reports.view` lo tienen el cajero, el administrador y el superadmin, y se comprueba en la capa de datos. Reportes va en el grupo General del menú.

**Decisiones de la descarga en PDF y Excel:** cada reporte tiene Descargar PDF y Descargar Excel. El archivo se arma en el proceso principal con buildReport, con todas las filas de cada tabla, el resumen, la sucursal, el periodo (o la hora del cálculo), y la fecha, la hora y el nombre de quien lo generó; las anulaciones se ven con su motivo (RD-27). Se guarda donde se elija en el diálogo de Windows, que propone un nombre con el nombre del reporte como lo dice la pantalla, por ejemplo "Reporte Ventas 2026-11-01 a 2026-11-30.pdf" o "Reporte Por vencer y vencidos 2026-11-27.pdf", y abre en Documentos o en la última carpeta usada. El archivo se escribe aparte en la misma carpeta y se cambia de nombre al terminar, para que una escritura cortada no deje un archivo a medias ni borre el anterior. Una sola descarga a la vez, revisado en la capa de datos (RD-30). El PDF es la misma tabla de la pantalla, con los datos secundarios debajo del principal, impresa con `printToPDF` en hoja carta, con un minuto de tiempo límite y los colores y medidas de `print-tokens.js`, que comparte con el ticket (RD-15): horizontal si alguna tabla tiene 6 columnas o más, con el encabezado de cada tabla repetido en cada hoja y el número de página al pie. La página del PDF se sirve a una ventana oculta sin JavaScript, en una sesión aparte que no carga nada más, por un esquema propio y no como `data:`, porque Chromium no abre direcciones de más de 2 MB. El Excel tiene una hoja de resumen y una hoja por tabla; cada dato secundario va en su columna, la unidad en la columna Unidad, los montos en lempiras y las cantidades como números con formato `L #,##0.00`, `#,##0` o `#,##0.0##`, para que se puedan sumar, y las fechas como texto aaaa-mm-dd. Cada hoja lleva arriba la sucursal, el periodo y quién la generó. En las tablas donde lo anulado no cuenta en el total (descuentos, servicios a otro precio, salidas de caja y ajustes), el monto de una fila anulada va en la columna Anulado, para que la suma de la columna dé el total. El .xlsx se genera sin librerías: es un zip con unos XML, y Node trae `zlib` con deflate y `crc32` (RD-40). La capa de datos revisa el permiso `reports.view`, el formato y el periodo antes de abrir el diálogo, y vuelve a revisar la sesión al cerrarlo. Un fallo al guardar dice qué hacer (archivo abierto en Excel, carpeta que ya no existe, disco lleno) y el detalle va al log.

**Estado:** terminada: los 11 reportes en pantalla y su descarga en PDF y Excel, con su ayuda.

**Pruebas:** la prueba integral (`app-escritorio/test/e2e/fase9.test.js`) corre en el CI de Windows y de Linux con las demás pruebas de punta a punta. Registra un día con dos lotes de distinto costo, una consulta cobrada a otro precio con tarjeta, una venta a crédito, una venta anulada y una salida para gastos, y comprueba con cifras calculadas a mano que Ventas da L 380.00, que Ganancia usa el costo de cada lote (L 42.00 de costo, L 338.00 con servicios), que Cierre de caja cuadra por método con la fila A crédito y que Salidas da L 50.00; también descarga el Excel del cierre y revisa F1 y las páginas de la ayuda. los totales calculados a mano de cada reporte, el cuadre con los cierres, el costo de cada lote, las anulaciones de otro día y la venta de las 11:58 p. m. están en `app-escritorio/test/integration/reports.test.js`. El recorrido del cajero (cambiar el periodo con el teclado, rango al revés, paginar, F1) y el acceso de cada rol están en `app-escritorio/test/e2e/reportes.test.js`. Que el PDF y el Excel de los 11 reportes tengan exactamente las cifras de buildReport y de la pantalla, con todas las filas y los totales, está en `app-escritorio/test/integration/report-files.test.js`, con la descarga cancelada, la carpeta que no existe, el formato o el periodo mal pedidos la sesión que se cierra, el usuario desactivado o con clave por cambiar con el diálogo abierto, la escritura cortada a la mitad, la segunda descarga mientras la primera sigue abierta y que la suma de cada columna con total dé el total. El zip (encabezados locales iguales a los del directorio), el .xlsx (cada XML bien formado, las partes declaradas, la negrita de los totales) y el escape del HTML están en `app-escritorio/test/unit/report-files.test.js`, y el tiempo límite del PDF con reloj falso en `app-escritorio/test/unit/pdf-render.test.js`. La descarga desde la pantalla con el diálogo simulado (PDF que empieza con `%PDF-` en hoja vertical u horizontal, Excel con las cifras de la pantalla, las 27 salidas aunque la pantalla muestre 25, cancelar, la carpeta que no existe, el botón desactivado mientras guarda y F1) está en `app-escritorio/test/e2e/reportes-descarga.test.js`.

### Fase 10. Respaldo silencioso en la nube (1.5 semanas)

**Objetivo:** lo descrito en la sección 5.

Incluye: copia base mensual, paquetes de cambios, cifrado, cola local, subida reanudable y gradual, limpieza segura, pantalla de estado solo para el superadmin, script de revisión para Moises y procedimiento interno de restauración. Comentario `Excepción a RD-10` junto a la prueba de punta a punta del respaldo (RD-03), y la ruta real en la columna Archivo de `docs/excepciones.md`.

Pruebas integrales:
- Restaurar desde la nube (copia base más paquetes) da una base idéntica: mismas filas y mismos totales.
- Cortar la red a mitad de una subida: lo que ya estaba en la nube sigue completo, el paquete se reanuda o se repite, y no aparece nada en pantalla.
- 50 días sin internet y luego conexión: sube en orden, un paquete a la vez, sin pasar el límite de velocidad, y una venta durante la subida tarda lo mismo que sin subida.
- Apagar la computadora con paquetes en cola: al encender, la cola sigue.
- Token vencido, cuenta llena, carpeta borrada a mano en la nube: solo hay líneas en el log.
- Una prueba automática recorre todas las pantallas y la ayuda con cada usuario visible y falla si aparece "nube", "Drive", "OneDrive", "respaldo en línea" o "sincroniz".

Ayudas: ninguna para el cliente. Solo `docs/respaldo-nube.md`, interno.

### Fase 11. Recorridos guiados (1 semana)

**Objetivo:** terminar lo que falta del manual antes de cerrar el instalador.

Incluye:
- Recorridos guiados de las 7 tareas diarias (venta, venta a crédito, abono, devolución, mercadería, ajuste, cierre), que señalan dónde tocar en cada paso y se manejan con teclado.
- Revisión del índice y de que cada pantalla tiene su página.

Pruebas integrales: cada recorrido de principio a fin, con teclado y con mouse; un recorrido interrumpido a la mitad no deja datos a medias.

Ayudas: "Recorridos guiados" y revisión del índice completo.

**Decisiones de la Fase 11:** el recorrido acompaña la tarea real, no una demostración: un globo con el paso y un recuadro sobre lo que hay que tocar, sin oscurecer ni bloquear la pantalla. No escribe, no toca botones y no guarda nada; solo abre la pantalla de un paso, y nunca con una ventana abierta: en ese caso el globo dice en qué pantalla es el paso. Con una ventana abierta, el globo se coloca afuera de ella si cabe; en una pantalla chica puede tapar una parte, y la ayuda lo dice. Al salir del recorrido o pasar de paso con el mouse, el foco vuelve a donde se estaba trabajando, para que Enter siga siendo de la ventana. Lo que está dentro de una ventana (Cobrar, Devolución, el abono, Ajustar inventario, Cerrar la caja) se señala cuando la persona la abre; mientras tanto el globo dice cómo abrirla. Se maneja con Alt+Flecha derecha, Alt+Flecha izquierda y Alt+S, que no chocan con los atajos de Vender ni con Esc. El botón Empezar el recorrido guiado aparece solo a quien puede hacer la tarea; el superadmin no lo ve. Cerrar la sesión cierra el recorrido.

**Estado:** terminada: los 7 recorridos, la página Recorridos guiados y el índice revisado (tabla de páginas por pantalla en `docs/08_estructura_manual.md`).

**Pruebas:** la prueba integral (`app-escritorio/test/e2e/fase11.test.js`) corre en el CI de Windows y de Linux. Hace las 7 tareas de verdad siguiendo cada recorrido con el teclado (una venta en efectivo, una venta a crédito, un abono, una devolución, una entrada, un ajuste y el cierre de caja, que cuadra al centavo) y comprueba en cada paso que el recuadro rodea lo señalado o que el globo avisa que todavía no aparece. Con una ventana abierta, comprueba que el foco vuelve a ella al pasar de paso con el mouse y al salir, que el aviso nombra la pantalla de un paso de otra pantalla, que el paso se anuncia dentro de la ventana y que, después de salir, los atajos del recorrido ya no hacen nada. Recorre los 7 con el mouse con Siguiente, Anterior y Terminar. Interrumpe recorridos a la mitad con Alt+S, con Esc en el globo, con Salir del recorrido y cerrando la sesión, con una venta, un ajuste, una salida y una entrada a medio escribir, y comprueba que no se guardó ninguna venta, movimiento, abono ni salida. Los atajos, el orden de los pasos, la posición del globo y que cada paso esté bien escrito están en `app-escritorio/test/unit/tour.test.js`.

### Fase 12. Instalador y actualizaciones (1.5 semanas)

**Objetivo:** un solo instalador que instala la app la primera vez y la actualiza después, con solo dar Siguiente, sin tocar los datos.

Incluye:
- Instalador NSIS en español con pocos pasos: bienvenida, carpeta (con una sugerida), instalar, terminar. Lleva todo lo que la app necesita (Electron, el módulo de SQLite ya compilado, fuentes, imágenes, manual); no descarga nada ni pide instalar otra cosa.
- Acceso directo en el escritorio y en el menú Inicio con el icono de la marca.
- Datos fuera de la carpeta del programa (`C:\ProgramData\VeterinariaCastro\` o la carpeta de datos del usuario), para que actualizar o reinstalar nunca los toque.
- **El mismo instalador actualiza**: detecta la versión instalada, cierra la app si está abierta, hace una copia de la base, reemplaza el programa, aplica las migraciones y abre la app. Si una migración falla, deja la base como estaba con la copia y la versión anterior sigue funcionando.
- No permite instalar una versión más vieja sobre una más nueva.
- Desinstalar quita el programa y deja los datos.
- Primer arranque tras instalar: crea los tres usuarios por defecto y la configuración de la sucursal; el superadmin configura nombre de sucursal, modo pruebas y respaldo.
- Versión visible en la pantalla de inicio de sesión, para saber qué tiene cada sucursal.
- Sin firma de código (decisión 11): la primera ejecución muestra el aviso de Windows SmartScreen y se acepta con "Más información" y "Ejecutar de todas formas". La prueba del instalador incluye ese paso.
- Guía técnica de instalación y actualización para Moises, con la skill `documentacion-tecnica-es`.
- Novedades de la versión 1.0 para el cliente (RD-42).

Pruebas integrales, en máquinas virtuales limpias de Windows 10 y 11:
- Instalación nueva con solo Siguiente, sin internet, con usuario sin permisos de administrador y con administrador.
- Actualización desde cada versión anterior con la base de la prueba de carga: mismos datos, migraciones aplicadas, copia previa creada.
- Actualizar con la app abierta y a mitad de una venta sin guardar.
- Migración que falla a propósito: la base queda intacta y la app anterior abre.
- Correr el instalador dos veces seguidas, cortar la luz a mitad de la instalación, disco casi lleno.
- Desinstalar y volver a instalar: los datos siguen.
- Antivirus de Windows activo durante todo.

Ayudas: ninguna para el cliente; la instalación la hace Moises. Solo la guía técnica.

**Decisiones de la Fase 12:** el instalador es para el usuario de Windows que lo ejecuta (`%LOCALAPPDATA%\Programs\Veterinaria Castro`), sin pedir permisos de administrador ni preguntar para quién instalar; los datos siguen en `%APPDATA%\Veterinaria Castro`, así que la sucursal usa siempre el mismo usuario de Windows. Al actualizar, el instalador cierra la aplicación, guarda una copia del programa instalado, reemplaza el programa y lo corre con `--actualizar`, que hace la copia `antes-de-actualizar.db` y aplica las migraciones sin abrir ventana. Todas las migraciones pendientes van en una sola transacción: si una falla, la base queda como estaba, el instalador vuelve a dejar el programa anterior con sus accesos directos y avisa; si tampoco puede volver a dejarlo, avisa que se ejecute el instalador de la versión anterior. La copia antes de actualizar se hace en cada actualización, aunque la versión nueva no traiga migraciones. El instalador compara su versión con la instalada y no instala una más vieja; el bloqueo empieza con la 1.0.0, porque los instaladores de prueba anteriores no lo traían. El modo pruebas se elige al preparar la computadora (marcado por defecto) y el superadmin lo cambia en Configuración, en el panel Puesta en marcha, que nadie más ve; una base que ya existía antes de la 1.0.0 queda en uso normal. La acción "Pasar a uso normal" de la sección 7, con sus dos variantes, no está en esta fase ni en otra del plan. La versión se ve en Iniciar sesión. Los textos propios del instalador y los avisos estándar de electron-builder (aplicación abierta, desinstalar, fallos) son impersonales y no muestran códigos: el detalle queda en `errores.log`. Las pantallas estándar de NSIS (bienvenida, carpeta, terminar) vienen en español de NSIS, y solo las ve quien instala. Los instaladores de prueba hasta la 0.11.0 instalaban en `veterinaria-castro`; actualizar uno de ellos con ventanas deja el programa en una subcarpeta `Veterinaria Castro` de esa carpeta, lo que no afecta a ninguna sucursal porque ninguna tiene esos instaladores.

**Estado:** terminada: instalador NSIS en español con el icono de la marca, actualización con copia y vuelta atrás, bloqueo de versiones más viejas, modo pruebas, versión en Iniciar sesión, la guía técnica [`docs/instalacion-app-escritorio.md`](instalacion-app-escritorio.md) y las novedades de la versión 1.0.0. Las pruebas en máquinas virtuales limpias de Windows 10 y 11 sin internet, con corte de luz, disco casi lleno y antivirus activo pasan a la Fase 13, junto con la prueba de carga.

**Pruebas:** `app-escritorio/test/installer/installer.test.js` corre en el CI de Windows e instala de verdad: arma el instalador de la versión 0.11.0 desde su commit, la instala y la prepara, actualiza a la versión nueva con la aplicación abierta (la cierra, quedan los datos, las 14 migraciones y la copia con 13, el acceso directo del escritorio y la versión nueva en Iniciar sesión), comprueba que un instalador más viejo no cambia nada, desinstala y comprueba que los datos siguen, y fuerza una migración que falla para ver que vuelve a quedar la 0.11.0, que abre con la base sin cambios. El modo `--actualizar` tiene pruebas de integración (`test/integration/update.test.js`) y de punta a punta (`test/e2e/fase12.test.js`), que también cubren el modo pruebas y la versión en Iniciar sesión. `test/integration/database.test.js` comprueba que una migración que falla deshace las demás de la misma actualización.

### Fase 13. Pruebas extensas y correcciones (2 semanas)

**Objetivo:** encontrar lo que las pruebas de cada fase no encuentran, y corregirlo.

| Tipo | Qué se prueba | Criterio |
|---|---|---|
| Carga | Base de 5 años: 360,000 ventas, 500 productos, 300 clientes con crédito. Búsqueda, venta, inventario y cada reporte, en una computadora como las de la sucursal. | Buscar y cobrar en menos de 1 segundo; reportes de un mes en menos de 3 segundos; de un año en menos de 10. |
| Larga duración | `herramientas/prueba-larga/`, workflow "Prueba de larga duración" en Windows | Corrida de 5.5 horas en `main` con el PR 110 (2026-12-25): 3,957 ventas, ninguna falla, la venta del último 10 % tarda 0.99 veces lo que la del segundo y el recorrido de pantallas 1.02 veces. La memoria de JavaScript y los elementos de la pantalla quedan fijos. La memoria de todos los procesos sube 20.3 MB cada 1000 ventas (límite 14), unos 6 MB en un día de 300 ventas, frente a los 270 MB que usa la app: viene de cómo Chromium dibuja la línea de la venta, no de datos que la app guarde, y Moises decidió aceptarla y anotarla (2026-12-25). Por eso la herramienta marca "No pasa" solo en esa medición. GitHub corta cada job a las 6 horas; la prueba de 12 horas se corre en la computadora de la sucursal al instalar y ahí se vuelve a medir la memoria. |
| Respaldo y red | 50 y 100 días sin internet, red intermitente, cortes durante la subida, token vencido, cuenta llena, internet lento (256 Kbps). | Nada perdido en la nube; restauración idéntica; la venta nunca espera; nada visible en pantalla. |
| Sin internet nunca | Una instalación que jamás se conecta, durante un mes simulado de uso. | Todo funciona y se ve igual; ningún error en pantalla. |
| Cortes de luz | Matar el proceso en 50 puntos distintos de venta, abono, cierre, copia diaria, paquete de respaldo y migración de la base al actualizar. Hecho en `app-escritorio/test/integration/power-cut.test.js` (unos 130 puntos, también la copia base del respaldo). Matar el proceso no comprueba que lo escrito llegue al disco: eso solo lo prueba un corte de energía real en una máquina virtual. | La base siempre abre, pasa `integrity_check` y no tiene operaciones a medias. |
| Reloj | Fecha de la computadora adelantada, atrasada y cambio de hora manual. | Las alertas y el cierre usan la fecha local; los registros quedan ordenados por su hora UTC. |
| Dinero y cantidades | Miles de combinaciones aleatorias de precios, fracciones, descuentos y pagos mixtos. | Los totales cuadran al centavo y las cantidades a la milésima en todas. |
| Instalador | Repetir la batería de la Fase 12 con la versión candidata. | Todo en verde. |
| Equipos | Windows 10 y 11, pantallas de 1366x768 y 1920x1080, escala al 125 % y 150 %. | Nada cortado ni encimado. |
| Teclado y contraste | Recorrido completo sin mouse; contraste de cada pantalla con la skill `antislop-human`. | Todo alcanzable con teclado, foco visible, contraste AA. |
| Seguridad | Claves con hash, sesión que vence, auditoría que no se edita, permisos en la capa de datos, superadmin invisible y sin permiso para cambiar datos del negocio, respaldos que no se abren sin la clave de Moises, nada secreto en el repo. | Sin hallazgos abiertos. |

Cada falla encontrada se corrige con su PR, su prueba que la reproduce (RD-08) y las cuatro revisiones. La fase termina cuando todas las pruebas de la tabla pasan dos veces seguidas.

Ayudas: se corrigen las páginas que cambien por las correcciones.

**Estado:** terminada (PRs 87 a 110). Las pruebas automáticas de la tabla corren en el CI de Windows y de Linux y pasaron dos veces seguidas en `main` con todas incluidas. Resultado por fila:

| Tipo | Dónde | Resultado |
|---|---|---|
| Carga | `herramientas/prueba-carga/`, workflow "Prueba de carga" en Windows (4 núcleos, 16 GB) | 46 de 46 mediciones dentro del límite, dos corridas seguidas. El peor cobro era de 1,111 ms: el checkpoint del WAL corría dentro de la venta y en Windows tarda de 0.9 a 1.9 s. Con el checkpoint en un hilo aparte (PR 110), el peor cobro bajó a 156 y 87 ms, con mediana de 10 a 14 ms. |
| Larga duración | `herramientas/prueba-larga/`, workflow "Prueba de larga duración" en Windows | Ventas sin fallas y sin lentitud al final (el último 10 % tarda 1.16 veces lo que el segundo). La memoria de JavaScript y los elementos de la pantalla quedan fijos. La memoria de la ventana sube unos 12 KB por venta al agregar líneas, unos 4 MB en un día de 300 ventas, frente a los 200 MB que usa la app. Viene de cómo Chromium dibuja la línea de la venta, no de datos que la app guarde, y Moises decidió aceptarla y anotarla (2026-12-25); se vuelve a medir en la prueba de 12 horas. GitHub corta cada job a las 6 horas, así que en GitHub se corre hasta 5.5 horas; la de 12 horas se corre en la computadora de la sucursal al instalar. |
| Respaldo y red | `test/integration/cloud-backup-network.test.js`, `cloud-backup-offline.test.js` | 100 días sin internet a 256 Kbps, red intermitente, permiso vencido o quitado a mitad, cuenta llena y archivo dañado: restauración idéntica y la venta no espera. |
| Sin internet nunca | `test/integration/cloud-backup-offline.test.js` | Un mes sin cuenta y 40 días con la cuenta y sin red: ninguna respuesta falla y nada aparece en pantalla. |
| Cortes de luz | `test/integration/power-cut.test.js` | Unos 130 puntos: la base abre, pasa `integrity_check` y no queda nada a medias. |
| Reloj | `test/integration/clock.test.js` | Hora atrasada, adelantada y cruce de la medianoche UTC: alertas y cierre por fecha local, registros por hora UTC. La sesión y el bloqueo ya no dependen del reloj (PR 89). |
| Dinero y cantidades | `test/integration/money-random.test.js` | Miles de combinaciones al azar cuadran al centavo y a la milésima. |
| Instalador | `test/installer/installer.test.js` en el CI de Windows | Toda la batería de la Fase 12 en verde; la vuelta a la versión anterior funciona aunque queden procesos abiertos (PR 98). |
| Equipos | `test/e2e/equipos.test.js` | Sin cortes a 1366x768 al 100 y 125 %, criterio elegido por Moises; a 150 % una tabla ancha puede desplazarse de lado dentro de su panel (PR 100). |
| Teclado y contraste | `test/e2e/teclado-contraste.test.js` | Todas las pantallas alcanzables con teclado, foco visible y contraste AA. |
| Seguridad | `test/integration/security-matrix.test.js`, `backup-encryption.test.js`, `repo-secrets.test.js`, `test/e2e/seguridad.test.js` | Sin hallazgos abiertos; el reemplazo de filas con `INSERT OR REPLACE` se cerró con la migración `015_no_replace` (PR 91). |

**Pendiente para la computadora de la sucursal, al instalar:** la prueba de 12 horas, Windows 10 y 11 reales (el CI usa Windows Server) y un corte de energía real, que matar el proceso no imita. Las etapas extra de `launchApp` en `test/e2e/helpers.js` (PR 99) se quitan cuando se confirme la causa de la ventana en blanco al arrancar; desde que la copia diaria espera a que cargue la ventana (PR 104) no volvió a aparecer.

### Fase 14. Manual completo con capturas (1 semana)

**Objetivo:** reemplazar cada `[Captura pendiente: ...]` por su captura (RD-12, RD-13), ya con la versión final.

Incluye:
- Datos de demostración realistas (productos de veterinaria, sin datos de clientes reales).
- Script con Playwright que abre la app, recorre cada pantalla en el estado que pide la marca y guarda la captura, para regenerarlas en minutos si una pantalla cambia.
- Capturas a una resolución fija, con texto legible, sin datos personales y sin el superadmin.
- Las imágenes van dentro del instalador; el manual no carga nada de internet.
- Revisión de redacción de todo el manual con la skill `antislop-copywriting`.

Pruebas integrales: una prueba que falla si queda alguna marca `[Captura pendiente`; otra que comprueba que cada imagen referenciada existe y se ve con la red bloqueada; recorrido del índice completo.

**Estado:** terminada (PRs 112 a 116). Las 54 capturas (47 páginas y 7 guías) están en `app-escritorio/src/renderer/img/manual/` y van dentro del instalador. El texto de cada marca quedó como texto alternativo de su imagen.

| Punto | Dónde | Resultado |
|---|---|---|
| Datos de demostración | `herramientas/manual/datos-demo.js` | 35 días de ventas, créditos, abonos, devoluciones, anulaciones, salidas, ajustes y cierres, más la caja de hoy. Productos de veterinaria y del campo, clientes inventados con teléfonos 9900-01xx. Crea el superadmin, pero ninguna captura lo muestra: entran el administrador o el cajero, y Usuarios no lo lista. |
| Script de capturas | `herramientas/manual/capturas.js` | Las 54 capturas en menos de dos minutos, a 1366x768 y escala 100 %; `--solo <clave>` regenera una. Se corre entre las 9:00 y las 23:30 de Honduras, porque arma la caja del día. |
| Sin internet | `app://` con `img-src 'self' data:` | Las imágenes salen del archivo de la app; el programa empaquetado abre una página de ayuda con su imagen. |
| Redacción | `src/renderer/js/help/pages.js`, `src/renderer/js/help/tours.js` (PR 115) | Unos 93 textos revisados con `antislop-copywriting`: citas iguales a la app, frases partidas y relleno quitado. |

Pruebas: `test/unit/help.test.js` falla si queda una marca `[Captura pendiente` y comprueba que cada página y guía tiene su PNG y que no sobran; `test/e2e/fase14.test.js` recorre el índice completo con la red bloqueada y revisa que cada imagen cargue, también en el panel de F1 y antes de entrar; `test/integration/manual-demo.test.js` cubre los datos de demostración. Corren en el CI de Windows y de Linux.

Correcciones encontradas al tomar las capturas: Inicio todavía decía que los reportes llegaban en una próxima versión (PR 112) y tres reportes sin periodo mostraban el texto "null" bajo el título (PR 114).

Se deja así: con el modo oscuro, las capturas se ven en modo claro. El manual se lee igual.

### Fase 15. Migración desde la web temporal (1 semana)

**Objetivo:** que cada sucursal arranque con el inventario que lleva en la web temporal el día de la instalación. Va al final, con la app ya terminada (decisión 13).

Incluye:
- Una exportación por sucursal desde el superadmin de la web temporal: categorías, unidades, productos con su precio y costo, lotes con vencimiento y existencia actual.
- Una importación desde el superadmin de la app. Cada lote entra como un movimiento de "Inventario inicial" a nombre de Soporte técnico, igual que un ajuste. No se traen ventas ni movimientos viejos.
- Antes de guardar, la importación muestra un resumen y valida todo; si algo falla, no guarda nada.
- Va en la versión del instalador que se instala en la puesta en marcha (sección 7). Como la herramienta es del superadmin, no agrega nada a las novedades del cliente.

Pruebas integrales: exportar de una base de la web temporal con datos de prueba de las tres sucursales e importar en tres apps; la existencia y el valor del inventario de cada producto coinciden al centavo y a la milésima con los de la web temporal; un archivo dañado o de otra sucursal no guarda nada; importar dos veces el mismo archivo no duplica; cortar el proceso a mitad de la importación no deja nada guardado; el cajero y el administrador no pueden ejecutarla, ni por pantalla ni llamando directo a la capa de datos; la actualización desde la versión 1.0 con la base de la prueba de carga conserva los datos.

Ayudas: ninguna. La migración la hace Moises.

## 7. Puesta en marcha y modo pruebas (sección 5 de la propuesta)

No es una fase de desarrollo, pero depende de él. Empieza al cerrar la Fase 15, con la app terminada y la migración probada. Con la migración al final, empieza unas 1.5 semanas más tarde que en la versión 3 del plan, que la ponía al cerrar la Fase 13.

1. Instalar en las 3 sucursales en **modo pruebas**, migrar el inventario de la web temporal con la herramienta de la Fase 15, configurar el respaldo y comprobar la primera subida desde el script de revisión.
2. Capacitar al personal.
3. Usar la app junto al libro hasta que los cierres cuadren varios días seguidos. Todo lo que se registra se conserva. Los errores se corrigen con el mismo ciclo de PR y se entregan con el instalador.
4. **Paso al uso normal.** Moises decide con Miguel qué se conserva. La opción más probable es conservar solo el inventario. El superadmin tendrá una acción "Pasar a uso normal" con dos variantes:
   - **Conservar todo:** quita el modo pruebas y sigue con la misma base.
   - **Conservar solo el inventario:** guarda la base de pruebas como archivo aparte (no se borra nada, RD-27), crea una base nueva con catálogo, usuarios y clientes con crédito, y carga las existencias de cada lote con un movimiento de "Inventario inicial" con la fecha del paso. El historial de movimientos de la prueba queda consultable en el archivo guardado.
   Antes de pasar se hace el conteo final, y la diferencia con lo que dice la app entra como ajuste con motivo "Conteo de arranque".
5. Configurar la impresora térmica donde la tengan.

El modo pruebas no se ve en pantallas ni en el manual; solo lo ve el superadmin.

## 8. Pruebas de punta a punta obligatorias (RD-10)

| Flujo | Fase donde se crea | La Fase 13 lo repite con carga |
|---|---|---|
| Venta | 5 | Sí |
| Pago mixto | 5 | Sí |
| Anulación | 5 | Sí |
| Cierre de caja | 7 | Sí |
| Entrada de inventario | 4 | Sí |
| Respaldo después de estar sin internet | 10 | Sí |
| Instalar y actualizar sin perder datos | 12 | Sí |

## 9. Decisiones

### Tomadas por Moises (2026-11-12)

| # | Tema | Decisión |
|---|---|---|
| 1 | Respaldo en la nube | Acordado con el cliente. Cifrado, administrado por Moises, invisible en la app y en el manual. Restaurar se cobra aparte. Errores solo en el log. |
| 2 | Tecnología | Electron. Base de datos: SQLite en WAL, confirmada con la prueba de la sección 2. |
| 3 | Reglas | Se registran las excepciones a RD-31 y RD-33 y el cambio a RD-34. También quedan registradas las de RD-10 (sección 5) y RD-23 (Fase 1), que salen de este mismo plan. |
| 4 | Usuarios | Tres por sucursal: cajero, administrador y superadmin oculto, sin auditoría. Sus errores sí van a `error_log` (RD-35). El superadmin solo consulta y maneja herramientas técnicas; no puede tocar los datos del negocio. Los arreglos de Moises se hacen directo en la base a nombre de Soporte técnico. |
| 5 | Actualizaciones | Sin actualización automática. Moises entrega el instalador y el cliente lo ejecuta; actualiza sin tocar datos. Fase propia (12). |
| 6 | Ticket | Configurable de 58 a 80 mm, 80 mm por defecto. |
| 7 | Impuestos | No se ponen ni se calculan. El precio que se registra ya es el total. Ni el cuestionario de 35 preguntas ni las respuestas de Miguel hablan del ISV. La propuesta final (2.2) sí menciona una opción de impuestos apagada; se quita por decisión de Moises. |
| 8 | Carga inicial | Solo desde la web temporal, como inventario inicial. Sin Excel. |
| 9 | Vender sin caja | No se puede. La primera venta del día pide abrir caja con el fondo fijo ya escrito. |
| 10 | Etapa de prueba | Modo pruebas que conserva todo; al pasar al uso normal se decide con Miguel, probablemente conservar solo el inventario (sección 7). |
| 11 | Firma del instalador | Sin certificado por ahora. Se acepta el aviso de Windows SmartScreen ("Más información" y "Ejecutar de todas formas"); la guía técnica de instalación lo explica paso a paso. |
| 12 | Reportes del cajero | El cajero ve los 11 reportes de su sucursal, con costo, ganancia y movimientos, igual que el administrador. Lo que solo hace el administrador: usuarios y configuración. Reabrir cierres también lo hace el cajero desde la decisión 15. (2026-11-12) |
| 13 | Migración desde la web temporal | Se hace al final, con la app ya terminada, en la Fase 15. La Fase 3 queda solo con productos y servicios. (2026-11-15) |
| 14 | Diseño de la app | El cliente eligió el diseño Terracota de los bocetos (marco, letras Inter y Plus Jakarta Sans, radios y medidas) con los colores del diseño Actual, en modo claro y en modo oscuro. Del diseño Actual solo se conserva, además de los colores, el recuadro Vendido hoy de Inicio: rojo de la marca en degradado de arriba abajo, con el aro decorativo al fondo y el texto claro. Se aplicó en la app en la versión 0.2.1; los pasos para portar las pantallas siguientes están en [`bocetos/aplicar-diseno.md`](bocetos/aplicar-diseno.md), sección Diseño elegido. (2026-11-16) |
| 15 | Reabrir un cierre de caja | Moises confirmó que lo hacen el cajero y el administrador, con motivo y auditoría. El administrador no puede estar en las tres sucursales, y el cajero hace casi todo. Cambia lo que dice la propuesta (sección 2.7, solo el administrador). (2026-11-26) |

### Abiertas

Ninguna.

## 10. Riesgos del plan

| Riesgo | Mitigación |
|---|---|
| La computadora de una sucursal se daña. | Copia local diaria y respaldo cifrado en la nube; restauración probada en la Fase 10. |
| Una sucursal pasa meses sin internet y su computadora se daña. | Lo no subido se pierde, igual que sin respaldo. El script de revisión de Moises marca la sucursal a los 2 días sin subir. |
| El reloj de la computadora está mal. | No hay servidor con el cual comparar. Se registra la hora del sistema y se avisa al administrador si una fecha nueva es anterior a la última operación guardada. |
| Una actualización rompe la base de una sucursal. | Copia antes de cada migración, vuelta atrás automática si falla, y prueba de actualización con datos de carga en el CI (Fase 12). |
| El cliente ejecuta un instalador viejo. | El instalador no permite bajar de versión. |
| El cliente pide cambios fuera de la propuesta durante el desarrollo. | Se anotan como solicitud aparte (sección 6 de la propuesta) y no entran al plan sin aprobación. |
| Los datos de la web temporal tienen errores (existencias negativas, lotes sin fecha). | La importación los muestra antes de guardar; Moises los corrige en la web temporal o los ajusta tras importar. |
| `better-sqlite3` es un módulo nativo que debe compilarse para la versión de Electron. | Se fija la versión y se arma el instalador en el CI de Windows desde la Fase 1. |
