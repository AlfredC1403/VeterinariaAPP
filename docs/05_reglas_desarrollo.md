# Reglas de desarrollo

Estas reglas aplican a todo el código, las pantallas y los textos del sistema, incluida la web temporal de inventario. Cada regla tiene un código (`RD-xx`) para poder citarla en revisiones, commits y excepciones.

Todas las reglas están aprobadas por Moises y son obligatorias.

## 1. Cómo se aplican

**RD-01. Las reglas son obligatorias.** Ningún cambio se entrega si incumple una regla, salvo una excepción registrada según RD-03.

**RD-02. Si una regla no encaja, se pregunta antes.** Cuando una regla no tiene sentido para un caso concreto, o dos reglas chocan, se le pregunta a Moises antes de escribir el código. No se decide por cuenta propia.

**RD-03. Las excepciones pedidas por Moises se marcan en el código.** Si Moises pide algo que va contra una regla, se hace como lo pidió y se deja un comentario de una línea junto al código afectado:

```ts
// Excepción a RD-12: el usuario lo pidió de esta forma (lista sin paginación en esta pantalla).
```

**RD-04. Registro de excepciones.** Además del comentario, cada excepción se anota en `docs/excepciones.md` con la regla, el archivo, qué se pidió y la fecha. Un comentario en el código se pierde si alguien refactoriza; el registro permite revisarlas todas juntas.

## 2. Skills obligatorias

**RD-05. Uso de skills.** Cada tarea carga las skills que le correspondan antes de empezar y cumple sus reglas:

| Skill | Cuándo |
|---|---|
| `antislop-code` | Siempre que se escriba o edite código (comentarios). |
| `antislop-copywriting` | Todo texto que lee una persona: mensajes de la interfaz, validaciones, guías de ayuda, documentación. |
| `antislop-ui` | Toda pantalla, componente o cambio visual. |
| `documentacion-tecnica-es` | README y guías de instalación o despliegue. |
| `antislop` | Siempre. Las tres skills anteriores dicen que se cargan junto con esta, que tiene las reglas base. |
| `antislop-human` | Toda pantalla. Cubre contraste, uso con teclado, foco visible y estados. |

## 3. Flujo de cada cambio

**RD-06. Desarrollo con tres revisiones.** Cada cambio pasa por cuatro roles, cada uno en un agente distinto:

1. **Desarrollador.** Hace el cambio y sus pruebas (RD-09).
2. **Revisor funcional.** Ejecuta la aplicación y prueba la funcionalidad como la usaría el cajero o el encargado: el caso normal, los casos límite (cero, negativos, decimales, campos vacíos, textos largos) y los errores. Reporta lo que falla con los pasos para reproducirlo.
3. **Revisor de código.** Revisa el diff: errores de lógica, cumplimiento de estas reglas, seguridad, código duplicado, nombres y comentarios.
4. **Validador.** Comprueba que lo que reportaron los dos revisores es cierto, reproduciendo cada hallazgo. Corrige los confirmados, descarta los falsos con una razón, y vuelve a ejecutar las pruebas.

El resultado de cada revisión se resume en la descripción del pull request.

**RD-07. Definición de terminado.** Un cambio está terminado cuando:

- Las pruebas pasan, incluidas las nuevas.
- Los tres revisores terminaron y el validador cerró sus hallazgos.
- La guía de ayuda está actualizada si el cambio se ve en pantalla (RD-11).
- No quedan `TODO` sin una tarea concreta.
- El PR está fusionado (RD-44).

**RD-08. Un pull request por cambio.** Cada PR resuelve una sola cosa, se describe en español y dice cómo probarlo. Un error corregido incluye la prueba que lo reproducía.

**RD-44. Fusión automática.** Cuando el validador cerró sus hallazgos, las pruebas pasan y el CI está en verde, el agente fusiona el PR sin esperar aprobación. Moises revisa los PR fusionados por su cuenta y comenta lo que haya que cambiar, que se hace en un PR nuevo.

## 4. Pruebas

**RD-09. Pruebas unitarias siempre.** Todo código nuevo o modificado lleva sus pruebas unitarias en el mismo PR.

**RD-10. Pruebas según el riesgo.**

- Pruebas de integración para todo lo que toca la base de datos y la sincronización.
- Pruebas de punta a punta para los flujos críticos: venta, pago mixto, anulación, cierre de caja, entrada de inventario y sincronización después de estar sin internet.
- Ninguna prueba se desactiva ni se salta para que el build pase.
- Todo cálculo de dinero, peso o stock se prueba con decimales y con redondeo.
- La lógica de negocio tiene al menos 80 % de cobertura. En la interfaz no se exige un porcentaje.

## 5. Guía de ayuda

**RD-11. Cada cambio visible actualiza la guía.** Un cambio de diseño, una pantalla nueva, una validación que muestra un mensaje o un botón nuevo se documenta en la página de ayuda en el mismo PR. La web temporal de inventario también tiene su página de ayuda.

**RD-12. Las guías son solo texto por ahora.** Las capturas se agregan cuando exista la versión final de la aplicación.

**RD-13. Marcas para capturas.** Donde irá una captura se deja una marca de texto, para encontrarlas todas después:

```text
[Captura pendiente: pantalla de venta con un producto agregado]
```

## 6. Interfaz

**RD-14. Colores y tipografía.** Se definen más adelante. Si el estilo de la web temporal le gusta a Moises, puede quedar como base.

**RD-15. Colores y medidas centralizados desde el inicio.** Ningún color, tamaño de letra o espaciado se escribe directo en un componente. Todo sale de variables (tokens) en un solo archivo, para cambiar la paleta después sin tocar cada pantalla.

**RD-16. Tamaño del modal según su contenido.**

| Tamaño | Cuándo |
|---|---|
| Pequeño | Informativo, confirmación, o hasta 2 campos. |
| Mediano | De 3 a 6 campos. |
| Grande | Más de 6 campos, o con tablas o varias secciones. |

**RD-17. Comportamiento de los modales.**

- Un modal con datos escritos no se cierra al hacer clic afuera. `Esc` o **Cancelar** piden confirmación si hay cambios sin guardar.
- No se abre un modal encima de otro.
- La acción principal va a la derecha. Una acción que borra o anula va en rojo y pide confirmación.

**RD-18. Siempre paginación.** No hay listas infinitas ni tablas que crecen hacia abajo sin límite.

**RD-19. Detalles de la paginación.**

- Tamaños de página 10, 25 y 50. Por defecto 25.
- Al volver del detalle de un registro, la lista conserva la página, los filtros y la búsqueda.
- El encabezado de la tabla queda fijo al desplazarse.

**RD-20. Controles propios.** No se usan los controles nativos del navegador. Se construyen componentes propios para:

- Select, combobox y menús desplegables.
- Barras de desplazamiento, con los colores de la aplicación.
- Selector de fecha, checkbox, radio, interruptores, tooltips y avisos. Nunca `alert()`, `confirm()` ni `prompt()`.

**RD-21. Los controles propios funcionan con teclado.** Un select propio se abre con `Enter` o `Espacio`, se recorre con las flechas, filtra al escribir y se cierra con `Esc`. Los controles propios se hacen una sola vez en una librería de componentes y se reutilizan; ninguna pantalla crea su propia versión.

**RD-22. Mensajes al usuario.**

- La validación aparece junto al campo, en el momento, y dice cómo corregirlo: "La cantidad tiene que ser mayor que 0", no "Dato inválido".
- Nunca se muestra un error técnico (códigos, trazas, "Error 500"). Se muestra qué pasó y qué hacer, y el detalle técnico va al log.
- Una acción que termina bien muestra una confirmación breve.
- Los textos son impersonales, sin tú ni usted: "Ingresar la cantidad", "Venta guardada", "Seleccionar un método de pago".

**RD-23. Toda pantalla tiene sus estados.** Cargando, vacío (con la acción que lo llena), error (con qué hacer) y sin conexión.

**RD-24. Venta rápida con teclado.** Como las sucursales no tienen lector de código de barras, la pantalla de venta se puede usar entera sin mouse: atajos para buscar producto, cambiar cantidad, elegir método de pago y cobrar. Los atajos se listan en la guía de ayuda.

**RD-25. Formatos fijos.** Moneda, fechas, horas, pesos y cantidades se muestran siempre con el mismo formato, salido de una sola función por tipo. La moneda es lempiras con el formato `L 1,250.00` y la fecha va como año, mes, día: `aaaa-mm-dd`.

## 7. Datos y robustez

**RD-26. El dinero nunca es decimal flotante.** Se guarda en centavos como entero, o con un tipo decimal exacto. Lo mismo aplica a pesos y cantidades fraccionadas (libras, pastillas sueltas).

**RD-27. Nada se borra.** Ventas, movimientos de inventario y cierres no se eliminan. Se anulan con motivo, usuario y hora, y la anulación queda visible en los reportes.

**RD-28. El stock solo cambia por movimientos.** No existe "editar existencia". Cada cambio es un movimiento (entrada, venta, ajuste con motivo, anulación), y el stock es la suma de los movimientos.

**RD-29. Operaciones completas o nada.** Una venta, su pago y la rebaja de inventario se guardan en una sola transacción. Si algo falla, no queda nada a medias.

**RD-30. Sin registros duplicados.** El botón de guardar se desactiva mientras procesa. Cada venta tiene un identificador único generado al crearla, de modo que un reintento o una sincronización repetida no la duplica.

**RD-31. Ninguna venta se pierde sin internet.** Todo se guarda primero en la base local. La pantalla muestra siempre el estado de sincronización (sincronizado, pendiente, error) y cuántos registros faltan por subir.

**RD-32. Validación en dos capas.** La interfaz valida para ayudar al usuario, y la capa de datos vuelve a validar. Los permisos se comprueban en la capa de datos, no solo ocultando botones.

**RD-33. Auditoría completa.** Cada registro de auditoría guarda usuario, sucursal, fecha y hora, acción, valor anterior y valor nuevo. Se auditan:

- Inicio y cierre de sesión, y los intentos fallidos.
- Creación, cambio y desactivación de usuarios, roles y permisos.
- Creación y cambio de productos, servicios, precios, costos y stock mínimo.
- Descuentos, cambios de precio al cobrar y ventas a crédito.
- Anulaciones, con su motivo.
- Entradas y ajustes de inventario, con su motivo.
- Apertura y cierre de caja, retiros de efectivo para gastos y diferencias en el cuadre.

La auditoría no se puede editar ni borrar desde el sistema.

**RD-34. Copias de la base de datos.** El sistema hace lo siguiente:

- Aplicación final, copia local: una vez al día crea una copia de la base de datos local en una carpeta aparte del mismo equipo (no en USB). Se guarda una sola copia; cada copia nueva reemplaza la anterior para no llenar el disco. La copia nueva se escribe completa y se comprueba antes de reemplazar la anterior, para que un fallo a mitad de la copia no deje el equipo sin ninguna. También se crea una copia antes de cada actualización del sistema.
- Aplicación final, respaldo en la nube: acordado con el cliente. Ese acuerdo lo hizo Moises fuera de la propuesta escrita, que dice lo contrario en su sección 3 ("No incluye copias de seguridad fuera de la computadora"); la decisión 1 de `06_plan_fases.md` lo cambia. Sube los datos cifrados a Google Drive u OneDrive, en una cuenta que administra Moises, sin que las pantallas del cajero y del administrador ni el manual lo muestren; solo el superadmin ve su estado. Los fallos van solo al log interno. El diseño está en `06_plan_fases.md`, sección 5.
- Web temporal de inventario: respaldo automático diario y prueba de que el respaldo se puede restaurar.

**RD-35. Sin pantallas en blanco.** Un error inesperado muestra un mensaje y permite seguir trabajando. El error se guarda en un log local con fecha, usuario y pantalla.

**RD-36. Fechas y horas.** Se guardan en UTC y se muestran en la hora local de la sucursal. El cierre de caja usa la fecha local.

**RD-37. Seguridad básica.** Contraseñas con hash, sesión que se cierra por inactividad, y ninguna clave ni contraseña dentro del repositorio.

**RD-38. Migraciones versionadas.** Todo cambio a la base de datos va en una migración nueva. Una migración ya aplicada no se edita.

## 8. Código y repositorio

**RD-39. Formato y lint automáticos.** El proyecto tiene formateador y linter configurados, y el CI ejecuta lint y pruebas en cada PR. Un PR con el CI en rojo no se integra.

**RD-40. Dependencias justificadas.** Cada librería nueva se justifica en el PR. No se agrega una librería para algo que se resuelve con pocas líneas.

**RD-41. Sin código muerto.** No se deja código comentado, funciones sin usar ni archivos de prueba sueltos.

**RD-42. Novedades por versión.** Cada versión entregada tiene una lista de cambios escrita para el cliente, en lenguaje de usuario, sin términos técnicos.

**RD-43. Idioma del código.** Variables, funciones, clases, tablas y columnas van en inglés. Los términos del negocio que no tienen buena traducción quedan en español.
