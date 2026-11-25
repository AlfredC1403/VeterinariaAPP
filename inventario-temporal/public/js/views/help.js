import { h } from '../ui/dom.js';
import { can, session } from '../state.js';
import { OPERATION_DATE_MAX_DAYS } from '../shared/operation-date.js';

const capture = (text) => h('p', { class: 'capture-mark' }, `[Captura pendiente: ${text}]`);
const p = (...children) => h('p', {}, ...children);
const li = (...children) => h('li', {}, ...children);
const kbd = (key) => h('kbd', {}, key);
const keyRow = (keys, text) => h('tr', {}, h('td', {}, ...keys), h('td', {}, text));

// Solo para quien ve todas las sucursales: el cajero no tiene estas pantallas.
function adminSections() {
  if (!can('reports.view')) return [];
  return [
    h('h2', {}, 'Reportes'),
    p(
      'Muestra el inventario y los movimientos de todas las sucursales. Cada sucursal tiene sus propios productos, así que se comparan totales y categorías, no producto por producto.',
    ),
    p(
      'Arriba están los filtros, que valen para las dos pestañas: Sucursal, Desde, Hasta y Categoría. Las fechas solo cambian las ventas y las salidas; la existencia y su valor siempre son los de hoy. La primera vez las fechas van del día 1 del mes a hoy, y los filtros se conservan hasta cerrar la pestaña del navegador. El período puede ser de hasta 5 años. Mientras una fecha tenga un error, los reportes no se muestran, aunque se cambie la sucursal o la categoría.',
    ),
    h('h3', {}, 'Pestaña Reportes'),
    h(
      'ul',
      {},
      li(
        'Recuadros con el valor al costo y a precio de venta de hoy, las ventas del período, los productos vencidos o por vencer y los que tienen existencia baja.',
      ),
      li(
        'Ventas por día. Con más de 62 días entre Desde y Hasta, las ventas van por mes, y el primer y el último mes pueden estar incompletos si Desde no es día 1 o Hasta no es fin de mes. Al pasar el mouse o tocar una columna se ve su valor; con el teclado, llegar a la gráfica con Tab y usar las flechas.',
      ),
      li(
        'Barras de ventas y de valor al costo por sucursal, valor al costo por categoría y salidas por motivo. La gráfica por categoría deja fuera las categorías sin valor al costo; la tabla de la pestaña Detalle las muestra todas. Con una sola sucursal o una sola categoría elegida, esa gráfica no aparece porque tendría una sola barra.',
      ),
    ),
    h('h3', {}, 'Pestaña Detalle'),
    h(
      'ul',
      {},
      li(
        'Existencia de hoy: valor al costo, valor a precio de venta, productos activos y alertas de cada sucursal. Al hacer clic en un número de alerta se abre el inventario de esa sucursal con esos productos.',
      ),
      li('Valor al costo por categoría: cuánto hay en cada categoría y cuántos productos tiene en cada sucursal.'),
      li('Movimientos del período: entradas, salidas por motivo, ventas y anulaciones.'),
      li(
        'Productos: cada producto con su existencia, su valor, sus salidas y lo vendido en el período. Solo aparecen los productos activos, así que lo vendido de un producto que después se desactivó suma en las ventas del período pero no tiene renglón en esta tabla. Se puede buscar por nombre o código.',
      ),
    ),
    p(
      'Las ventas se valoran con el precio de venta actual de cada producto, no con el que tenía el día de la venta. Un producto con existencia y sin precio de costo no suma al valor al costo; el reporte dice cuántos hay así.',
    ),
    capture('pestaña Reportes con los recuadros y las gráficas'),
    capture('pestaña Detalle con la tabla de productos'),

    h('h2', {}, 'Categorías y unidades'),
    p(
      'En Administración, Categorías y unidades, escribir el nombre y hacer clic en Agregar categoría o Agregar unidad. Sirven para todas las sucursales y aparecen al crear o editar un producto. La unidad se escribe en singular, por ejemplo galón o frasco de 100 ml. No se puede repetir un nombre que ya existe, aunque cambien las mayúsculas o las tildes.',
    ),
    p(
      'Debajo, cada tabla muestra las que ya existen y cuántos productos activos las usan. Cambiar nombre corrige el nombre en todos los productos que la usan, en todas las sucursales.',
    ),
    p(
      'Desactivar no borra: los productos que ya la tienen la conservan, pero no se puede elegir para otros productos. Al editar uno de esos productos aparece con la marca (desactivada), y el filtro de categoría del Inventario también la muestra así mientras algún producto activo la use. Activar la vuelve a mostrar en la lista. Si al agregar o renombrar el nombre ya existe en una desactivada, el aviso pide activarla en su tabla.',
    ),
    capture('administración con las tablas de categorías y unidades'),
    ...designSections(),
  ];
}

function designSections() {
  if (!can('designs.view')) return [];
  return [
    h('h2', {}, 'Diseños'),
    p(
      'Muestra las propuestas de diseño para la aplicación final: Actual, Terracota y Verde. Las tres tienen las mismas pantallas (venta, inventario, entrada de mercadería, caja, clientes con crédito, reportes y configuración) con datos de ejemplo; cambian los colores, las letras y la forma del menú. Sirven para elegir con el cliente cuál se usa.',
    ),
    p(
      'Arriba, las pestañas cambian de diseño. Dentro del boceto se puede navegar y probar todo: la barra de arriba cambia entre cajero y administrador, y el botón Modo oscuro (el dibujo de la luna) cambia a colores oscuros. Lo que se registra ahí no se guarda en el inventario ni en ningún otro lado.',
    ),
    p(
      'En una pantalla ancha el boceto se ve como en una computadora, un poco más chico para que quepa, con el menú completo a la izquierda. En una pantalla angosta se ve como en el celular o la tableta, con el menú en el botón Menú.',
    ),
    p(
      'Dentro de esta página el boceto no recuerda el modo oscuro ni el menú contraído: al recargar o cambiar de diseño vuelve a los colores del sistema y al menú completo.',
    ),
    p(
      'Abrir en otra pestaña muestra el diseño en toda la pantalla, para verlo mejor o ponerlo al lado de otro. Si la sesión terminó, la pestaña lo dice: iniciar sesión otra vez en la web de inventario y volver a abrir el diseño.',
    ),
    p('Si un diseño no se puede cargar, la página muestra qué pasó y el botón Volver a intentar.'),
    capture('pantalla Diseños con la pestaña Terracota abierta'),
  ];
}

// Excepción a RD-11: el usuario lo pidió de esta forma (guía solo del uso diario del cajero, sin roles ni mensajes de validación).
export function renderHelp(container) {
  const { expiryYellowDays, expiryRedDays } = session.me.settings;
  container.replaceChildren(
    h(
      'article',
      { class: 'help' },
      h('h1', {}, 'Ayuda'),
      p('Cómo llevar el inventario de la sucursal: crear productos, registrar lo que entra y lo que sale, y revisar los movimientos.'),

      h('h2', {}, 'Entrar y salir'),
      h(
        'ol',
        {},
        li('Escribir el usuario y la contraseña, y hacer clic en Entrar.'),
        li('Para salir, hacer clic en Cerrar sesión, abajo en el menú de la izquierda.'),
      ),
      p(
        `Después de ${session.me.idleMinutes} minutos sin usar la página, la sesión se cierra sola. Si había un formulario abierto, al entrar de nuevo con el mismo usuario vuelve con lo escrito.`,
      ),
      capture('pantalla de inicio de sesión'),

      h('h2', {}, 'El menú'),
      p(
        'El menú de la izquierda lleva a Inicio, Inventario, Vencimientos, Movimientos y Ayuda. Arriba se ve el nombre de la sucursal. En el celular y la tableta, el menú se abre con el botón Menú, arriba a la izquierda.',
      ),
      can('reports.view')
        ? p('El administrador también tiene Reportes, Administración y Diseños, y elige arriba la sucursal en la que trabaja.')
        : null,
      capture('menú de la izquierda y encabezado con la sucursal'),

      h('h2', {}, 'Inicio'),
      p(
        `Muestra cuántos productos necesitan atención: vencidos, que vencen en ${expiryRedDays} días o menos, que vencen en ${expiryYellowDays} días o menos, con existencia baja y agotados. Al hacer clic en un número se abre el inventario con esos productos.`,
      ),
      p('Los botones Registrar entrada y Registrar salida sirven para registrar sin pasar por el inventario.'),
      capture('inicio con las alertas de la sucursal'),

      h('h2', {}, 'Inventario'),
      p('Lista de los productos de la sucursal con su existencia, el próximo vencimiento, el precio de venta y el precio de costo.'),
      h(
        'ul',
        {},
        li('Buscar un producto escribiendo su nombre o su código. Categoría y Estado filtran la lista.'),
        li(
          'Para ordenar la lista, hacer clic en el nombre de una columna: Producto, Categoría, Existencia, Vencimiento, Precio o Costo. Otro clic invierte el orden. En el celular se usa Ordenar por.',
        ),
        li('Los botones Entrada y Salida de cada fila registran el movimiento de ese producto.'),
        li('Al hacer clic en un producto se abre su detalle, con sus lotes y sus movimientos.'),
        li(
          'En el detalle, Lotes terminados muestra los lotes que ya se vendieron o se sacaron por completo: cuánto entró de cada uno y cuándo se terminó. Hacer clic en Mostrar para verlos.',
        ),
      ),
      capture('lista de inventario con filtros'),

      h('h2', {}, 'Vencimientos'),
      p(
        'Lista cada lote con existencia y fecha de vencimiento de la sucursal, del que vence antes al que vence después, con los días que faltan y su valor al costo.',
      ),
      h(
        'ul',
        {},
        li(
          `Al entrar muestra los lotes vencidos y los que vencen en ${expiryYellowDays} días o menos. Estado cambia el período; Buscar encuentra por producto, código o lote.`,
        ),
        li('Valor al costo es la existencia del lote por el precio de costo. Si el producto no tiene precio de costo, dice Sin dato.'),
        li(
          'Los productos desactivados también aparecen, con la marca Desactivado, porque su existencia sigue en la sucursal y puede vencer. Las alertas de Inicio no los cuentan.',
        ),
        li('Al hacer clic en un producto se abre su detalle. Volver a Vencimientos regresa a la lista con los mismos filtros.'),
        li(
          'Si ningún lote coincide, Quitar filtros vuelve a la lista que se ve al entrar. Si no hay lotes vencidos ni por vencer, Ver todos los lotes con fecha muestra el resto. Si la sucursal no tiene ningún lote con fecha, Registrar entrada abre el formulario de entrada.',
        ),
        li(
          'Descargar lista (CSV) baja la lista con los mismos filtros, en un archivo que abre Excel. Además trae el estado de cada lote y el precio de costo. Un lote sin código o un producto sin costo quedan con la celda vacía.',
        ),
      ),
      capture('lista de vencimientos con lotes vencidos y por vencer'),

      h('h2', {}, 'Colores de vencimiento'),
      h(
        'ul',
        {},
        li('Vencido: la fecha ya pasó.'),
        li(`Vence pronto: faltan ${expiryRedDays} días o menos.`),
        li(`Por vencer: faltan ${expiryYellowDays} días o menos.`),
        li('Vigente: falta más tiempo.'),
        li('Sin vencimiento: el producto no lleva fecha.'),
      ),

      h('h2', {}, 'Crear un producto'),
      h(
        'ol',
        {},
        li('En Inventario, hacer clic en Nuevo producto.'),
        li('Escribir el nombre del producto y, si tiene, el código del producto.'),
        li('Elegir la categoría y la unidad de medida.'),
        li('Escribir el precio de costo y el precio de venta.'),
        can('branches.all')
          ? li(
              'En Sucursales donde se crea vienen marcadas todas. Quitar la marca de las que no lo llevan. Para crearlo con existencia, escribir en la columna Cantidad inicial la cantidad que hay en cada sucursal; la que quede vacía empieza en 0. Cada cantidad queda registrada como una entrada de Inventario inicial en su sucursal.',
            )
          : li('Para crearlo con existencia, escribir la cantidad que hay. Queda registrada como una entrada de Inventario inicial.'),
        li(
          can('branches.all')
            ? 'Si vence, elegir la fecha de vencimiento. Es la misma para todas las sucursales con cantidad.'
            : 'Si vence, elegir la fecha de vencimiento.',
        ),
        li('Marcar Se vende por fracción si se vende por libra o por pastilla suelta.'),
        li('Marcar Tiene fecha de vencimiento si el producto vence.'),
        li('Hacer clic en Crear producto.'),
      ),
      p('Para cambiar un producto, abrir su detalle y hacer clic en Editar producto.'),
      p(
        'Si el formulario no cabe en la pantalla, el título y los botones Cancelar y Crear producto quedan fijos y solo se desplazan los campos. Lo mismo pasa en los demás formularios.',
      ),
      capture('formulario de nuevo producto con cantidad y fecha de vencimiento'),
      ...(can('branches.all')
        ? [
            h('h2', {}, 'Copiar un producto a otras sucursales'),
            p('Para un producto que ya existe en una sucursal y falta en otras.'),
            h(
              'ol',
              {},
              li('Abrir el detalle del producto y hacer clic en Copiar a otras sucursales.'),
              li(
                'Vienen marcadas las sucursales que no lo tienen. Las que ya lo tienen aparecen sin casilla, con el aviso Ya lo tiene. Si una sucursal tiene otro producto con el mismo código, el aviso dice cuál. Si ese producto está desactivado, el aviso también lo dice.',
              ),
              li(
                'En la columna Cantidad inicial, escribir la cantidad con la que empieza en cada sucursal y, si vence, la fecha de vencimiento.',
              ),
              li('Hacer clic en Copiar producto.'),
            ),
            p(
              'La copia lleva el mismo nombre, código, categoría, unidad, precio de venta y precio de costo. La existencia y los movimientos no se copian. Si el producto ya está en todas las sucursales, o está desactivado, el botón no aparece. Un producto desactivado se activa primero con Editar producto.',
            ),
            capture('formulario para copiar un producto a otras sucursales'),
          ]
        : []),

      h('h2', {}, 'Registrar una entrada'),
      p('Cuando llega mercadería o hay que sumar existencia.'),
      h(
        'ol',
        {},
        li('Hacer clic en Registrar entrada, en Entrada de la fila del producto o en el detalle del producto.'),
        li('Buscar el producto si no está elegido.'),
        li('Escribir la cantidad. Para decimales se usa punto: 2.5.'),
        li('Escribir el lote, si lo trae, y la fecha de vencimiento.'),
        li('El precio de costo ya viene con el del producto. Cambiarlo solo si esta compra costó distinto.'),
        li('La fecha de la operación viene con hoy. Si la mercadería llegó otro día, elegir ese día.'),
        li('Elegir el motivo y hacer clic en Guardar entrada.'),
      ),
      capture('formulario de entrada con el precio de costo lleno'),

      h('h2', {}, 'Registrar una salida'),
      p('Al vender, al usar producto en consulta o cuando algo se daña o se vence.'),
      h(
        'ol',
        {},
        li('Hacer clic en Registrar salida.'),
        li('Buscar el producto y escribir la cantidad. El formulario muestra cuánto hay.'),
        li('Elegir el motivo.'),
        li('Si la salida fue otro día, cambiar la fecha de la operación.'),
        li('Hacer clic en Guardar salida.'),
      ),
      p('La salida se descuenta primero del lote que vence antes.'),
      capture('formulario de salida con la existencia disponible'),

      h('h2', {}, 'Registrar algo de otro día'),
      p(
        `Si una entrada o una salida se olvidó, se registra con la fecha en que pasó, hasta ${OPERATION_DATE_MAX_DAYS} días atrás. Una fecha posterior a hoy no se acepta. En Movimientos y en Reportes cuenta en esa fecha, y la fila muestra también cuándo se subió. La existencia de hoy es la misma con cualquier fecha, y una salida se acepta si hay existencia hoy, aunque ese día todavía no la hubiera.`,
      ),
      p(
        `Sin internet, los ${OPERATION_DATE_MAX_DAYS} días se cuentan desde el día en que se registró en este equipo, no desde el día en que se sube. Por eso, al subirse, la fecha puede quedar más atrás que ${OPERATION_DATE_MAX_DAYS} días.`,
      ),

      h('h2', {}, 'Movimientos'),
      p('Lista de entradas, salidas y anulaciones de la sucursal, de la más reciente a la más antigua.'),
      h(
        'ul',
        {},
        li('Buscar encuentra los movimientos de un producto por su nombre, su código o el número de lote.'),
        li(
          'Tipo, Motivo y Usuario dejan solo las entradas, salidas o anulaciones, un motivo (por ejemplo Merma o daño) o lo que registró una persona. Usuario lista a quienes registraron algo en la sucursal. Motivo no sirve para las anulaciones, porque su motivo se escribe a mano: para verlas se usa Tipo.',
        ),
        li('Desde y Hasta limitan las fechas. Si ningún movimiento coincide, Quitar filtros vuelve a mostrar todos.'),
        li(
          'Descargar movimientos (CSV) baja en un archivo que abre Excel los movimientos que coinciden con los filtros, también lo recién escrito en Buscar. Sin filtros baja todo el historial de la sucursal. El archivo trae una línea por lote: una salida que tomó de dos lotes trae las dos, aunque se busque uno solo.',
        ),
        li('Descargar inventario (CSV) baja la existencia de la sucursal.'),
      ),
      capture('lista de movimientos con filtros'),

      h('h2', {}, 'Corregir una entrada o una salida'),
      p(
        'Si una entrada o una salida se registró con la cantidad, el costo, el motivo o la nota equivocados, hacer clic en Corregir en su fila de Movimientos o del detalle del producto. Cambiar el dato, escribir por qué se corrige y hacer clic en Guardar corrección.',
      ),
      h(
        'ul',
        {},
        li(
          'La operación original queda con la marca Corregida, la corregida con la marca Corrige un registro anterior y la misma fecha, y la anulación que deja la corrección con la marca Anulación por corrección. Las tres quedan en Movimientos, en el CSV (columnas Anula a y Corrige a) y en la auditoría. Reportes cuenta solo la corregida y no suma esa anulación en Anulaciones.',
        ),
        li('Se puede corregir una entrada o una salida de cualquier fecha, no solo de los últimos días.'),
        li(
          'Una entrada corregida queda en el mismo lote. Si ya salió parte de ese lote, la cantidad corregida no puede ser menor que lo que salió; el aviso junto a Cantidad dice el mínimo.',
        ),
        li(
          'Una salida corregida vuelve a tomar de los mismos lotes que la original. Si la cantidad corregida es mayor, lo que falta sale primero del lote que vence antes.',
        ),
        li(
          'Anular la que tiene la marca Corrige un registro anterior no devuelve la original: la existencia queda como si no se hubiera registrado ninguna de las dos. Si hay que cambiar otro dato, corregirla en vez de anularla.',
        ),
        li(
          'Corregir necesita conexión, y el producto tiene que estar activo. El producto no se puede cambiar: para eso, anular y registrar de nuevo. El lote y la fecha de vencimiento se corrigen en el detalle del producto.',
        ),
      ),
      capture('ventana Corregir entrada con la cantidad y el precio de costo'),

      h('h2', {}, 'Anular un movimiento'),
      p(
        'Si un movimiento se registró mal, hacer clic en Anular en su fila de Movimientos y escribir el motivo. La existencia vuelve a como estaba y el movimiento queda marcado como anulado.',
      ),

      h('h2', {}, 'Corregir el lote o la fecha de vencimiento'),
      p(
        'Si al registrar una entrada se escribió mal el lote o la fecha de vencimiento, abrir el detalle del producto y, en Lotes con existencia, hacer clic en Corregir en la fila del lote. Cambiar el dato, escribir el motivo y hacer clic en Guardar cambios.',
      ),
      h(
        'ul',
        {},
        li('La existencia no cambia. Los movimientos de ese lote muestran el dato corregido; el dato anterior queda en la auditoría.'),
        li(
          'Si el producto ya tiene otro lote con el mismo lote y la misma fecha, aunque ya se haya terminado, el cambio no se guarda. Cambiar el lote o la fecha.',
        ),
        li(
          'Los lotes solo se corrigen con internet. Una entrada guardada sin conexión con el dato equivocado vuelve a crear ese lote al subirse: corregirlo otra vez.',
        ),
      ),
      capture('formulario para corregir el lote y la fecha de vencimiento'),

      ...adminSections(),

      h('h2', {}, 'Sin internet'),
      p(
        'Las entradas y las salidas se pueden registrar aunque se vaya el internet. Quedan guardadas en este equipo y se suben solas al volver la conexión. El botón de arriba a la derecha dice Sincronizado cuando ya se subió todo.',
      ),
      p(
        'Ese botón abre la lista de lo que falta subir. Si se eligió otra fecha de la operación, la lista la muestra debajo de cuándo se registró.',
      ),
      p('Antes de borrar el historial del navegador, revisar que diga Sincronizado.'),
      capture('botón de sincronización con operaciones pendientes'),

      h('h2', {}, 'Atajos de teclado'),
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Tecla'), h('th', { scope: 'col' }, 'Qué hace'))),
        h(
          'tbody',
          {},
          keyRow([kbd('/')], 'Ir a la búsqueda del inventario.'),
          keyRow([kbd('Alt'), ' + ', kbd('E')], 'Registrar entrada.'),
          keyRow([kbd('Alt'), ' + ', kbd('S')], 'Registrar salida.'),
          keyRow([kbd('Esc')], 'Cerrar una lista, el calendario o un formulario.'),
          keyRow([kbd('Enter'), ' o ', kbd('Espacio')], 'Abrir una lista y elegir la opción marcada.'),
          keyRow(['Flechas'], 'Recorrer las opciones de una lista, los días del calendario o las columnas de la gráfica de ventas.'),
        ),
      ),
    ),
  );
}
