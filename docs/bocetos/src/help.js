// Ayuda de los bocetos: el botón de cada pantalla abre su página, y la sección Ayuda muestra el índice del manual.
// Es la estructura que tendrá el manual de la app (propuesta 2.9); el texto completo se escribe en cada fase.
import { h } from '../../../inventario-temporal/public/js/ui/dom.js';
import { openModal } from '../../../inventario-temporal/public/js/ui/modal.js';
import { pageHead } from './ui.js';

export const PAGES = {
  inicio: {
    title: 'Inicio',
    purpose:
      'Muestra lo del día y lo que requiere atención: lo vendido hoy, el efectivo que debería haber en la caja, lo que deben los clientes con crédito, los productos vencidos, por vencer y por acabarse, y las ventas de los últimos días.',
    steps: [
      'Leer Vendido hoy: el monto ya resta las ventas anuladas y las devoluciones del día.',
      'Tocar Vendido hoy, Efectivo en caja o Por cobrar a clientes para ir a Ventas registradas, Caja o Clientes con crédito.',
      'En Requiere atención, tocar una alerta para ver en Inventario solo esos productos: lotes vencidos, que vencen pronto o que se están acabando.',
      'Estado de los lotes muestra en un medidor qué parte de los lotes con fecha de vencimiento sigue vigente, con la cantidad de cada estado debajo.',
      'Por acabarse compara con una barra la existencia de cada producto con la cantidad mínima de la sucursal.',
      'Ventas recientes y Clientes con saldo muestran las últimas ventas y quién debe más; Ver todas y Ver clientes llevan a la lista completa.',
      'Ventas por día muestra en barras lo vendido en cada uno de los últimos días, sin anuladas ni devoluciones.',
      'Usar Registrar mercadería para ir directo a la entrada de mercadería.',
    ],
    fields: [],
    messages: [],
    capture: 'Inicio con el resumen del día, la caja abierta, alertas de vencimiento y ventas por día',
  },
  vender: {
    title: 'Vender',
    purpose: 'Arma la venta con productos y servicios, aplica descuentos y cobra al contado, con pago mixto o a crédito.',
    steps: [
      'Escribir el nombre o el código en Buscar producto o servicio (F2) y elegir con las flechas y Enter.',
      'Cambiar la cantidad (F4) o la unidad, por ejemplo saco o libra. En un servicio, cambiar el precio si hace falta.',
      'Aplicar un descuento a una línea o al total, si corresponde.',
      'Cobrar (F8): elegir los métodos de pago, escribir el efectivo recibido para ver el cambio, y confirmar.',
    ],
    fields: ['Cantidad mayor que 0', 'Al menos un pago que complete el total, o un cliente si es a crédito'],
    messages: [
      'La cantidad tiene que ser mayor que 0.',
      'Faltan L 0.00 para completar el total.',
      'El efectivo recibido no alcanza: faltan L 0.00.',
      'Seleccionar el cliente que lleva la venta a crédito.',
      'Con esta venta el saldo queda en L 0.00, arriba del límite de L 0.00. Se puede continuar si quien vende lo decide.',
      'El descuento tiene que ser mayor que 0.',
      'El porcentaje tiene que ser un número mayor que 0 y hasta 100, con hasta 2 decimales.',
      'El precio tiene que ser mayor que 0.',
      'La caja de hoy ya se cerró. Solo el administrador la puede reabrir.',
    ],
    shortcuts: true,
    capture: 'Pantalla de venta con dos productos y un servicio agregados',
  },
  ventas: {
    title: 'Ventas registradas',
    purpose: 'Busca una venta por número o fecha para ver su detalle, reimprimir el ticket, registrar una devolución o anularla.',
    steps: [
      'Escribir el número o elegir la fecha.',
      'Tocar la venta para abrir su detalle.',
      'Elegir Reimprimir ticket, Registrar devolución o Anular venta.',
      'La devolución devuelve lo cobrado por esos productos, con su parte del descuento. En una venta a crédito rebaja primero lo que el cliente debe de esa venta, y solo el resto sale de la caja.',
      'Una venta que ya tiene una devolución no se puede anular. Con la caja de hoy cerrada no se puede devolver ni anular.',
    ],
    fields: ['Motivo, al anular o devolver'],
    messages: [
      'Ingresar el motivo de la anulación.',
      'Marcar al menos un producto para devolver.',
      'Esta venta ya tiene una devolución y no se puede anular. Para deshacer el resto, registrar la devolución de lo que queda.',
      'La caja de hoy ya se cerró. Solo el administrador la puede reabrir.',
    ],
    capture: 'Detalle de una venta con los botones de reimprimir, devolver y anular',
  },
  inventario: {
    title: 'Inventario',
    purpose: 'Lista los productos de la sucursal con su existencia, su precio y sus alertas.',
    steps: [
      'Buscar por nombre o código, o filtrar por categoría o alerta.',
      'Tocar un producto para ver sus lotes y su precio, o para registrar un ajuste.',
    ],
    fields: [],
    messages: [],
    capture: 'Lista de inventario filtrada por productos por vencer',
  },
  producto: {
    title: 'Detalle del producto',
    purpose:
      'Muestra los lotes con su vencimiento y el precio en esta sucursal por cada unidad de venta. Desde aquí se edita el producto, se cambian sus precios, se rebaja lo dañado, perdido o vencido y se desactiva.',
    steps: [
      'Revisar los lotes: se vende primero el que vence antes.',
      'Para cambiar precios, tocar Cambiar precios. Ahí también se agrega una unidad de venta, por ejemplo una caja de 10.',
      'Para rebajar, tocar Ajuste de inventario y elegir el lote, la cantidad y el motivo.',
      'Para dejar de venderlo, tocar Desactivar producto. Su historial se conserva y se puede activar de nuevo.',
    ],
    fields: ['Código y nombre, al editar', 'Precio de cada unidad', 'Lote, cantidad y motivo, en el ajuste'],
    messages: [
      'Ya hay un producto o servicio con ese código.',
      'Ya hay una unidad con ese nombre.',
      'El precio tiene que ser mayor que 0.',
      'Seleccionar el lote del que sale.',
      'Seleccionar el motivo del ajuste.',
    ],
    capture: 'Detalle de un producto con dos lotes',
  },
  entrada: {
    title: 'Entrada de mercadería',
    purpose: 'Registra lo que llegó a la sucursal. Cada producto entra como un lote con su costo y, si vence, su fecha.',
    steps: [
      'Elegir el producto. Hasta elegirlo, Unidad dice Según el producto, y Vencimiento también; en un producto que no vence, Vencimiento dice Este producto no vence.',
      'Elegir la unidad y escribir la cantidad.',
      'Escribir el costo de cada unidad y, si vence, la fecha de vencimiento. El lote es opcional.',
      'Agregar otro producto si llegó más de uno: cada uno sale con su número (Producto 1, Producto 2) y se quita con Quitar este producto.',
      'Tocar Guardar entrada.',
      'Si el producto no está en la lista, crearlo con Producto nuevo.',
    ],
    fields: ['Producto', 'Unidad', 'Cantidad', 'Costo', 'Vencimiento, en productos que vencen'],
    messages: [
      'Seleccionar el producto que llegó.',
      'Este producto vence: ingresar la fecha de vencimiento del lote.',
      'Esa fecha ya pasó. Revisar el vencimiento en el empaque del lote.',
      'Ingresar el costo.',
    ],
    capture: 'Entrada de mercadería con dos productos',
  },
  clientes: {
    title: 'Clientes con crédito',
    purpose: 'Lista los clientes con crédito, su límite y su saldo.',
    steps: ['Buscar por nombre o identidad.', 'Tocar Cliente nuevo para registrar uno, o un cliente para ver su ficha.'],
    fields: ['Nombre', 'Límite de crédito'],
    messages: ['Ingresar el nombre del cliente.', 'Ingresar el límite de crédito.'],
    capture: 'Lista de clientes con crédito',
  },
  cliente: {
    title: 'Ficha del cliente',
    purpose: 'Muestra el saldo, las compras a crédito y los abonos de un cliente, y recibe abonos.',
    steps: ['Tocar Recibir abono.', 'Escribir el monto por cada método de pago y confirmar. El abono suma a la caja del día.'],
    fields: ['Monto del abono'],
    messages: ['Ingresar el monto del abono.', 'El abono pasa el saldo por L 0.00. El abono tiene que ser de L 0.00 o menos.'],
    capture: 'Ficha de un cliente con compras y abonos',
  },
  caja: {
    title: 'Caja',
    purpose: 'Abre el día con el fondo fijo, registra las salidas para gastos y cierra con el efectivo contado.',
    steps: [
      'Abrir caja al empezar el día. La primera venta o el primer abono también la abren.',
      'Registrar cada salida de efectivo para gastos con su motivo.',
      'Al cerrar, contar el efectivo de la gaveta, escribirlo y revisar la diferencia. Cerrar caja.',
    ],
    fields: ['Efectivo contado', 'Monto y motivo de cada salida'],
    messages: ['Ingresar el efectivo contado.', 'Ingresar el motivo de la salida.'],
    capture: 'Resumen del día y cierre con diferencia',
  },
  servicios: {
    title: 'Servicios',
    purpose:
      'Lista los servicios con su precio sugerido en esta sucursal y si se ofrecen aquí. Vacunación y desparasitación se cobran como producto.',
    steps: [
      'Tocar Servicio nuevo para crear uno, o Editar para cambiar su precio sugerido.',
      'Quitar la marca Se ofrece en esta sucursal para que no aparezca al vender.',
    ],
    fields: ['Código', 'Nombre', 'Precio sugerido'],
    messages: ['Ingresar el nombre.', 'Ya hay un producto o servicio con ese código.', 'El precio tiene que ser mayor que 0.'],
    capture: 'Lista de servicios con su precio sugerido',
  },
  usuarios: {
    title: 'Usuarios',
    purpose: 'Solo para el administrador. Crea los usuarios de la sucursal, restablece su contraseña y los desactiva.',
    steps: [
      'Tocar Usuario nuevo, escribir el nombre, el usuario, el puesto y una contraseña temporal.',
      'La persona cambia la contraseña en su primer inicio de sesión.',
      'Desactivar a quien ya no trabaja en la sucursal. Sus ventas se conservan con su nombre.',
    ],
    fields: ['Nombre', 'Usuario', 'Puesto', 'Contraseña temporal de al menos 8 caracteres'],
    messages: ['Ya hay un usuario con ese nombre.', 'La contraseña tiene que tener al menos 8 caracteres.'],
    capture: 'Lista de usuarios de la sucursal',
  },
  configuracion: {
    title: 'Configuración',
    purpose:
      'Solo para el administrador. Ajusta los días de los avisos de vencimiento, el mínimo de por acabarse, el fondo fijo de la caja y el ancho del ticket.',
    steps: ['Cambiar los valores necesarios.', 'Tocar Guardar configuración. El cambio se aplica desde ese momento.'],
    fields: ['Días del aviso amarillo y del rojo', 'Cantidad mínima', 'Fondo fijo'],
    messages: ['El aviso rojo tiene que ser de menos días que el amarillo.', 'Ingresar un número entero de días, mayor que 0.'],
    capture: 'Configuración de la sucursal',
  },
  reportes: {
    title: 'Reportes',
    purpose: 'Los 11 reportes de la sucursal en tablas, por día, mes o rango, con descarga en PDF o Excel.',
    steps: [
      'Elegir el reporte y el período.',
      'Revisar la tabla y descargarla si hace falta.',
      'Ventas y Ganancia muestran lo cobrado: ya restan los descuentos y lo devuelto. Descuentos y devoluciones dice quién dio cada descuento y quién registró cada devolución.',
    ],
    fields: [],
    messages: ['La fecha final tiene que ser igual o posterior a la inicial.'],
    capture: 'Reporte de ventas del mes',
  },
};

export const GUIDES = [
  'Hacer una venta',
  'Vender a crédito',
  'Recibir un abono',
  'Registrar una devolución',
  'Registrar mercadería',
  'Hacer un ajuste de inventario',
  'Cerrar la caja',
];

const SHORTCUTS = [
  ['F2', 'Buscar producto o servicio'],
  ['F4', 'Cambiar la cantidad de la última línea'],
  ['F8', 'Cobrar'],
  ['Alt+1, Alt+2, Alt+3', 'En el cobro: efectivo, transferencia o tarjeta'],
  ['Alt+4', 'En el cobro: venta a crédito'],
  ['Enter', 'En el cobro: confirmar'],
];

export function shortcutList(attrs = {}) {
  return h(
    'dl',
    attrs,
    SHORTCUTS.map(([key, label]) => [h('dt', {}, h('kbd', {}, key)), h('dd', {}, label)]),
  );
}

function pageContent(page) {
  return h(
    'div',
    { class: 'stack help-page' },
    h('p', {}, page.purpose),
    h('p', { class: 'capture-mark' }, `[Captura pendiente: ${page.capture}]`),
    h('h3', {}, 'Pasos'),
    h(
      'ol',
      {},
      page.steps.map((s) => h('li', {}, s)),
    ),
    page.fields.length
      ? [
          h('h3', {}, 'Campos obligatorios'),
          h(
            'ul',
            {},
            page.fields.map((f) => h('li', {}, f)),
          ),
        ]
      : null,
    page.messages.length
      ? [
          h('h3', {}, 'Mensajes que pueden aparecer'),
          h(
            'ul',
            {},
            page.messages.map((m) => h('li', {}, m)),
          ),
        ]
      : null,
    page.shortcuts ? [h('h3', {}, 'Atajos de teclado'), shortcutList({ class: 'shortcuts' })] : null,
  );
}

export function openScreenHelp(key) {
  if (key === 'indice') {
    location.hash = '#/ayuda';
    return;
  }
  const page = PAGES[key];
  openModal({ title: `Ayuda: ${page.title}`, size: 'lg', body: pageContent(page) });
}

export function renderHelpIndex(container) {
  container.replaceChildren(
    pageHead('Ayuda', 'Manual de la app. Funciona sin internet.'),
    h(
      'section',
      { class: 'panel stack' },
      h('h2', {}, 'Una página por pantalla'),
      h('p', {}, 'El botón Ayuda de arriba abre la página de la pantalla en la que se está.'),
      h(
        'ul',
        { class: 'help-index' },
        Object.entries(PAGES).map(([key, page]) =>
          h('li', {}, h('button', { type: 'button', class: 'btn btn-link', onclick: () => openScreenHelp(key) }, page.title)),
        ),
      ),
    ),
    h(
      'section',
      { class: 'panel stack' },
      h('h2', {}, 'Guías de las tareas diarias'),
      h('p', {}, 'Cada guía explica la tarea paso a paso y trae un recorrido guiado que señala en la pantalla dónde tocar.'),
      h(
        'ol',
        {},
        GUIDES.map((g) => h('li', {}, g)),
      ),
    ),
    h(
      'section',
      { class: 'panel stack' },
      h('h2', {}, 'Menú y encabezado'),
      h(
        'p',
        {},
        'El menú de la izquierda va por grupos: General, Inventario, Finanzas y, para el administrador, Administración. Al pie del menú están Ayuda y el usuario que entró, con su puesto. Junto a Inventario, un número dice cuántos productos requieren atención.',
      ),
      h(
        'p',
        {},
        'En pantallas anchas, el botón de la izquierda del encabezado contrae el menú para dejar solo los íconos, y al tocarlo otra vez lo expande. En el celular y la tableta, el menú se abre con el botón Menú.',
      ),
      h(
        'p',
        {},
        'Arriba a la derecha están la campana, que lleva a Inventario y muestra un punto rojo si algún producto requiere atención, Ayuda, Modo oscuro y Nueva venta, que abre la pantalla de venta desde cualquier lado.',
      ),
      h('p', { class: 'capture-mark' }, '[Captura pendiente: menú por grupos y encabezado con la campana y Nueva venta]'),
    ),
    h('section', { class: 'panel stack' }, h('h2', {}, 'Atajos de teclado de la venta'), shortcutList({ class: 'shortcuts' })),
    h(
      'section',
      { class: 'panel stack' },
      h('h2', {}, 'Avisos'),
      h(
        'p',
        {},
        'Los avisos de la app salen abajo a la izquierda. Los que confirman una acción se cierran solos; los de error se quedan hasta tocar Cerrar.',
      ),
    ),
    h(
      'section',
      { class: 'panel stack' },
      h('h2', {}, 'Modo oscuro'),
      h(
        'p',
        {},
        'El botón Modo oscuro, arriba a la derecha, pone la pantalla en colores oscuros, y al tocarlo otra vez vuelve a los claros. La computadora recuerda la elección, igual que el menú contraído. Sin elección, la app usa los colores del sistema. En el celular, Ayuda, Modo oscuro y Nueva venta se ven solo con su ícono.',
      ),
      h(
        'p',
        {},
        'En este boceto, visto dentro de la sección Diseños de la web temporal, el modo oscuro y el menú contraído duran hasta recargar la página.',
      ),
    ),
  );
}
