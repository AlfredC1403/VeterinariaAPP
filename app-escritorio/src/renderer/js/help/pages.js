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
    ],
    fields: [],
    messages: ['Ninguna página menciona esa búsqueda. Probar con otra palabra.'],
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
    messages: [],
  },
];

export function helpPage(key) {
  return HELP_PAGES.find((page) => page.key === key) ?? null;
}
