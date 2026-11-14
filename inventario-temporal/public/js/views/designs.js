import { ApiError, api, notifySessionExpired } from '../api.js';
import { append, clear, h } from '../ui/dom.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { designScale } from '../shared/design-scale.js';
import { pageHead } from './common.js';

// Diseños propuestos para la app final, para que el administrador los compare con el cliente. Cada uno es el mismo
// boceto (mismas pantallas y datos de ejemplo) con otros colores, letras y marco; se ve dentro de la página.
export const designUrl = (id) => `/api/designs/${encodeURIComponent(id)}`;

// Al cambiar de pestaña la pantalla se vuelve a dibujar: el foco vuelve a la pestaña elegida.
let focusCurrentTab = false;

// El marco no deja leer su respuesta: se comprueba antes con fetch, para mostrar un error con qué hacer en vez de un
// marco en blanco. Solo se leen los encabezados; el cuerpo lo descarga el marco.
async function checkDesign(id) {
  let response;
  try {
    response = await fetch(designUrl(id), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  } catch {
    throw new ApiError('Sin conexión con el servidor.', { offline: true });
  }
  if (response.ok) {
    await response.body?.cancel();
    return;
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) notifySessionExpired();
  throw new ApiError(data?.error ?? 'No se pudo cargar el diseño. Volver a intentar en un momento.', { status: response.status });
}

// Con espacio suficiente el boceto se ve a ancho de escritorio, achicado para que quepa, y así se compara el menú de
// escritorio; si no alcanza, se ve con su diseño de tableta o celular.
function fitToStage(stage) {
  const styles = getComputedStyle(stage);
  const scale = designScale({
    stageWidth: stage.clientWidth,
    desktopWidth: parseFloat(styles.getPropertyValue('--design-frame-desktop-width')),
    minScale: parseFloat(styles.getPropertyValue('--design-frame-min-scale')),
  });
  stage.classList.toggle('is-scaled', scale < 1);
  stage.style.setProperty('--design-scale', String(scale));
}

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
  const stage = h('div', { class: 'design-stage' }, status, frame);
  const observer = new ResizeObserver(() => {
    if (!stage.isConnected) return observer.disconnect();
    fitToStage(stage);
  });
  observer.observe(stage);
  return h(
    'section',
    { class: 'design-view', 'aria-label': `Diseño ${design.name}` },
    h(
      'div',
      { class: 'design-info' },
      h('p', {}, design.description),
      h('a', { class: 'btn', href: designUrl(design.id), target: '_blank', rel: 'noopener' }, 'Abrir en otra pestaña'),
    ),
    stage,
  );
}

export async function renderDesigns(container, { params }) {
  append(clear(container), [
    pageHead('Diseños', 'Propuestas de diseño para la aplicación final, con las mismas pantallas y datos de ejemplo.'),
    h('div', {}),
  ]);
  const load = async () => {
    const refocus = focusCurrentTab;
    focusCurrentTab = false;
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
    // Una dirección con un diseño que no existe queda como la del diseño que se muestra.
    if (params.tab && params.tab !== current.id) history.replaceState(null, '', `#/disenos/${current.id}`);
    try {
      await checkDesign(current.id);
    } catch (error) {
      container.lastChild.replaceWith(errorState(error, load));
      return;
    }
    const tabs = h(
      'nav',
      { class: 'tabs', 'aria-label': 'Diseños propuestos' },
      designs.map((d) =>
        h(
          'a',
          { href: `#/disenos/${d.id}`, 'aria-current': d.id === current.id ? 'page' : null, onclick: () => (focusCurrentTab = true) },
          d.name,
        ),
      ),
    );
    container.lastChild.replaceWith(h('div', {}, tabs, designView(current)));
    if (refocus) tabs.querySelector('[aria-current="page"]')?.focus();
  };
  await load();
}
