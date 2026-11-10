# Reglas de desarrollo

Estas reglas aplican a todo el código, las pantallas y los textos del sistema, incluida la web temporal de inventario. Cada regla tiene un código (`RD-xx`) para poder citarla en revisiones, commits y excepciones.

Las reglas marcadas con **(propuesta)** están en borrador y todavía no son obligatorias. Las demás ya las decidió Moises.

## 1. Cómo se aplican

**RD-01. Las reglas son obligatorias.** Ningún cambio se entrega si incumple una regla, salvo una excepción registrada según RD-03.

**RD-02. Si una regla no encaja, se pregunta antes.** Cuando una regla no tiene sentido para un caso concreto, o dos reglas chocan, se le pregunta a Moises antes de escribir el código. No se decide por cuenta propia.

**RD-03. Las excepciones pedidas por Moises se marcan en el código.** Si Moises pide algo que va contra una regla, se hace como lo pidió y se deja un comentario de una línea junto al código afectado:

```ts
// Excepción a RD-12: el usuario lo pidió de esta forma (lista sin paginación en esta pantalla).
```

**RD-04 (propuesta). Registro de excepciones.** Además del comentario, cada excepción se anota en `docs/excepciones.md` con la regla, el archivo, qué se pidió y la fecha. Un comentario en el código se pierde si alguien refactoriza; el registro permite revisarlas todas juntas.

## 2. Skills obligatorias

**RD-05. Uso de skills.** Cada tarea carga las skills que le correspondan antes de empezar y cumple sus reglas:

| Skill | Cuándo |
|---|---|
| `antislop-code` | Siempre que se escriba o edite código (comentarios). |
| `antislop-copywriting` | Todo texto que lee una persona: mensajes de la interfaz, validaciones, guías de ayuda, documentación. |
| `antislop-ui` | Toda pantalla, componente o cambio visual. |
| `documentacion-tecnica-es` | README y guías de instalación o despliegue. |
| `antislop` **(propuesta)** | Siempre. Las tres skills anteriores dicen que se cargan junto con esta, que tiene las reglas base. |
| `antislop-human` **(propuesta)** | Toda pantalla. Cubre contraste, uso con teclado, foco visible y estados. |

## 3. Flujo de cada cambio

**RD-06. Desarrollo con tres revisiones.** Cada cambio pasa por cuatro roles, cada uno en un agente distinto:

1. **Desarrollador.** Hace el cambio y sus pruebas (RD-09).
2. **Revisor funcional.** Ejecuta la aplicación y prueba la funcionalidad como la usaría el cajero o el encargado: el caso normal, los casos límite (cero, negativos, decimales, campos vacíos, textos largos) y los errores. Reporta lo que falla con los pasos para reproducirlo.
3. **Revisor de código.** Revisa el diff: errores de lógica, cumplimiento de estas reglas, seguridad, código duplicado, nombres y comentarios.
4. **Validador.** Comprueba que lo que reportaron los dos revisores es cierto, reproduciendo cada hallazgo. Corrige los confirmados, descarta los falsos con una razón, y vuelve a ejecutar las pruebas.

El resultado de cada revisión se resume en la descripción del pull request.

**RD-07 (propuesta). Definición de terminado.** Un cambio está terminado cuando:

- Las pruebas pasan, incluidas las nuevas.
- Los tres revisores terminaron y el validador cerró sus hallazgos.
- La guía de ayuda está actualizada si el cambio se ve en pantalla (RD-11).
- No quedan `TODO` sin una tarea concreta.

**RD-08 (propuesta). Un pull request por cambio.** Cada PR resuelve una sola cosa, se describe en español y dice cómo probarlo. Un error corregido incluye la prueba que lo reproducía.

## 4. Pruebas

**RD-09. Pruebas unitarias siempre.** Todo código nuevo o modificado lleva sus pruebas unitarias en el mismo PR.

**RD-10 (propuesta). Pruebas según el riesgo.**

- Pruebas de integración para todo lo que toca la base de datos y la sincronización.
- Pruebas de punta a punta para los flujos críticos: venta, pago mixto, anulación, cierre de caja, entrada de inventario y sincronización después de estar sin internet.
- Ninguna prueba se desactiva ni se salta para que el build pase.
- Todo cálculo de dinero, peso o stock se prueba con decimales y con redondeo.

## 5. Guía de ayuda

**RD-11. Cada cambio visible actualiza la guía.** Un cambio de diseño, una pantalla nueva, una validación que muestra un mensaje o un botón nuevo se documenta en la página de ayuda en el mismo PR. La web temporal de inventario también tiene su página de ayuda.

**RD-12. Las guías son solo texto por ahora.** Las capturas se agregan cuando exista la versión final de la aplicación.

**RD-13 (propuesta). Marcas para capturas.** Donde irá una captura se deja una marca de texto, para encontrarlas todas después:

```text
[Captura pendiente: pantalla de venta con un producto agregado]
```

## 6. Interfaz

**RD-14. Colores y tipografía.** Se definen más adelante. Si el estilo de la web temporal le gusta a Moises, puede quedar como base.

**RD-15 (propuesta). Colores y medidas centralizados desde el inicio.** Ningún color, tamaño de letra o espaciado se escribe directo en un componente. Todo sale de variables (tokens) en un solo archivo, para cambiar la paleta después sin tocar cada pantalla.

**RD-16. Tamaño del modal según su contenido.**

| Tamaño | Cuándo |
|---|---|
| Pequeño | Solo informativo o una confirmación. |
| Mediano | Formulario de hasta 6 campos. |
| Grande | Formulario de más de 6 campos, o con tablas o varias secciones. |

**RD-17 (propuesta). Comportamiento de los modales.**

- Un modal con datos escritos no se cierra al hacer clic afuera. `Esc` o **Cancelar** piden confirmación si hay cambios sin guardar.
- No se abre un modal encima de otro.
- La acción principal va a la derecha. Una acción que borra o anula va en rojo y pide confirmación.

**RD-18. Siempre paginación.** No hay listas infinitas ni tablas que crecen hacia abajo sin límite.

**RD-19 (propuesta). Detalles de la paginación.**

- Tamaños de página 10, 25 y 50. Por defecto 25.
- Al volver del detalle de un registro, la lista conserva la página, los filtros y la búsqueda.
- El encabezado de la tabla queda fijo al desplazarse.

**RD-20. Controles propios.** No se usan los controles nativos del navegador. Se construyen componentes propios para:

- Select, combobox y menús desplegables.
- Barras de desplazamiento, con los colores de la aplicación.
- **(propuesta)** Selector de fecha, checkbox, radio, interruptores, tooltips y avisos. Nunca `alert()`, `confirm()` ni `prompt()`.

**RD-21 (propuesta). Los controles propios funcionan con teclado.** Un select propio se abre con `Enter` o `Espacio`, se recorre con las flechas, filtra al escribir y se cierra con `Esc`. Los controles propios se hacen una sola vez en una librería de componentes y se reutilizan; ninguna pantalla crea su propia versión.

**RD-22 (propuesta). Mensajes al usuario.**

- La validación aparece junto al campo, en el momento, y dice cómo corregirlo: "La cantidad tiene que ser mayor que 0", no "Dato inválido".
- Nunca se muestra un error técnico (códigos, trazas, "Error 500"). Se muestra qué pasó y qué hacer, y el detalle técnico va al log.
- Una acción que termina bien muestra una confirmación breve.

**RD-23 (propuesta). Toda pantalla tiene sus estados.** Cargando, vacío (con la acción que lo llena), error (con qué hacer) y sin conexión.

**RD-24 (propuesta). Venta rápida con teclado.** Como las sucursales no tienen lector de código de barras, la pantalla de venta se puede usar entera sin mouse: atajos para buscar producto, cambiar cantidad, elegir método de pago y cobrar. Los atajos se listan en la guía de ayuda.

**RD-25 (propuesta). Formatos fijos.** Moneda, fechas, horas, pesos y cantidades se muestran siempre con el mismo formato, salido de una sola función por tipo. El formato concreto queda en las decisiones pendientes.

## 7. Datos y robustez

Todas son **(propuesta)**.

**RD-26. El dinero nunca es decimal flotante.** Se guarda en centavos como entero, o con un tipo decimal exacto. Lo mismo aplica a pesos y cantidades fraccionadas (libras, pastillas sueltas).

**RD-27. Nada se borra.** Ventas, movimientos de inventario y cierres no se eliminan. Se anulan con motivo, usuario y hora, y la anulación queda visible en los reportes.

**RD-28. El stock solo cambia por movimientos.** No existe "editar existencia". Cada cambio es un movimiento (entrada, venta, ajuste con motivo, anulación), y el stock es la suma de los movimientos.

**RD-29. Operaciones completas o nada.** Una venta, su pago y la rebaja de inventario se guardan en una sola transacción. Si algo falla, no queda nada a medias.

**RD-30. Sin registros duplicados.** El botón de guardar se desactiva mientras procesa. Cada venta tiene un identificador único generado al crearla, de modo que un reintento o una sincronización repetida no la duplica.

**RD-31. Ninguna venta se pierde sin internet.** Todo se guarda primero en la base local. La pantalla muestra siempre el estado de sincronización (sincronizado, pendiente, error) y cuántos registros faltan por subir.

**RD-32. Validación en dos capas.** La interfaz valida para ayudar al usuario, y la capa de datos vuelve a validar. Los permisos se comprueban en la capa de datos, no solo ocultando botones.

**RD-33. Auditoría.** Cambios de precio, descuentos, anulaciones, ajustes de inventario y diferencias de caja guardan quién, cuándo, valor anterior y valor nuevo.

**RD-34. Respaldos.** La base local de cada sucursal se respalda sola todos los días, y se prueba que el respaldo se puede restaurar. Antes de cada actualización del sistema se hace un respaldo.

**RD-35. Sin pantallas en blanco.** Un error inesperado muestra un mensaje y permite seguir trabajando. El error se guarda en un log local con fecha, usuario y pantalla.

**RD-36. Fechas y horas.** Se guardan en UTC y se muestran en la hora local de la sucursal. El cierre de caja usa la fecha local.

**RD-37. Seguridad básica.** Contraseñas con hash, sesión que se cierra por inactividad, y ninguna clave ni contraseña dentro del repositorio.

**RD-38. Migraciones versionadas.** Todo cambio a la base de datos va en una migración nueva. Una migración ya aplicada no se edita.

## 8. Código y repositorio

Todas son **(propuesta)**.

**RD-39. Formato y lint automáticos.** El proyecto tiene formateador y linter configurados, y el CI ejecuta lint y pruebas en cada PR. Un PR con el CI en rojo no se integra.

**RD-40. Dependencias justificadas.** Cada librería nueva se justifica en el PR. No se agrega una librería para algo que se resuelve con pocas líneas.

**RD-41. Sin código muerto.** No se deja código comentado, funciones sin usar ni archivos de prueba sueltos.

**RD-42. Novedades por versión.** Cada versión entregada tiene una lista de cambios escrita para el cliente, en lenguaje de usuario, sin términos técnicos.

## 9. Decisiones pendientes

| # | Pregunta | Recomendación |
|---|---|---|
| 1 | ¿Se aprueban las reglas marcadas como propuesta? | Sí, todas; se quitan las que no convenzan. |
| 2 | ¿La interfaz le habla al usuario de tú o de usted? | Usted, por ser un negocio y personal de distintas edades. |
| 3 | ¿Idioma del código (variables, funciones, tablas)? | Inglés para el código y español para términos del negocio que no tienen buena traducción. |
| 4 | ¿Formato de moneda y fecha? | `L 1,250.00` y `dd/mm/aaaa`. Confirmar la moneda con el cliente. |
| 5 | ¿Un modal con 1 o 2 campos (por ejemplo, el motivo de una anulación) es pequeño o mediano? | Pequeño. |
| 6 | ¿Las pruebas tienen un porcentaje mínimo de cobertura? | 80 % en la lógica de negocio, sin exigirlo en la interfaz. |
