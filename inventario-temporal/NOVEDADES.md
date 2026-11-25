# Novedades

## Versión 0.8.8

- Al crear un producto, el administrador marca en qué sucursales se crea. Vienen marcadas todas, y cada una lleva su propia cantidad inicial. El cajero lo sigue creando solo en su sucursal.
- En el detalle de un producto, el botón Copiar a otras sucursales lo crea en las sucursales que todavía no lo tienen, con el mismo código, categoría, precio y costo, y con la cantidad que se escriba para cada una.
- Los formularios ya no se salen de la pantalla en computadoras con pantalla baja: el título y los botones quedan a la vista y solo se desplazan los campos.

## Versión 0.8.7

- Una entrada o una salida registrada con un error se puede corregir con el botón Corregir de Movimientos: cantidad, precio de costo, motivo y nota. La original queda marcada como corregida y la nueva conserva la fecha, aunque sea de hace meses. Reportes cuenta solo la corregida.

## Versión 0.8.6

- Las entradas y salidas tienen el campo Fecha de la operación. Viene con hoy; si algo se olvidó de registrar, se elige el día en que pasó, hasta 31 días atrás. Movimientos y Reportes lo cuentan en ese día.
- En los formularios, el calendario de las fechas se abre dentro del formulario y no tapa el título.

## Versión 0.8.5

- En Movimientos se puede buscar por producto, código o lote, y filtrar por motivo y por usuario. La descarga de movimientos baja solo lo que coincide con los filtros. En el teléfono los filtros van de a dos por fila, para que la lista se vea sin bajar.

## Versión 0.8.4

- Nueva sección Vencimientos: muestra todos los lotes con existencia de la sucursal ordenados por fecha de vencimiento, con los días que faltan y su valor al costo. Se filtra por período, categoría o búsqueda, y se descarga en un archivo que abre Excel.

## Versión 0.8.3

- El inventario se puede ordenar por producto, categoría, existencia, vencimiento, precio o costo. Se hace clic en el nombre de la columna, o se elige en Ordenar por. El orden se conserva al volver del detalle de un producto.

## Versión 0.8.2

- En el detalle del producto, la sección Lotes terminados muestra los lotes que ya se acabaron, con la cantidad que entró y la fecha en que se terminaron.

## Versión 0.8.1

- La fecha de vencimiento y el número de lote se pueden corregir. En el detalle del producto, cada lote con existencia tiene el botón Corregir. La existencia no cambia y el cambio queda en la auditoría.

## Versión 0.8.0

- Nueva sección Diseños para el administrador y el superadmin. Muestra las tres propuestas de diseño para la aplicación final (Actual, Terracota y Verde), con las mismas pantallas y datos de ejemplo, para elegir con el cliente cuál se usa.
- Cada diseño se puede recorrer completo dentro de la página o abrir en otra pestaña. Lo que se registra en los bocetos no se guarda en el inventario.

## Versión 0.7.0

- Reportes ahora tiene dos pestañas. La pestaña Reportes es un tablero con recuadros de los datos principales y gráficas de barras: ventas por día, ventas y valor al costo por sucursal, valor al costo por categoría y salidas por motivo.
- La pestaña Detalle tiene las tablas que ya existían y una tabla nueva con cada producto: su existencia, su valor, sus salidas y lo vendido en el período. Se puede buscar por nombre o código.
- Arriba de las pestañas hay filtros por sucursal, por fechas y por categoría. Valen para las dos pestañas y se conservan al cambiar de una a otra. El período puede ser de hasta 5 años.

## Versión 0.6.1

- En Administración, Categorías y unidades, cada tabla muestra las que ya existen y cuántos productos activos usan cada una.
- Se puede cambiar el nombre de una categoría o de una unidad. El nombre nuevo aparece en todos los productos que la usan, en todas las sucursales.
- Se puede desactivar una categoría o una unidad. Los productos que ya la tienen la conservan, pero no se puede elegir para otros productos. Se puede volver a activar.
- En el Inventario, el filtro de categoría muestra también las desactivadas que todavía tienen productos, con la marca (desactivada).

## Versión 0.6.0

- Nueva sección Reportes para el administrador: muestra todas las sucursales al mismo tiempo, una al lado de la otra, con el total. Cada sucursal tiene sus propios productos, así que se comparan totales y categorías.
- Reportes muestra cuánto vale el inventario de cada sucursal al costo y a precio de venta, cuántos productos tiene, y cuántos están vencidos, por vencer, con existencia baja o agotados. Al tocar uno de esos números se abre el inventario de esa sucursal con esos productos.
- Reportes también muestra el valor al costo por categoría en cada sucursal, y las entradas, salidas, ventas y anulaciones entre dos fechas.
- El administrador ahora puede agregar categorías y unidades de medida, en Administración, Categorías y unidades. Antes solo el superadmin podía agregar categorías y las unidades no se podían agregar.
- Las cantidades con una unidad nueva se muestran bien en plural, por ejemplo 4 galones.

## Versión 0.5.0

- Las pantallas y la ayuda usan todo el ancho de la pantalla.
- En pantallas grandes, el nombre de la sucursal de arriba se ve más grande.
- El administrador ahora puede crear productos, eligiendo en qué sucursal, y registrar entradas, salidas y anulaciones en cualquier sucursal.
- La auditoría solo la ve el superadmin.
- El logo de la pantalla de entrada aparece junto con el resto de la página.
- En el formulario de producto los campos se llaman Nombre del producto, Código del producto, Precio de costo y Precio de venta.
- Un producto nuevo se puede crear con su existencia: se escribe la cantidad y la fecha de vencimiento, y queda como una entrada de Inventario inicial.
- Al registrar una entrada, el precio de costo ya viene con el del producto. Se puede cambiar si esa compra costó distinto.
- La ayuda explica solo el uso diario de la página.

## Versión 0.4.4

- Cada sucursal tiene su propio catálogo de productos. Lo que se crea o se cambia en una sucursal, como el nombre, la unidad o desactivar un producto, ya no aparece ni afecta a las otras. Otra sucursal puede tener un producto con el mismo nombre o código.
- Al actualizar, cada producto que ya existía queda copiado en todas las sucursales, como un producto aparte en cada una, con su existencia, sus lotes, su precio y sus movimientos de esa sucursal. Así ninguna sucursal pierde productos; cada una puede desactivar los que no use.
- Lo que se registró sin internet antes de este cambio se sube al producto de su sucursal.
- Para quien ve todas las sucursales, cambiar de sucursal con un producto abierto lleva al inventario de la sucursal elegida.
- Anular un movimiento mientras otra persona registra una salida del mismo producto ya no falla con "No se pudo completar la acción": las dos se guardan, una después de la otra.
- Si un movimiento ya se había guardado pero la respuesta no llegó, al volver a enviarlo la herramienta dice que ya quedó registrado, aunque mientras tanto hayan cambiado al usuario de sucursal. Antes podía decir que no se registró, y al registrarlo de nuevo quedaba repetido.
- Los caracteres invisibles que a veces llegan al pegar texto en una nota, un lote o un nombre se quitan al guardar. Antes podían impedir que se guardara el movimiento, y si era un movimiento hecho sin internet, también los que venían detrás.
- Lo registrado sin internet se sube siempre a nombre de quien lo registró. Antes, si en otra pestaña del mismo navegador se cerraba sesión y entraba otra persona, lo pendiente podía quedar a nombre de esa otra persona.
- Si en otra pestaña entra otra persona, la pestaña que seguía abierta con el usuario anterior muestra la pantalla de entrada con un aviso al volver a usarla, en vez de seguir guardando a nombre de quien entró después.
- Una operación sin subir que el servidor no logra guardar después de 3 intentos queda con error y se puede reintentar. Las que vienen detrás se siguen subiendo; antes quedaban todas esperando.
- Si una subida se queda sin respuesta, se corta a los 20 segundos y se vuelve a intentar, en vez de dejar todo lo pendiente esperando.
- Con la herramienta abierta en varias pestañas, la sesión ya no se cierra por inactividad mientras se trabaja en cualquiera de ellas.
- Después de 5 contraseñas equivocadas, el usuario queda bloqueado 15 minutos solo en el equipo desde donde se intentó. Desde otro equipo puede seguir entrando. Antes, alguien que probara contraseñas podía dejar sin entrar al dueño de la cuenta en todos los equipos.
- Un usuario que no existe se bloquea igual que uno que sí existe, así los intentos no muestran qué usuarios hay.
- Si se intenta entrar muchas veces seguidas desde el mismo equipo, la pantalla de entrada pide esperar un minuto.
- Al cambiar la contraseña de un usuario se le quita el bloqueo.
- Si un usuario queda bloqueado en 3 equipos distintos en un mismo día, se bloquea en todos los equipos hasta que el superadmin le cambie la contraseña. En Usuarios aparece como «Bloqueado en todos los equipos». Si el bloqueado es el superadmin, se desbloquea desde el servidor.
- La prueba diaria de que el respaldo se puede restaurar ya no puede usarse para dar permisos de más a la base de datos.
- En Movimientos, al corregir la fecha Desde se aplica también la fecha Hasta que antes se había rechazado. Antes la lista seguía filtrando con la Hasta anterior.
- Al cambiar rápido un filtro o la búsqueda, la lista muestra siempre el resultado del último elegido. Antes una respuesta lenta del filtro anterior podía llegar después y reemplazarlo.
- Al cambiar de sección mientras carga un producto, ya no aparece su detalle en la sección nueva.
- En el celular, tocar en el menú la sección en la que ya se está, o el logo, cierra el menú.
- Los nombres y códigos muy largos ya no ensanchan la página en el celular ni se cortan en los formularios.
- Si el servidor rechaza un movimiento por algo del producto, por ejemplo porque se desactivó mientras el formulario estaba abierto, el formulario muestra el motivo en vez de pedir revisar los campos.
- Sucursales, en Administración, se muestra por páginas de 10, 25 o 50 como las demás listas. Los lotes en el detalle de un producto empiezan en 25 por página.
- Un estado de inventario que no existe en la dirección de la página vuelve a Todos.
- Al descargar un CSV con la sesión vencida aparece la pantalla de entrada con el aviso de sesión terminada. Si el servidor no logra preparar el archivo, el aviso lo dice en vez de pedir revisar la conexión.
- El botón Hoy del calendario usa la fecha nueva después de medianoche, sin tener que salir de la pantalla.
- Al volver a la pantalla de entrada ya no quedan avisos de la sesión anterior.

## Versión 0.4.3

- Las fechas se eligen como en un campo de fecha normal: el icono de calendario va dentro del campo, a la derecha, y abre el calendario junto al campo. El botón Calendario de al lado ya no está.
- La fecha se sigue pudiendo escribir directo como aaaa-mm-dd. Con el teclado, Alt + Flecha abajo abre el calendario y Esc lo cierra y deja el cursor en el campo.
- En el celular y dentro del formulario de entrada, el calendario no se sale de la pantalla.
- En el calendario, un clic en el nombre del mes muestra los 12 meses del año, para llegar rápido a un vencimiento de dentro de uno o más años. Con el teclado, Shift + Av Pág y Shift + Re Pág cambian de año.
- El calendario tiene los botones Hoy, que pone la fecha de hoy, y Borrar, que deja el campo vacío.
- Al escribir en el campo de fecha con el calendario abierto, el calendario se cierra.
- Una fecha pegada con espacios al principio o al final ya no queda cortada.
- La lista Por página, al pie de las tablas, se abre hacia arriba cuando abajo no cabe y se ve completa.
- En Movimientos, los filtros Desde y Hasta ocupan menos espacio y caben junto a Tipo en pantallas medianas, como una laptop.

## Versión 0.4.2

- La pestaña del navegador muestra el icono definitivo de Veterinaria Castro: la herradura con la vaca sobre un cuadro crema con borde rojo. En las pestañas oscuras, el borde rojo lo separa del fondo. En los tamaños más pequeños la vaca casi no se distingue, pero la herradura y el borde rojo sí.
- El mismo icono queda listo para la aplicación de escritorio.

## Versión 0.4.1

- El menú y la pantalla de entrada muestran el logo oficial de Veterinaria Castro: el caballo, la herradura con la vaca, el perro, las cercas rojas y el nombre. En el menú va sobre una tarjeta crema y también lleva a Inicio.
- La pantalla de entrada tiene el logo grande sobre fondo crema, con una línea roja debajo.
- La pestaña del navegador muestra la herradura con la vaca del logo oficial. Es un icono provisional.
- En el celular, la tableta y las pantallas de menos de 1280 px de ancho, la X para cerrar el menú quedó arriba del logo, en su propia fila.
- En pantallas bajas, como una portátil con la escala de Windows al 125 %, el logo de la pantalla de entrada se ve más pequeño para que Usuario, Contraseña y Entrar quepan sin desplazarse.
- El logo y los demás archivos de la herramienta se descargan comprimidos, y el navegador no vuelve a descargar los que ya tiene si no cambiaron.

## Versión 0.4

- La herramienta tiene el diseño nuevo de Veterinaria Castro: el rojo de la marca, fondo crema con huellas, letra Nunito y, arriba del menú, el logo de la herradura con el corazón y la huella junto al nombre VETERINARIA CASTRO. El mismo logo aparece en la pestaña del navegador.
- El menú ahora está a la izquierda, con un icono junto a cada pantalla. La pantalla abierta aparece resaltada en blanco y Cerrar sesión quedó abajo en el mismo menú.
- Arriba se ve la sucursal y, a la derecha, el estado de sincronización y el nombre y el tipo de usuario. En el celular solo se ven las iniciales del usuario; el nombre completo está dentro del menú. Quien ve todas las sucursales las cambia con el selector Sucursal de esa misma barra, que en el celular ocupa su propia fila.
- En el celular, la tableta y las pantallas de menos de 1280 px de ancho, el menú se esconde para dejar lugar a la información. Se abre con el botón Menú, arriba a la izquierda, y se cierra con la X, tocando fuera del menú o al elegir una pantalla.
- Inicio lleva el título Inicio, porque la sucursal ya se ve en el encabezado. Cada alerta tiene su icono y su color, y el número se ve más grande. En el celular las alertas se acomodan de dos en dos.
- Los botones que anulan o descartan llevan un triángulo de aviso, para no confundirlos con los botones normales.
- La pantalla de entrada muestra el nombre y el logo de la veterinaria.
- Todo sigue funcionando sin internet: las letras y los iconos están guardados en la herramienta.
- La ayuda explica dónde está cada cosa con el menú nuevo.

## Versión 0.3

- Hay tres tipos de usuario: Cajero, Administrador y Superadmin.
- El cajero sigue trabajando solo en su sucursal. Además de registrar entradas y salidas, ahora puede editar los productos y anular movimientos de su sucursal.
- El Administrador es el usuario del dueño. Ve todas las sucursales, el inventario, los movimientos y la auditoría, y descarga los archivos para Excel, pero no registra, no edita ni anula nada. En su pantalla no aparecen esos botones.
- El Superadmin es quien da mantenimiento a la herramienta. Es el único que crea usuarios y sucursales, cambia los días de aviso y agrega categorías.
- Al actualizar, los usuarios que eran Administrador pasan a Superadmin, para que siempre haya quien cree usuarios. Si el dueño ya tenía usuario, se le vuelve a poner el rol Administrador.
- Siempre queda al menos un Superadmin activo: al último no se le puede cambiar el rol ni desactivar.
- El botón Cambiar precio ya no está: el precio y el costo de la sucursal se cambian con Editar producto.
- Al editar un producto, desactivarlo lo quita de las búsquedas de todas las sucursales. El formulario lo dice junto a la casilla.
- Al crear o editar un usuario, debajo de Rol se resume qué puede hacer cada tipo de usuario.
- La ayuda explica qué puede hacer cada tipo de usuario.

## Versión 0.2

- Las entradas y salidas se pueden registrar aunque se corte el internet. Quedan guardadas en el navegador de ese equipo y se suben solas cuando vuelve la conexión, con la fecha y hora en que se hicieron.
- Si la página se recarga o el navegador se cierra sin internet, la herramienta vuelve a abrir con el último usuario que entró en ese equipo y permite seguir registrando entradas y salidas y ver el inventario que tenía guardado.
- Arriba a la derecha se ve siempre si todo está subido (Sincronizado) o cuántas operaciones faltan. Al hacer clic se ve la lista, y las que el servidor no aceptó, por ejemplo una salida de un producto que ya se agotó, se pueden reintentar o descartar.
- Sin internet, el formulario de salida avisa si la cantidad supera lo que había según lo guardado en el equipo, pero deja guardarla; al subirla se revisa la existencia real.
- En Movimientos, una operación registrada sin internet muestra la hora en que se hizo y la hora en que se subió. Los filtros por fecha y el archivo para Excel usan la hora en que se hizo; el archivo trae además una columna con la hora de subida.
- Al cerrar sesión con operaciones sin subir, la herramienta avisa y las conserva para cuando esa persona vuelva a entrar en el mismo equipo.
- La sesión se cierra sola después de 30 minutos sin uso también cuando no hay internet, y cerrar sesión sin internet cierra de verdad la sesión en cuanto vuelve la conexión.
- La pantalla de entrada avisa si en ese navegador quedaron entradas o salidas sin subir y de quién son. En la lista de pendientes el administrador puede descartar las de un usuario que ya no va a volver a entrar.
- Si a un cajero lo cambian de sucursal antes de que se suba lo que registró sin internet, eso no se aplica en la sucursal nueva: queda con error para revisarlo.
- Si el servidor deja de responder un momento, la herramienta sigue funcionando como si no hubiera internet.
- Al escribir cantidades, costos o precios, una coma que no separa miles (por ejemplo 1,5) se marca como error para no guardar 15 por equivocación. Los decimales van con punto: 1.5.
- Importante: lo que falta subir está solo en ese navegador. Si se borran los datos del navegador o se cambia de equipo antes de que se suba, se pierde. Antes de limpiar el navegador, revisar que diga Sincronizado.

## Versión 0.1

Primera versión de la herramienta de inventario, para dejar de llevarlo en Excel mientras se termina el sistema completo.

- Cada persona entra con su usuario y contraseña desde cualquier computadora con internet. La sesión se cierra sola después de 30 minutos sin uso; si había un formulario a medias, al volver a entrar sigue con lo escrito.
- El cajero trabaja en su sucursal. El administrador ve las tres y cambia de sucursal arriba a la derecha.
- Catálogo de productos compartido por las sucursales, con precio y costo propios de cada sucursal. Los productos pueden venderse por unidad o por fracción (libras, pastillas sueltas).
- Entradas de mercadería con lote, fecha de vencimiento y costo.
- Salidas por venta, uso en consulta, merma, vencimiento o ajuste. La herramienta descuenta primero el lote que vence antes y no deja sacar más de lo que hay.
- Un producto vencido se puede sacar, pero la herramienta lo avisa. También avisa si se registra una entrada con la fecha de vencimiento ya pasada.
- Pantalla de inicio con los productos vencidos, por vencer, con existencia baja y agotados de la sucursal.
- Lista de movimientos con filtros por tipo y fechas. El administrador puede anular un movimiento con su motivo; nada se borra.
- Descarga del inventario y de los movimientos en archivos que abre Excel.
- Administración de usuarios, sucursales, categorías y días de aviso de vencimiento. Los productos desactivados se pueden buscar y volver a activar.
- Registro de auditoría con cada inicio de sesión, cambio de precio, entrada, salida y anulación.
- Copia de seguridad diaria de la información, que se comprueba cada día.
- Página de ayuda con los pasos de cada tarea y los atajos de teclado.
