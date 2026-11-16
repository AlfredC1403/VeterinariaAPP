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
  {
    key: 'iniciar-sesion',
    title: 'Iniciar sesión',
    purpose:
      'Cada persona entra con su propio usuario y su clave. Lo que se registra queda a nombre de quien inició la sesión. El cajero vende, cobra, registra mercadería y cierra caja; el administrador además maneja los usuarios, la configuración de la sucursal y la auditoría.',
    capture: 'Pantalla de inicio de sesión con los campos Usuario y Clave',
    steps: [
      'Escribir el usuario y la clave, y presionar Enter o hacer clic en Entrar. Las mayúsculas del usuario no importan; las de la clave sí.',
      'La primera vez, o después de que el administrador restablece la clave, la aplicación pide elegir una clave propia: escribir la clave con la que se entró, luego la clave nueva dos veces, y hacer clic en Guardar clave. Al guardarla se pasa a Inicio. En esa pantalla, Ayuda para cambiar la clave abre esta página y Volver regresa a ella.',
      'Para cambiar la clave en otro momento, hacer clic en el nombre de la persona, arriba a la derecha, y elegir Cambiar la clave.',
      'Para salir, hacer clic en el nombre de la persona, arriba a la derecha, y elegir Cerrar sesión. Así nadie más registra nada a su nombre.',
      'Si la aplicación no se usa durante 15 minutos, la sesión se cierra sola. Escribir, hacer clic, mover el mouse o la rueda cuentan como uso. Lo que ya estaba guardado no se pierde; lo escrito en una ventana sin guardar sí se descarta. Si entra de nuevo la misma persona, la aplicación vuelve a la pantalla en la que estaba; si entra otra, abre Inicio.',
      'Después de 5 intentos con la clave equivocada, el usuario queda bloqueado 15 minutos. También cuenta la clave actual mal escrita al cambiar la clave: al llegar a 5 la sesión se cierra. Para entrar antes, pedir al administrador que restablezca la clave.',
    ],
    fields: [
      'Usuario y Clave, para entrar.',
      'Clave actual, Clave nueva y Repetir la clave nueva, para cambiarla. La clave nueva tiene al menos 8 caracteres y es distinta de la actual.',
    ],
    messages: [
      '"Ingresar el usuario." o "Ingresar la clave." Falta escribir uno de los dos.',
      '"Usuario o clave incorrectos." Revisar el usuario y la clave, y que la tecla Bloq Mayús no esté activa. También aparece si el usuario está desactivado: en ese caso, avisar al administrador.',
      '"Usuario bloqueado por varios intentos fallidos." Esperar a la hora que dice el aviso, o pedir al administrador que restablezca la clave.',
      '"La sesión se cerró por falta de uso." La aplicación no se usó durante 15 minutos. Lo guardado no se perdió: entrar de nuevo para seguir.',
      '"Iniciar sesión para seguir." La sesión ya no estaba abierta, por ejemplo porque el administrador desactivó el usuario. Entrar de nuevo; si no se puede, avisar al administrador.',
      '"Cambiar la clave antes de seguir." Hay que elegir una clave propia antes de usar la aplicación.',
      '"Este usuario no tiene permiso para esta acción." El cajero no maneja usuarios, configuración ni auditoría. Si hace falta, avisar al administrador.',
      '"Ingresar la clave actual." o "Ingresar la clave nueva." Falta escribir una de las claves.',
      '"La clave tiene que tener al menos 8 caracteres." Elegir una clave más larga.',
      '"La clave admite hasta 128 caracteres." Elegir una clave más corta.',
      '"La clave tiene que tener letras, números o signos, no solo espacios." Elegir una clave con algo más que espacios.',
      '"La clave nueva tiene que ser distinta de la actual." Elegir otra clave.',
      '"Las dos claves nuevas no coinciden." Escribir la clave nueva igual en los dos campos.',
      '"La clave actual no es correcta." Escribir la clave con la que se entró.',
      '"Clave cambiada." La clave nueva ya quedó guardada. Usarla la próxima vez que se entre.',
    ],
  },
];

export function helpPage(key) {
  return HELP_PAGES.find((page) => page.key === key) ?? null;
}
