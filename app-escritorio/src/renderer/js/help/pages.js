// Manual de la app (propuesta 2.9), con el formato de docs/08_estructura_manual.md. Cada fase agrega o actualiza las
// páginas de las pantallas que toca, en el mismo PR (RD-11). Las capturas llegan en la Fase 14 (RD-12, RD-13).
export const HELP_PAGES = [
  {
    key: 'ayuda',
    title: 'Cómo abrir la ayuda',
    purpose: 'El manual está dentro de la aplicación y se abre sin internet. Cada pantalla tiene su página.',
    capture: 'Encabezado con el botón Ayuda y la página de ayuda de Inicio abierta',
    steps: [
      'Hacer clic en Ayuda, arriba a la derecha, o presionar F1. Se abre la página de la pantalla en la que se está.',
      'Leer la página. Volver regresa a la pantalla de antes, o al índice si la página se abrió desde ahí.',
      'Para ver todas las páginas, hacer clic en Ayuda en el menú de la izquierda. Ahí está el índice.',
      'En el índice, escribir en Buscar en la ayuda una palabra, por ejemplo "oscuro". La lista deja solo las páginas que la mencionan.',
      'Teclas de los controles, iguales en todas las pantallas. Tab y Shift+Tab pasan al control siguiente o al anterior.',
      'Lista desplegable: Enter, Espacio o Flecha abajo la abren. Las flechas recorren las opciones, escribir filtra la lista, Enter elige y Esc cierra sin cambiar nada.',
      'Menú de acciones: Enter o Flecha abajo lo abren. Las flechas recorren las acciones, Enter ejecuta la elegida y Esc cierra.',
      'Campo de fecha: escribir la fecha como aaaa-mm-dd, o presionar Alt+Flecha abajo para abrir el calendario. Ahí las flechas cambian de día, Re Pág y Av Pág de mes, Shift con Re Pág o Av Pág de año, Enter elige y Esc cierra.',
      'Casilla e interruptor: Espacio marca o desmarca.',
      'Grupo de opciones: las flechas eligen la opción siguiente o la anterior.',
      'Ventana de un formulario: Esc la cierra; si hay datos escritos, antes pregunta si se descartan. Mientras está abierta, Tab no sale de ella.',
      'Las acciones que borran o anulan van en rojo, con un triángulo, y piden confirmación antes de hacerse. Esc quita la confirmación sin hacer nada.',
    ],
    fields: [],
    messages: [
      'Ninguna página menciona esa búsqueda. Probar con otra palabra.',
      'Ninguna opción coincide. Probar con otra palabra: aparece en una lista desplegable cuando nada coincide con lo escrito.',
      'No hay opciones para elegir: la lista desplegable está vacía. Primero hay que registrar lo que va en ella.',
      'No se pudo buscar. Escribir de nuevo para reintentar.',
      'Hay cambios sin guardar: aparece al cerrar una ventana con datos escritos. Seguir editando vuelve al formulario; Descartar cambios lo cierra sin guardar.',
      'Esta acción no se puede deshacer: aparece antes de borrar o anular. Volver deja todo como estaba.',
      'Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.',
      'La fecha 2026-02-30 no existe. Revisar el día y el mes: aparece con una fecha que no está en el calendario.',
      'La fecha tiene que estar entre 1900-01-01 y 2100-12-31.',
    ],
  },
  {
    key: 'inicio',
    title: 'Inicio',
    purpose:
      'Es la primera pantalla al abrir la aplicación. Por ahora solo dice que la base está lista; el resumen del día llega con el inventario.',
    capture: 'Pantalla de Inicio con el menú de la izquierda y el encabezado',
    steps: [
      'Usar el menú de la izquierda para ir a cada sección.',
      'Hacer clic en Modo oscuro, arriba a la derecha, para cambiar a colores oscuros. El botón queda marcado mientras el modo oscuro está activo. Otro clic vuelve a los colores claros. La computadora recuerda la elección al cerrar y volver a abrir.',
      'Hasta que se elige un modo, la aplicación usa el claro o el oscuro según cómo esté Windows.',
    ],
    fields: [],
    messages: [
      '"Algo falló en esta pantalla." Aparece abajo, en cualquier pantalla, cuando algo no salió bien. Lo ya guardado no se pierde: cerrar el aviso y seguir trabajando. Si se repite, avisar al administrador.',
      '"No se pudo abrir esta pantalla." Aparece en lugar de la pantalla. Lo que ya estaba guardado no se perdió. Intentar de nuevo la vuelve a cargar y Volver a Inicio regresa al principio. Si se repite, avisar al administrador.',
      '"No se pudo cargar la información." Aparece en lugar de una lista. Intentar de nuevo la vuelve a pedir. Si se repite, avisar al administrador.',
      '"No se pudo completar la acción." Aparece al guardar o al pedir algo que no se pudo hacer. Lo que ya estaba guardado no se perdió. Intentar de nuevo y, si se repite, avisar al administrador.',
      '"No se pudo abrir la base de datos de la sucursal." Aparece al abrir el programa, que se cierra. Volver a abrirlo; si sigue igual, avisar al administrador.',
      '"La pantalla se cerró varias veces seguidas." Aparece en una ventana y el programa se cierra, sin perder lo guardado. Volver a abrirlo; si sigue igual, avisar al administrador.',
      '"La copia de la base que se hace antes de actualizar salió dañada, así que no se actualizó nada." Aparece al abrir el programa después de instalar una versión nueva, y el programa se cierra. No volver a abrirlo para vender y avisar al administrador, que revisa la base antes de seguir.',
      '"No se pudo guardar la copia de la base que se hace antes de actualizar, así que no se cambió nada." Aparece al abrir el programa después de instalar una versión nueva, y el programa se cierra. Liberar espacio en el disco, por ejemplo vaciando la papelera, y volver a abrir el programa. Si sale el mismo aviso, avisar al administrador.',
    ],
  },
];

export function helpPage(key) {
  return HELP_PAGES.find((page) => page.key === key) ?? null;
}
