import { h } from '../ui/dom.js';
import { session } from '../state.js';
import { OCCURRED_AT_MAX_AGE_DAYS, OCCURRED_AT_MAX_FUTURE_MINUTES } from '../shared/constants.js';

const capture = (text) => h('p', { class: 'capture-mark' }, `[Captura pendiente: ${text}]`);
const p = (...children) => h('p', {}, ...children);
const li = (...children) => h('li', {}, ...children);
const kbd = (key) => h('kbd', {}, key);

// Guía de uso. Se actualiza en el mismo cambio que modifica una pantalla (RD-11).
export function renderHelp(container) {
  const { expiryYellowDays, expiryRedDays } = session.me.settings;
  container.replaceChildren(
    h(
      'article',
      { class: 'help' },
      h('h1', {}, 'Ayuda'),
      p(
        'Esta herramienta lleva el inventario de cada sucursal mientras se termina el sistema completo. Todo lo que se registre aquí se puede pasar al sistema nuevo.',
      ),

      h('h2', {}, 'Entrar y salir'),
      p('Entrar con el usuario y la contraseña que entrega el superadmin. Funciona desde cualquier computadora con internet.'),
      h(
        'ul',
        {},
        li(
          'La pantalla de entrada muestra arriba el logo de Veterinaria Castro. En pantallas bajas, como una portátil con la escala de Windows al 125 %, el logo se ve más pequeño para que Usuario, Contraseña y Entrar quepan sin desplazarse.',
        ),
        li(
          'La pestaña del navegador lleva el icono de Veterinaria Castro: la herradura con la vaca sobre un cuadro crema con borde rojo. Con muchas pestañas abiertas, el icono ayuda a encontrar la herramienta.',
        ),
        li(
          'Después de 5 intentos con la contraseña equivocada desde un mismo equipo, el usuario queda bloqueado 15 minutos en ese equipo; desde otro equipo puede entrar. Si queda bloqueado en 3 equipos distintos en un mismo día, se bloquea en todos los equipos, aunque después escriba la contraseña correcta, y se cierran sus sesiones abiertas. Sigue así hasta que el superadmin le cambie la contraseña. En Administración, Usuarios, aparece como Bloqueado mientras esté bloqueado en algún equipo, y como Bloqueado en todos los equipos en el otro caso. Cambiar la contraseña quita los dos bloqueos. Si el bloqueado en todos los equipos es el superadmin, se desbloquea desde la terminal del servidor con el comando unblock-user.',
        ),
        li(
          'Si desde un mismo equipo se intenta entrar muchas veces seguidas, aparece el aviso «Demasiados intentos desde este equipo». Hay que esperar un minuto.',
        ),
        li(
          `La sesión se cierra sola después de ${session.me.idleMinutes} minutos sin usar la herramienta. Si había un formulario abierto, se oculta y aparece la pantalla de entrada; al entrar de nuevo con el mismo usuario, el formulario vuelve con lo escrito y falta hacer clic en Guardar. Si entra otro usuario, el formulario se descarta.`,
        ),
        li('Con la herramienta abierta en varias pestañas, la sesión solo se cierra por inactividad cuando no se usó ninguna de ellas.'),
        li(
          'La sesión es una sola para todo el navegador. Si en otra pestaña se cierra sesión y entra otra persona, al volver a usar esta pestaña aparece la pantalla de entrada con el aviso En este navegador se entró con otro usuario. Nada de lo que se haga en ella queda a nombre de la otra persona; si había un formulario abierto, vuelve con lo escrito al entrar de nuevo con el mismo usuario.',
        ),
        li('Para salir, usar Cerrar sesión, abajo en el menú de la izquierda.'),
      ),
      capture('pantalla de inicio de sesión'),

      h('h2', {}, 'Dónde está cada cosa'),
      h(
        'ul',
        {},
        li(
          'El menú de la izquierda lleva a Inicio, Inventario, Movimientos, Administración (o Auditoría, para el administrador) y Ayuda. La pantalla abierta aparece resaltada en blanco. Arriba está el logo de Veterinaria Castro, que también lleva a Inicio. Abajo está Cerrar sesión.',
        ),
        li(
          'El encabezado de arriba muestra la sucursal a la izquierda y, a la derecha, el estado de sincronización y el nombre y el tipo de usuario. Un nombre muy largo se corta en dos líneas con puntos suspensivos. Quien ve todas las sucursales cambia de sucursal con el selector Sucursal del encabezado; en el celular ese selector ocupa su propia fila, debajo del botón Menú.',
        ),
        li(
          'En el celular, la tableta y las pantallas de menos de 1280 px de ancho el menú se oculta. Se abre con el botón Menú, arriba a la izquierda, y se cierra con la X que está arriba del logo, con Esc, tocando fuera del menú o al elegir una pantalla. Al elegir una pantalla con el teclado, el foco queda al inicio de esa pantalla. En el celular el encabezado muestra solo las iniciales del usuario; el nombre y el tipo de usuario aparecen dentro del menú, sobre Cerrar sesión.',
        ),
        li('Con el teclado, el primer Tab muestra Ir al contenido, que salta el menú y lleva directo a la pantalla abierta.'),
      ),
      capture('menú de la izquierda y encabezado con la sucursal y el usuario'),
      capture('menú abierto en el celular'),

      h('h2', {}, 'Qué puede hacer cada usuario'),
      h(
        'ul',
        {},
        li(
          'Cajero: trabaja solo en su sucursal. Registra entradas y salidas, crea y edita productos, cambia precios, anula movimientos de su sucursal y descarga los archivos CSV.',
        ),
        li(
          'Administrador: es de solo consulta. Ve todas las sucursales y elige cuál ver con el selector Sucursal del encabezado; al entrar empieza en la primera en orden alfabético. Ve Inicio, Inventario, el detalle de cada producto, Movimientos, la Auditoría y la Ayuda, y descarga los archivos CSV. No registra, no edita y no anula, así que esos botones no le aparecen.',
        ),
        li(
          'Superadmin: puede todo lo anterior en cualquier sucursal y es el único que entra a Administración para crear usuarios, sucursales, categorías y cambiar las alertas.',
        ),
      ),

      h('h2', {}, 'Inicio'),
      p(
        `Debajo del título Inicio y la fecha de hoy, muestra cuántos productos necesitan atención en la sucursal: lotes vencidos, que vencen en ${expiryRedDays} días o menos, que vencen después de eso y hasta ${expiryYellowDays} días, existencia baja y agotados. Cada número abre el inventario ya filtrado.`,
      ),
      p('Los botones Registrar entrada y Registrar salida permiten buscar el producto por nombre o código sin pasar por el inventario.'),
      capture('inicio con las alertas de la sucursal'),

      h('h2', {}, 'Inventario'),
      p('Lista de todos los productos con su existencia en la sucursal, el próximo vencimiento, el precio y el costo.'),
      h(
        'ul',
        {},
        li('Buscar escribe por nombre o por código. Categoría y Estado filtran la lista.'),
        li(
          'Quien edita productos puede marcar Incluir productos desactivados para ver los que se desactivaron; aparecen con la etiqueta Desactivado y se vuelven a activar desde Editar producto.',
        ),
        li('La lista se muestra por páginas de 10, 25 o 50 productos. Al volver de un producto se conserva la página y los filtros.'),
        li('Los botones Entrada y Salida de cada fila registran el movimiento de ese producto. El administrador no los tiene.'),
        li(
          'Al hacer clic en un producto se abre su detalle. Sus lotes y sus movimientos se muestran por páginas de 25, que se pueden cambiar a 10 o 50.',
        ),
      ),
      capture('lista de inventario con filtros'),

      h('h2', {}, 'Semáforo de vencimiento'),
      p('Cada lote se marca según los días que faltan para su fecha de vencimiento. El color siempre va con su texto:'),
      h(
        'ul',
        {},
        li('Vencido: la fecha ya pasó. Se puede registrar la salida, pero la herramienta muestra un aviso.'),
        li(`Vence pronto: faltan ${expiryRedDays} días o menos.`),
        li(`Por vencer: faltan más de ${expiryRedDays} y hasta ${expiryYellowDays} días.`),
        li('Vigente: falta más tiempo.'),
        li('Sin vencimiento: el producto no lleva fecha.'),
      ),
      p(
        'En Inventario, el filtro Estado tiene Vence pronto y Por vencer con los mismos días. El superadmin puede cambiar estos días en Administración, Alertas y categorías.',
      ),

      h('h2', {}, 'Crear un producto'),
      h(
        'ol',
        {},
        li('En Inventario, hacer clic en Nuevo producto.'),
        li('Escribir el nombre, elegir la categoría y la unidad de medida. El código es opcional.'),
        li('Marcar Se vende por fracción si se vende por libra o por pastilla suelta. Así acepta cantidades como 2.5.'),
        li('Marcar Tiene fecha de vencimiento si el producto vence. Así cada entrada pide la fecha.'),
        li(
          'El producto queda solo en esta sucursal. Para guardar el costo hace falta el precio. Una vez guardado, el precio se puede cambiar pero no dejar vacío.',
        ),
        li('Hacer clic en Crear producto.'),
      ),
      p(
        'Cada sucursal tiene su propio catálogo. Lo que se crea o se cambia en una sucursal no aparece en las otras, y otra sucursal puede tener un producto con el mismo nombre o código. Un producto se edita desde su detalle, con Editar producto. Un producto desactivado deja de aparecer en las búsquedas de su sucursal. Al cambiar de sucursal con el producto abierto, se vuelve al inventario de la sucursal elegida.',
      ),
      p(
        'Se vende por fracción no se puede desmarcar mientras el producto tenga existencia con decimales. Primero se ajusta la existencia a un número entero con una entrada o una salida con el motivo Ajuste por conteo.',
      ),
      capture('formulario de nuevo producto'),

      h('h2', {}, 'Registrar una entrada'),
      p('Se usa cuando llega mercadería, para cargar el inventario inicial o para corregir un conteo hacia arriba.'),
      h(
        'ol',
        {},
        li('Hacer clic en Registrar entrada, en Inicio, en la fila del producto o en su detalle.'),
        li(
          'Escribir la cantidad. En productos por fracción admite hasta 3 decimales, separados con punto: 2.5. La coma separa los miles, igual que en las pantallas: 1,500 son mil quinientos. Una coma que no separa miles, como en 1,5, se marca como error para no guardar 15 por equivocación; lo mismo vale para el costo y el precio.',
        ),
        li(
          'Escribir el lote y la fecha de vencimiento si el producto los lleva. La fecha se escribe como aaaa-mm-dd, o se elige en el calendario que abre el icono de la derecha del campo.',
        ),
        li('Si la fecha de vencimiento ya pasó, el formulario lo avisa. La entrada se puede guardar igual.'),
        li('El costo por unidad es opcional.'),
        li('Elegir el motivo y hacer clic en Guardar entrada.'),
      ),
      p('Si el lote y la fecha ya existen, la cantidad se suma a ese lote. Al guardar, el aviso muestra la cantidad que quedó registrada.'),
      capture('formulario de entrada con lote y vencimiento'),

      h('h2', {}, 'Registrar una salida'),
      p('Se usa al vender, al usar producto en consulta, por merma, por vencimiento o para corregir un conteo hacia abajo.'),
      h(
        'ol',
        {},
        li('Hacer clic en Registrar salida.'),
        li('Escribir la cantidad. El formulario muestra cuánto hay disponible.'),
        li('Elegir el motivo y hacer clic en Guardar salida.'),
      ),
      p('La salida descuenta primero del lote que vence antes. Si una salida necesita más de un lote, se reparte sola.'),
      p(
        'No se puede sacar más de lo que hay. Si el número no cuadra con lo que hay en el estante, registrar una entrada o una salida con el motivo Ajuste por conteo. Sin conexión, el formulario solo avisa y el servidor lo revisa al subir la salida (ver Trabajar sin internet).',
      ),
      capture('formulario de salida con la existencia disponible'),

      h('h2', {}, 'Movimientos'),
      p(
        'Lista de entradas, salidas y anulaciones de la sucursal, de la más reciente a la más antigua. Se puede filtrar por tipo y por fechas; la fecha Hasta tiene que ser igual o posterior a Desde. Las fechas se escriben como aaaa-mm-dd o se eligen con el icono de calendario de cada campo.',
      ),
      h(
        'ul',
        {},
        li('Descargar inventario (CSV) baja la existencia por lote en un archivo que abre Excel.'),
        li('Descargar movimientos (CSV) baja todo el historial de la sucursal.'),
        li('Si la sesión terminó, al descargar aparece la pantalla de entrada con el aviso La sesión terminó.'),
        li(
          'Si el servidor no logra preparar el archivo, aparece el aviso El servidor no pudo preparar el archivo: volver a intentar en unos minutos.',
        ),
      ),
      capture('lista de movimientos con filtros'),

      h('h3', {}, 'Elegir una fecha en el calendario'),
      h(
        'ul',
        {},
        li('El icono de calendario, a la derecha del campo, abre el calendario. Escribir en el campo lo cierra.'),
        li(
          'Las flechas a los lados del mes pasan al mes anterior o al siguiente. Para ir a otro año, por ejemplo a un vencimiento de 2029, hacer clic en el nombre del mes: aparecen los 12 meses del año, las flechas cambian de año y al elegir un mes vuelven los días.',
        ),
        li('Hoy pone la fecha de hoy. Borrar deja el campo vacío; en Movimientos eso quita el filtro de esa fecha.'),
        li('Una fecha pegada con espacios al principio o al final entra sin ellos.'),
      ),
      capture('calendario abierto con la vista de meses'),

      h('h2', {}, 'Anular un movimiento'),
      p(
        'El cajero anula los movimientos de su sucursal con el botón Anular de Movimientos; el superadmin, los de cualquiera. El administrador no anula. Los movimientos no se borran: la anulación revierte la existencia y el movimiento queda marcado como anulado, con el motivo, la fecha y quién lo anuló.',
      ),
      p('Una entrada no se puede anular si ya salió parte de ese lote. En ese caso, registrar una salida con el motivo Ajuste por conteo.'),

      h('h2', {}, 'Administración'),
      p('Solo para el superadmin. El administrador ve en su lugar Auditoría, con el mismo registro descrito abajo.'),
      h(
        'ul',
        {},
        li(
          'Usuarios: crear usuarios de cualquier rol, cambiar su rol, su sucursal o su contraseña, y desactivarlos. Solo el cajero lleva sucursal. Debajo de Rol, el formulario resume qué puede hacer cada uno. Siempre queda al menos un superadmin activo: al último no se le puede cambiar el rol ni desactivarlo, y el aviso aparece junto al Rol o junto a Usuario activo, según lo que se cambió.',
        ),
        li(
          'Sucursales: crear sucursales, cambiarles el nombre y desactivarlas. La lista se muestra por páginas de 10, 25 o 50 sucursales. El selector de sucursal se actualiza al guardar. Los cajeros de una sucursal desactivada no pueden entrar, pero se pueden editar o desactivar; su sucursal aparece marcada como desactivada.',
        ),
        li(
          'Alertas y categorías: días de los avisos de vencimiento, existencia mínima para el aviso de existencia baja (con 0 solo avisa de los agotados) y categorías de productos.',
        ),
        li(
          'Auditoría: registro de inicios de sesión, cambios de usuarios, productos y precios, entradas, salidas y anulaciones, con montos y cantidades en el formato de las pantallas. Lo hecho desde la terminal del servidor aparece con el usuario Terminal del servidor. No se puede editar ni borrar.',
        ),
      ),

      h('h2', {}, 'Trabajar sin internet'),
      p(
        'Las entradas y las salidas se pueden registrar aunque se corte el internet. Se guardan en este navegador y se suben solas al servidor cuando vuelve la conexión, en el orden en que se registraron y con la hora real en que se hicieron.',
      ),
      h(
        'ul',
        {},
        li(
          'Al guardar sin conexión, el formulario se cierra y aparece el aviso Entrada guardada sin conexión o Salida guardada sin conexión. No hace falta volver a guardar.',
        ),
        li(
          'Sin conexión, el buscador de productos usa el catálogo que este equipo guardó la última vez que hubo internet. La existencia que muestra es la de ese momento, sumando y restando lo que falta subir.',
        ),
        li(
          'El catálogo se guarda por sucursal, al abrirla con internet. Si el superadmin cambia a una sucursal que nunca abrió en este equipo, el buscador lo avisa y sin internet no se puede registrar en ella. Los productos desactivados no se guardan, así que sin internet no aparecen aunque esté marcado Incluir productos desactivados.',
        ),
        li(
          'Si una salida pide más de lo que hay según lo guardado, el formulario lo avisa pero deja guardarla. Al subirla, el servidor revisa la existencia real y sigue descontando primero del lote que vence antes.',
        ),
        li(
          `Si la página se recarga o el navegador se cierra sin internet, la herramienta vuelve a abrir con el último usuario que entró en este equipo, con el aviso Sin conexión con el servidor, siempre que no hayan pasado ${session.me.idleMinutes} minutos sin usarla.`,
        ),
        li(
          `Sin internet la sesión también se cierra sola después de ${session.me.idleMinutes} minutos sin usar la herramienta, y para volver a entrar hace falta internet. Lo que falta subir se conserva.`,
        ),
        li('Si el servidor no responde (por ejemplo, mientras se reinicia), la herramienta funciona igual que sin internet.'),
        li(
          'Sin internet solo se pueden registrar entradas y salidas, ver el inventario guardado en este equipo y revisar lo que falta subir. Crear o editar productos, cambiar precios, anular, ver movimientos y la administración necesitan conexión; esas pantallas lo avisan, y un formulario abierto conserva lo escrito para volver a guardar cuando regrese el internet. El administrador no registra, así que sin internet solo ve el inventario guardado y no tiene el botón de sincronización, salvo que en ese equipo le haya quedado algo sin subir de antes.',
        ),
        li('Para entrar por primera vez en un equipo hace falta internet.'),
      ),
      capture('aviso de sin conexión debajo del encabezado y el formulario de salida con la existencia guardada'),

      h('h3', {}, 'Estado de sincronización'),
      p(
        'En el encabezado, a la derecha y junto al nombre del usuario, un botón muestra si falta algo por subir. El texto siempre dice el estado:',
      ),
      h(
        'ul',
        {},
        li('Sincronizado: todo lo registrado en este equipo ya está en el servidor.'),
        li(
          'N pendientes: hay operaciones guardadas en este navegador que todavía no se subieron. Se intentan subir cada 30 segundos y en cuanto vuelve el internet.',
        ),
        li(
          'N con error: el servidor no aceptó esas operaciones, por ejemplo porque ya no hay existencia suficiente para una salida. Las demás se siguen subiendo.',
        ),
        li(
          'Si el servidor falla 3 veces seguidas con la misma operación, esa queda con error y se puede reintentar más tarde; las que vienen detrás se siguen subiendo.',
        ),
        li(
          'N de otro usuario: hay operaciones de otra persona que trabajó en este equipo. Se suben cuando esa persona vuelva a entrar aquí.',
        ),
      ),
      p(
        'Al subirse lo pendiente aparece un solo aviso con lo que se subió y lo que no; con la lista abierta no aparece, porque la lista ya lo muestra.',
      ),
      p(
        'Al hacer clic en el botón se abre la lista con el tipo, el producto, la cantidad, la hora en que se registró y el estado; si hay operaciones con error, también el mensaje del servidor, y si hay de otro usuario, de quién son. Para una operación con error:',
      ),
      h(
        'ul',
        {},
        li(
          'Reintentar la vuelve a enviar. Sirve si se corrigió el problema, por ejemplo después de registrar la entrada que faltaba o de activar el producto. No aparece cuando volver a enviarla no cambia nada: una hora adelantada, una operación de hace demasiados días o una sucursal que ya no es la del usuario.',
        ),
        li('Descartar la borra de este navegador sin subirla. Pide confirmar antes.'),
      ),
      p(
        'Las operaciones de otro usuario solo se ven. El superadmin puede descartarlas, por ejemplo si ese usuario se desactivó y ya no va a entrar; la confirmación dice de quién son.',
      ),
      p(
        'Si al cajero lo cambian de sucursal antes de que se suba lo que registró sin internet, esas operaciones quedan con error y no se aplican en la sucursal nueva. Si hace falta, se registran de nuevo.',
      ),
      p(
        'En Movimientos, una operación registrada sin conexión muestra la hora en que se hizo y, debajo, la hora en que se subió. Los filtros de fecha y la descarga en CSV usan la hora en que se hizo.',
      ),
      p(
        `El servidor no acepta operaciones con una hora adelantada más de ${OCCURRED_AT_MAX_FUTURE_MINUTES} minutos ni registradas hace más de ${OCCURRED_AT_MAX_AGE_DAYS} días; quedan con error y el mensaje dice qué hacer.`,
      ),
      capture('lista de operaciones sin subir con una salida con error'),

      h('h3', {}, 'Lo que falta subir puede perderse'),
      p(
        'Lo pendiente queda guardado solo en el navegador de este equipo, no en el servidor. Se pierde si se borran los datos de navegación (historial, cookies o datos de sitios), si se usa una ventana privada o de incógnito, o si se cambia de equipo o de navegador antes de que se suba. Antes de limpiar el navegador, revisar que el botón diga Sincronizado.',
      ),
      p(
        'Al cerrar sesión con operaciones sin subir, la herramienta avisa y las conserva: se suben cuando ese mismo usuario vuelva a entrar en este equipo. Si entra otra persona, las de la primera esperan.',
      ),
      p(
        'Si la sesión venció mientras no había internet, o si el navegador se cerró sin internet, al volver la conexión puede aparecer la pantalla de entrada; al entrar de nuevo con el mismo usuario se sube lo pendiente. La pantalla de entrada avisa cuántas operaciones esperan y de quién son.',
      ),
      p(
        'Cerrar sesión sin internet también funciona: la sesión se termina en el servidor apenas vuelve la conexión, antes de que alguien pueda usarla, y para entrar de nuevo hace falta internet.',
      ),

      h('h2', {}, 'Atajos de teclado'),
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Tecla'), h('th', { scope: 'col' }, 'Qué hace'))),
        h(
          'tbody',
          {},
          h('tr', {}, h('td', {}, kbd('/')), h('td', {}, 'Ir a la búsqueda del inventario.')),
          h(
            'tr',
            {},
            h('td', {}, kbd('Alt'), ' + ', kbd('E')),
            h('td', {}, 'Registrar entrada. No hace nada con el usuario administrador.'),
          ),
          h(
            'tr',
            {},
            h('td', {}, kbd('Alt'), ' + ', kbd('S')),
            h('td', {}, 'Registrar salida. No hace nada con el usuario administrador.'),
          ),
          h(
            'tr',
            {},
            h('td', {}, kbd('Esc')),
            h(
              'td',
              {},
              'Cerrar una lista desplegable, el calendario, un formulario o el menú abierto en el celular. Si hay cambios sin guardar, pide confirmación. En la vista de meses del calendario, Esc vuelve a los días. El calendario también se cierra al salir con Tab.',
            ),
          ),
          h(
            'tr',
            {},
            h('td', {}, kbd('Enter'), ' o ', kbd('Espacio')),
            h('td', {}, 'Abrir una lista desplegable y elegir la opción marcada, o el día o el mes marcado del calendario.'),
          ),
          h(
            'tr',
            {},
            h('td', {}, kbd('Alt'), ' + ', kbd('↓')),
            h('td', {}, 'Abrir el calendario desde un campo de fecha. Al cerrarlo con Esc, el cursor vuelve al campo.'),
          ),
          h('tr', {}, h('td', {}, 'Flechas'), h('td', {}, 'Recorrer las opciones de una lista, o los días o los meses del calendario.')),
          h(
            'tr',
            {},
            h('td', {}, kbd('Re Pág'), ' y ', kbd('Av Pág')),
            h('td', {}, 'Cambiar de mes en el calendario. En la vista de meses, cambiar de año.'),
          ),
          h(
            'tr',
            {},
            h('td', {}, kbd('Shift'), ' + ', kbd('Re Pág'), ' y ', kbd('Shift'), ' + ', kbd('Av Pág')),
            h('td', {}, 'Cambiar de año en el calendario sin salir de los días.'),
          ),
          h(
            'tr',
            {},
            h('td', {}, kbd('Shift'), ' + ', kbd('Tab'), ' desde un día'),
            h('td', {}, 'Llegar al nombre del mes; con Enter se abre la vista de los 12 meses.'),
          ),
        ),
      ),
    ),
  );
}
