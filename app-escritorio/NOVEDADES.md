# Novedades

## Versión 0.3.0

- Nuevo grupo Catálogo en el menú de la izquierda, con Productos, Servicios y Categorías y unidades. El cajero y el administrador crean, cambian y desactivan lo que hay en cada pantalla.
- Pantalla Categorías y unidades: las categorías agrupan los productos, como Medicinas o Alimento, y las unidades dicen en qué se cuenta cada uno, como libra o pastilla. Se agregan, se les cambia el nombre y se desactivan. Una categoría o unidad desactivada ya no se elige en productos nuevos, y los productos que ya la tienen la conservan.
- Pantalla Productos: cada producto lleva código, nombre, categoría, unidad, costo y precio de venta, y se marca si se vende con fracción, por ejemplo 2.5 libras, y si lleva fecha de vencimiento. Se busca por parte del nombre o del código, sin importar mayúsculas ni tildes, y se filtra por categoría.
- En la página de cada producto se agregan otras formas de venderlo, cada una con su precio en esta sucursal: por ejemplo Saco de 100 libras a L 950.00, además del precio por libra. Un producto admite hasta 10 de estas formas.
- Pantalla Servicios: consultas, baños, cirugías y demás, con su precio sugerido. Cada sucursal crea los suyos. El precio sugerido aparecerá al cobrar, cuando la pantalla de venta esté lista.
- Nada se borra: un producto o un servicio desactivado sale de la lista de activos y conserva todo lo registrado. Para volver a usarlo, se busca con Mostrar: Desactivados y se activa.
- Cada producto, servicio, categoría y unidad creado, y cada cambio de nombre, costo o precio, queda en la Auditoría con el valor anterior y el nuevo.
- Productos, Servicios y Usuarios recuerdan cada una su búsqueda, sus filtros y su página al ir a otra pantalla y volver, hasta cerrar la sesión. Quitar filtros deja el cursor en la búsqueda, listo para escribir otra.

## Versión 0.2.1

- Diseño nuevo, el que eligió la veterinaria. El menú de la izquierda pasa de rojo a blanco, con las secciones agrupadas, y la sección abierta queda marcada en rojo. Los títulos ya no van en rojo y el fondo es liso, sin las huellas. Las letras son nuevas y se leen mejor en listas y formularios. El rojo y el crema son los mismos de antes, en modo claro y en modo oscuro.
- El nombre de la sucursal va en la franja de arriba, junto al menú, dentro de un recuadro con el ícono de una tienda. Si el nombre es largo, ocupa dos líneas.
- Los botones Ayuda y Modo oscuro, arriba a la derecha, ahora muestran solo su ícono: el signo de pregunta y la luna. Al pasar el mouse aparece qué hace cada uno.
- En modo oscuro, el texto gris de ejemplo dentro de los campos, como "Nombre o usuario" o "aaaa-mm-dd", ahora se lee mejor.

## Versión 0.2.0

- Cada persona entra con su usuario y su clave. El cajero y el administrador eligen una clave propia la primera vez que entran.
- Después de 5 intentos con la clave equivocada, el usuario queda bloqueado 15 minutos.
- Si la aplicación no se usa durante 15 minutos, la sesión se cierra sola sin perder lo guardado. Al entrar de nuevo, vuelve a la pantalla en la que se estaba.
- Arriba a la derecha está el nombre de quien entró, con las opciones Cambiar la clave y Cerrar sesión.
- Pantalla Usuarios: el administrador crea usuarios para cada persona, les cambia el nombre, el usuario con el que entran o el puesto, los desactiva para que ya no entren y les restablece la clave si la olvidaron o quedaron bloqueados. Lo que registró una persona desactivada se conserva.
- Pantalla Auditoría: el administrador ve quién hizo cada acción y cuándo, como entrar, salir, los intentos con la clave equivocada y los cambios de usuarios y de la configuración. Se filtra por persona, por acción y por fechas, y los registros no se pueden cambiar ni borrar.
- Pantalla Configuración de la sucursal: el administrador cambia el nombre de la sucursal, los días antes de vencer para la alerta amarilla y la roja, la cantidad mínima, el fondo fijo de la caja y el ancho del papel del ticket. Por ahora solo el nombre se ve en la aplicación; los demás valores se usarán cuando lleguen los productos, las alertas, la caja y el ticket.

## Versión 0.1.0

- Primera versión de la aplicación de escritorio. Abre en la computadora de la sucursal, guarda los datos en ella y funciona sin internet. Las letras, el logo y la ayuda vienen con la aplicación.
- Programa de instalación para Windows, para probar la aplicación en la computadora de la sucursal antes del instalador definitivo.
- Modo oscuro: el botón Modo oscuro, arriba a la derecha, cambia a colores oscuros y la computadora recuerda la elección.
- Ayuda dentro de la aplicación: el botón Ayuda, o la tecla F1, abre la página de la pantalla en la que se está. En Ayuda del menú está el índice con un buscador.
- Si algo falla en una pantalla, aparece un aviso corto y se puede seguir trabajando sin perder lo guardado. Si la pantalla se cierra sola, vuelve a abrirse sola.
- Copia diaria de los datos: cada día la aplicación guarda una copia de los datos en otra carpeta de la misma computadora, y otra antes de cada actualización. Si una copia nueva sale dañada, se conserva la anterior.
