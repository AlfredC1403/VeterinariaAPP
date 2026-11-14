import { api } from '../api.js';
import { append, clear, h } from '../ui/dom.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { pageHead } from './common.js';

// Diseños propuestos para la app final, para que el administrador los compare con el cliente. Cada uno es el mismo
// boceto (mismas pantallas y datos de ejemplo) con otros colores, letras y marco; se ve dentro de la página.
export const designUrl = (id) => `/api/designs/${encodeURIComponent(id)}`;

function designView(design) {
  const frame = h('iframe', {
    class: 'design-frame',
    src: designUrl(design.id),
    title: `Boceto del diseño ${design.name}`,
    // Sin allow-same-origin: el boceto no lee la sesión ni lo guardado en este navegador.
    sandbox: 'allow-scripts',
    loading: 'lazy',
  });
  const status = loadingState(`Cargando el diseño ${design.name}...`);
  frame.addEventListener('load', () => status.remove(), { once: true });
  return h(
    'section',
    { class: 'design-view', 'aria-label': `Diseño ${design.name}` },
    h(
      'div',
      { class: 'design-info' },
      h('p', {}, design.description),
      h('a', { class: 'btn', href: designUrl(design.id), target: '_blank', rel: 'noopener' }, 'Abrir en otra pestaña'),
    ),
    h('div', { class: 'design-stage' }, status, frame),
  );
}

export async function renderDesigns(container, { params }) {
  append(clear(container), [
    pageHead('Diseños', 'Propuestas de diseño para la aplicación final, con las mismas pantallas y datos de ejemplo.'),
    h('div', {}),
  ]);
  const load = async () => {
    container.lastChild.replaceWith(loadingState());
    let designs;
    try {
      designs = (await api('/api/designs')).items;
    } catch (error) {
      container.lastChild.replaceWith(errorState(error, load));
      return;
    }
    if (!designs.length) {
      container.lastChild.replaceWith(emptyState('Todavía no hay diseños para mostrar.'));
      return;
    }
    const current = designs.find((d) => d.id === params.tab) ?? designs[0];
    container.lastChild.replaceWith(
      h(
        'div',
        {},
        h(
          'nav',
          { class: 'tabs', 'aria-label': 'Diseños' },
          designs.map((d) => h('a', { href: `#/disenos/${d.id}`, 'aria-current': d.id === current.id ? 'page' : null }, d.name)),
        ),
        designView(current),
      ),
    );
  };
  await load();
}
