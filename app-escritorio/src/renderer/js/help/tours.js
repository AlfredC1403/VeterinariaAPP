// Recorridos guiados de las 7 guías de las tareas diarias (plan, Fase 11). Cada paso señala dónde tocar; el recorrido
// no escribe ni guarda nada, solo abre la pantalla de un paso con href.
// target: dónde buscar (menu, main o modal), el selector y, si hace falta, el texto con el que empieza el elemento o su
// parte textOf. screen: expresión de la dirección en la que está lo señalado; away dice cuál es esa pantalla y cómo
// llegar. missing: lo que dice el globo si lo señalado todavía no está en la pantalla del paso.

const nav = (key) => ({ in: 'menu', css: `[data-nav="${key}"]` });
const button = (text, scope = 'main') => ({ in: scope, css: 'button, a.btn', text });
const field = (label, scope = 'main') => ({ in: scope, css: '.field', textOf: '.field-label', text: label });
const panel = (title) => ({ in: 'main', css: 'section, .panel', textOf: ':scope > h2, :scope > div > h2', text: title });
const column = (text) => ({ in: 'main', css: 'th', text });
const submit = { in: 'modal', css: '.modal-foot button[type="submit"]' };
const inModal = (css) => ({ in: 'modal', css });
const listSearch = { in: 'main', css: 'input[aria-label^="Buscar"]' };

// Pantalla de un paso. Con href, el recorrido la abre al llegar al paso; sin href depende de un registro elegido.
const screen = (pattern, place, reach, href) => ({ screen: pattern, ...(href && { href }), away: { place, reach } });

const SELL = screen('^#/vender$', 'la pantalla Vender', 'abrir Vender desde el menú', '#/vender');
const SALES = screen('^#/ventas$', 'la pantalla Ventas registradas', 'abrir Ventas registradas desde el menú', '#/ventas');
const SALE = screen('^#/ventas/[0-9a-f-]{36}$', 'la venta abierta', 'abrir la venta desde Ventas registradas');
const CUSTOMERS = screen('^#/clientes$', 'la pantalla Clientes con crédito', 'abrir Clientes con crédito desde el menú', '#/clientes');
const CUSTOMER = screen('^#/clientes/\\d+$', 'la página del cliente', 'abrir al cliente desde Clientes con crédito');
const CASH = screen('^#/caja$', 'la pantalla Caja', 'abrir Caja desde el menú', '#/caja');
const ENTRY = screen('^#/entrada(/\\d+)?$', 'la pantalla Entrada de mercadería', 'abrir Entrada de mercadería desde el menú', '#/entrada');
const INVENTORY = screen('^#/inventario$', 'la pantalla Inventario', 'abrir Inventario desde el menú', '#/inventario');
const PRODUCT = screen('^#/inventario/\\d+$', 'la página del producto', 'abrir el producto desde Inventario');
const CHECKOUT = 'Esta parte está en la ventana Cobrar, que se abre con F8.';

// permissions: los de todas las acciones que señalan los pasos, también las opcionales como Nuevo cliente.
export const TOURS = {
  'guia-hacer-una-venta': {
    permissions: ['sales.create'],
    steps: [
      { target: nav('vender'), text: 'Abrir Vender, en el grupo General del menú.' },
      {
        ...SELL,
        target: field('Buscar producto o servicio'),
        text: 'Escribir parte del nombre o el código y presionar Enter para agregar el producto. F2 trae el cursor de vuelta aquí.',
      },
      {
        ...SELL,
        target: { in: 'main', css: 'table.sale-lines' },
        text: 'Cada producto queda en una línea. F4 lleva a la cantidad de la última. Si se vende en otra forma, como un saco, elegirla en la unidad.',
        missing: 'Las líneas aparecen al agregar el primer producto.',
      },
      {
        ...SELL,
        target: button(['Descuento al total', 'Cambiar descuento al total']),
        text: 'Si hay descuento, darlo en la línea con Descuento o en el total con F6.',
      },
      { ...SELL, target: button('Cobrar'), text: 'Decir el total al cliente y presionar F8 para cobrar.' },
      {
        ...SELL,
        target: field('Efectivo recibido', 'modal'),
        text: 'Si paga en efectivo, escribir lo que entregó. El cambio aparece debajo.',
        missing: CHECKOUT,
      },
      {
        ...SELL,
        target: button('Agregar otro método', 'modal'),
        text: 'Si paga con varios métodos, Alt+2 o Alt+3 agregan transferencia o tarjeta. El efectivo toma el resto.',
        missing: CHECKOUT,
      },
      {
        ...SELL,
        target: submit,
        text: 'Presionar Enter para confirmar. Si hay impresora, el ticket sale solo.',
        missing: CHECKOUT,
      },
      {
        ...SELL,
        target: { in: 'modal', css: '.checkout-total', text: 'Cambio' },
        text: 'Entregar el cambio que aparece en grande y el ticket. Enter cierra la ventana y la pantalla queda lista para el cliente siguiente.',
        missing: 'El cambio aparece al confirmar el cobro, si se escribió el efectivo recibido.',
      },
    ],
  },
  'guia-registrar-una-devolucion': {
    permissions: ['business.view', 'sales.return', 'sales.void'],
    steps: [
      { target: nav('ventas'), text: 'Abrir Ventas registradas, en el grupo General del menú.' },
      { ...SALES, target: field('Buscar por número'), text: 'Escribir el número de la venta, por ejemplo P-000012.' },
      { ...SALES, target: field('Fecha'), text: 'Si la venta es de otro día, borrar la fecha o elegir ese día.' },
      {
        ...SALES,
        target: { in: 'main', css: 'tbody a[href^="#/ventas/"]' },
        text: 'Hacer clic en el número de la venta para abrirla.',
        missing: 'Aparece cuando alguna venta coincide con la búsqueda.',
      },
      { ...SALE, target: { in: 'main', css: 'table' }, text: 'Revisar que los productos coinciden con lo que trae el cliente.' },
      {
        ...SALE,
        target: button('Registrar devolución'),
        text: 'Hacer clic en Registrar devolución.',
        missing: 'Registrar devolución aparece mientras a la venta le quede algún producto por devolver.',
      },
      {
        ...SALE,
        target: inModal('table'),
        text: 'Escribir la cantidad que devuelve de cada producto.',
        missing: 'Esta parte está en la ventana Devolución, que abre Registrar devolución.',
      },
      {
        ...SALE,
        target: field('Motivo de la devolución', 'modal'),
        text: 'Escribir el motivo.',
        missing: 'Esta parte está en la ventana Devolución, que abre Registrar devolución.',
      },
      {
        ...SALE,
        target: submit,
        text: 'Revisar el monto de Se devuelve y hacer clic en Registrar devolución. Entregar ese monto al cliente.',
        missing: 'Esta parte está en la ventana Devolución, que abre Registrar devolución.',
      },
      {
        ...SALE,
        target: button('Anular venta'),
        text: 'Si la venta entera se registró por error y todavía no tiene devoluciones, anularla en lugar de devolverla.',
        missing: 'Anular venta aparece en una venta sin devoluciones.',
      },
    ],
  },
  'guia-vender-a-credito': {
    permissions: ['business.view', 'sales.create', 'customers.manage'],
    steps: [
      { target: nav('clientes'), text: 'Si el cliente es nuevo, crearlo antes en Clientes con crédito.' },
      {
        ...CUSTOMERS,
        target: button('Nuevo cliente'),
        text: 'Nuevo cliente pide el nombre, la identidad y el límite que autorizó el encargado.',
      },
      { ...SELL, target: field('Buscar producto o servicio'), text: 'En Vender, agregar los productos que se lleva.' },
      { ...SELL, target: button('Cobrar'), text: 'Presionar F8 para cobrar.' },
      {
        ...SELL,
        target: { in: 'modal', css: '[role="checkbox"]', text: 'Vender a crédito' },
        text: 'Presionar Alt+4 para vender a crédito.',
        missing: CHECKOUT,
      },
      {
        ...SELL,
        // Al elegir al cliente, el campo se oculta y en su lugar quedan sus datos, que empiezan con Cliente.
        target: { in: 'modal', css: '.field, dl.facts', textOf: '.field-label, dt', text: 'Cliente' },
        text: 'Escribir el nombre o la identidad del cliente y presionar Enter.',
        missing: 'Este campo aparece al marcar Vender a crédito.',
      },
      {
        ...SELL,
        target: inModal('.pay-row'),
        text: 'Escribir cuánto paga ahora. Si no paga nada, dejar el monto vacío.',
        missing: CHECKOUT,
      },
      {
        ...SELL,
        target: { in: 'modal', css: '[role="checkbox"]', text: 'Vender a crédito aunque pase el límite' },
        text: 'Si aparece el aviso del límite, decidir si se le fía igual. Para seguir, marcar esta casilla; si no, pedir que pague más ahora.',
        missing: 'Esta casilla aparece solo si la venta pasa el límite del cliente.',
      },
      {
        ...SELL,
        target: submit,
        text: 'Presionar Enter para confirmar. La ventana de la venta guardada dice cuánto quedó debiendo.',
        missing: CHECKOUT,
      },
    ],
  },
  'guia-recibir-un-abono': {
    permissions: ['business.view', 'credit.pay'],
    steps: [
      { target: nav('clientes'), text: 'Abrir Clientes con crédito, en el grupo General del menú.' },
      {
        ...CUSTOMERS,
        target: listSearch,
        text: 'Buscar al cliente por su nombre o su identidad.',
      },
      {
        ...CUSTOMERS,
        target: column('Debe'),
        text: 'La columna Debe dice cuánto debe cada cliente.',
        missing: 'Aparece cuando hay clientes.',
      },
      {
        ...CUSTOMERS,
        target: { in: 'main', css: 'tbody a[href^="#/clientes/"]' },
        text: 'Hacer clic en el nombre del cliente para abrir su página.',
        missing: 'Aparece cuando algún cliente coincide con la búsqueda.',
      },
      {
        ...CUSTOMER,
        target: button('Recibir abono'),
        text: 'Hacer clic en Recibir abono.',
        missing: 'Recibir abono aparece cuando el cliente debe algo.',
      },
      {
        ...CUSTOMER,
        target: inModal('.pay-row'),
        text: 'Escribir lo que paga con cada método. Si paga en efectivo, escribir lo que entregó para ver el cambio.',
        missing: 'Esta parte está en la ventana del abono, que abre Recibir abono.',
      },
      {
        ...CUSTOMER,
        target: submit,
        text: 'Hacer clic en Registrar abono y entregar el cambio.',
        missing: 'Esta parte está en la ventana del abono, que abre Recibir abono.',
      },
      {
        ...CUSTOMER,
        target: column('Saldo'),
        text: 'En el historial, la columna Saldo dice cuánto queda debiendo. Un abono mal registrado se anula desde aquí con su motivo.',
      },
    ],
  },
  'guia-cerrar-la-caja': {
    permissions: ['business.view', 'cash.close', 'cash.withdraw', 'cash.reopen'],
    steps: [
      { target: nav('caja'), text: 'Abrir Caja, en el grupo General del menú.' },
      {
        ...CASH,
        target: panel('Salidas para gastos'),
        text: 'Revisar que cada gasto pagado con efectivo de la gaveta está aquí.',
        missing: 'Aparece con la caja del día abierta.',
      },
      {
        ...CASH,
        target: button('Registrar salida'),
        text: 'Si falta un gasto, registrarlo con Registrar salida.',
        missing: 'Aparece con la caja del día abierta.',
      },
      {
        ...CASH,
        target: button('Cerrar la caja del'),
        text: 'Contar todo el efectivo de la gaveta, incluido el fondo, y hacer clic en Cerrar la caja.',
        missing: 'Aparece con la caja del día abierta.',
      },
      {
        ...CASH,
        // El recuadro rodea también la diferencia, que va justo debajo y de la que habla el paso.
        target: { ...field('Efectivo contado', 'modal'), withNext: '.cash-difference' },
        text: 'Escribir lo contado. Debajo aparece si cuadra, si sobra o si falta, y cuánto.',
        missing: 'Esta parte está en la ventana Cerrar la caja.',
      },
      {
        ...CASH,
        target: field('Nota', 'modal'),
        text: 'Si falta o sobra, volver a contar. Si sigue igual, escribir en la nota lo que se sepa.',
        missing: 'Esta parte está en la ventana Cerrar la caja.',
      },
      {
        ...CASH,
        target: submit,
        text: 'Hacer clic en Cerrar caja. El cierre queda guardado y ya no cambia.',
        missing: 'Esta parte está en la ventana Cerrar la caja.',
      },
      {
        ...CASH,
        target: button('Reabrir la caja'),
        text: 'Si después del cierre falta registrar algo, Reabrir la caja pide el motivo. Registrar lo que faltaba y cerrar de nuevo.',
        missing: 'Aparece cuando la caja ya está cerrada.',
      },
    ],
  },
  'guia-registrar-mercaderia': {
    permissions: ['business.view', 'inventory.entry', 'products.manage'],
    steps: [
      {
        target: nav('entrada'),
        text: 'Con la factura del proveedor a mano, abrir Entrada de mercadería, en el grupo Inventario del menú.',
      },
      { ...ENTRY, target: field('Producto'), text: 'Elegir un producto de la factura.' },
      {
        ...ENTRY,
        target: field('Unidad'),
        text: 'Elegir la unidad en la que llegó, por ejemplo el saco o la caja.',
      },
      { ...ENTRY, target: field('Cantidad'), text: 'Escribir la cantidad que llegó.' },
      { ...ENTRY, target: field('Costo por unidad'), text: 'Escribir el costo por esa unidad, como dice la factura.' },
      {
        ...ENTRY,
        target: field('Vencimiento'),
        text: 'Si el producto vence, escribir la fecha del lote que trae el empaque.',
      },
      {
        ...ENTRY,
        target: button('Producto nuevo'),
        text: 'Si el producto no está registrado, crearlo con Producto nuevo. Queda en la primera línea sin producto.',
      },
      { ...ENTRY, target: button('Agregar otro producto'), text: 'Agregar otro producto suma una línea para el siguiente de la factura.' },
      { ...ENTRY, target: { in: 'main', css: '.entry-total' }, text: 'Comparar el costo total de la entrada con el total de la factura.' },
      {
        ...ENTRY,
        target: button('Guardar entrada'),
        text: 'Hacer clic en Guardar entrada. Si un campo muestra un aviso, corregirlo: hasta entonces no se guarda ninguna línea.',
      },
      {
        target: nav('inventario'),
        text: 'Para revisar lo que entró, abrir el producto desde Inventario. Una línea mal registrada se anula desde el historial del producto.',
      },
    ],
  },
  'guia-ajuste-de-inventario': {
    permissions: ['business.view', 'inventory.adjust'],
    steps: [
      { target: nav('inventario'), text: 'Abrir Inventario, en el grupo Inventario del menú.' },
      {
        ...INVENTORY,
        target: listSearch,
        text: 'Buscar el producto por su nombre o su código.',
      },
      {
        ...INVENTORY,
        target: { in: 'main', css: '[aria-label="Alerta"]' },
        text: 'Para revisar lo vencido, elegir Vencidos en Alerta.',
      },
      {
        ...INVENTORY,
        target: { in: 'main', css: 'tbody a[href^="#/inventario/"]' },
        text: 'Hacer clic en el producto para abrirlo.',
        missing: 'Aparece cuando algún producto coincide con la búsqueda.',
      },
      {
        ...PRODUCT,
        target: panel('Existencia'),
        text: 'El panel Existencia dice cuánto hay en cada lote, para comparar con lo que se contó.',
      },
      { ...PRODUCT, target: button('Ajustar inventario'), text: 'Hacer clic en Ajustar inventario.' },
      {
        ...PRODUCT,
        target: inModal('[role="radiogroup"]'),
        text: 'Elegir Restar o Sumar. Lo dañado, perdido o vencido se resta. Al contar, restar con Conteo lo que falta o sumar lo que sobra.',
        missing: 'Esta parte está en la ventana Ajustar inventario.',
      },
      {
        ...PRODUCT,
        target: field('Motivo', 'modal'),
        text: 'Elegir el motivo.',
        missing: 'Esta parte está en la ventana Ajustar inventario.',
      },
      {
        ...PRODUCT,
        target: field('Cantidad', 'modal'),
        text: 'Escribir la cantidad, en la unidad del producto.',
        missing: 'Esta parte está en la ventana Ajustar inventario.',
      },
      {
        ...PRODUCT,
        target: field('Nota', 'modal'),
        text: 'Escribir en la nota lo que pasó, por ejemplo "se mojaron dos sacos".',
        missing: 'Esta parte está en la ventana Ajustar inventario.',
      },
      {
        ...PRODUCT,
        target: submit,
        text: 'Hacer clic en Registrar ajuste.',
        missing: 'Esta parte está en la ventana Ajustar inventario.',
      },
      {
        ...PRODUCT,
        target: panel('Historial'),
        text: 'El ajuste aparece arriba del historial con el saldo nuevo. Si quedó mal, anularlo con su motivo y hacerlo de nuevo.',
      },
    ],
  },
};

export const tourOf = (guideKey) => TOURS[guideKey] ?? null;
