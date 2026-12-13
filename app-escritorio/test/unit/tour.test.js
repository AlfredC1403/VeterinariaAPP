import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  awayNote,
  canTakeTour,
  moveStep,
  onScreen,
  placeBubble,
  stepLabel,
  textMatches,
  tourKeyAction,
} from '../../src/renderer/js/shared/tour.js';
import { TOURS, tourOf } from '../../src/renderer/js/help/tours.js';
import { HELP_GUIDES, HELP_PAGES } from '../../src/renderer/js/help/pages.js';
import { PERMISSIONS } from '../../src/renderer/js/shared/permissions.js';

const user = (role) => ({ role, active: true });

test('cada guía de las tareas diarias tiene su recorrido, y cada paso dice qué hacer y dónde', () => {
  assert.deepEqual(Object.keys(TOURS).sort(), HELP_GUIDES.map((g) => g.key).sort());
  assert.equal(tourOf('no-existe'), null);
  for (const [key, tour] of Object.entries(TOURS)) {
    assert.ok(tour.permissions.length > 0, key);
    for (const permission of tour.permissions) assert.ok(PERMISSIONS.includes(permission), `${key}: ${permission}`);
    assert.ok(tour.steps.length >= 2, key);
    // El primer paso señala en el menú la pantalla donde empieza la tarea, así se ve desde la ayuda.
    assert.equal(tour.steps[0].target.in, 'menu', key);
    tour.steps.forEach((step, i) => {
      const where = `${key}, paso ${i + 1}`;
      assert.ok(['menu', 'main', 'modal'].includes(step.target.in), where);
      assert.ok(step.target.css, where);
      assert.match(step.text, /\.$/, where);
      assert.doesNotMatch(step.text + (step.missing ?? ''), /—/, where);
      // Sin tú ni usted (RD-22), y nada de lo que el manual no menciona.
      assert.doesNotMatch(step.text + (step.missing ?? ''), /(?<!\p{L})(usted|tú|tu|tus|puedes|debes|haz|toca)(?!\p{L})/iu, where);
      assert.doesNotMatch(step.text, /superadmin|soporte|nube|drive|respaldo|sincroniz/i, where);
      if (step.screen) new RegExp(step.screen);
      // Todo paso de una pantalla dice cuál es y cómo llegar, por si se está en otra.
      if (step.screen) assert.ok(step.away?.place && step.away?.reach, where);
      // El aviso de missing es de la pantalla del paso: no manda a abrir esa misma pantalla.
      if (step.missing && step.away) assert.doesNotMatch(step.missing, /^Este paso es en/, where);
      // Un paso que abre una pantalla la abre en la dirección que su screen reconoce.
      if (step.href) assert.ok(onScreen(step, step.href), where);
      // Lo que va en una ventana necesita decir cómo abrirla.
      if (step.target.in === 'modal') assert.ok(step.missing, where);
    });
  }
});

test('el manual tiene la página Recorridos guiados y la página de la ayuda la enlaza', () => {
  const page = HELP_PAGES.find((p) => p.key === 'recorridos-guiados');
  assert.ok(page);
  assert.match(page.steps.join(' '), /Alt\+Flecha derecha/);
  assert.match(page.steps.join(' '), /no guarda nada/);
  assert.ok(HELP_PAGES.find((p) => p.key === 'ayuda').steps.some((s) => s.includes('Ver la página Recorridos guiados.')));
});

test('el cajero y el administrador hacen los siete recorridos; el superadmin ninguno', () => {
  for (const tour of Object.values(TOURS)) {
    assert.equal(canTakeTour(user('cajero'), tour), true);
    assert.equal(canTakeTour(user('administrador'), tour), true);
    assert.equal(canTakeTour(user('superadmin'), tour), false);
    assert.equal(canTakeTour({ role: 'cajero', active: false }, tour), false);
    assert.equal(canTakeTour(null, tour), false);
  }
});

test('los atajos van con Alt y no chocan con los de Vender', () => {
  assert.equal(tourKeyAction({ key: 'ArrowRight', altKey: true }), 'next');
  assert.equal(tourKeyAction({ key: 'ArrowLeft', altKey: true }), 'previous');
  assert.equal(tourKeyAction({ key: 's', altKey: true }), 'exit');
  assert.equal(tourKeyAction({ key: 'S', altKey: true }), 'exit');
  assert.equal(tourKeyAction({ key: 'ArrowRight' }), null);
  assert.equal(tourKeyAction({ key: 'ArrowRight', altKey: true, shiftKey: true }), null);
  assert.equal(tourKeyAction({ key: 'ArrowLeft', altKey: true, ctrlKey: true }), null);
  // Alt+Flecha abajo abre el calendario y Alt+1 a Alt+4 eligen el método de pago.
  for (const key of ['ArrowDown', 'ArrowUp', '1', '2', '3', '4', 'Escape', 'Enter', 'F8']) {
    assert.equal(tourKeyAction({ key, altKey: true }), null, key);
  }
});

test('el paso siguiente y el anterior no salen del recorrido; después del último, termina', () => {
  assert.equal(moveStep(0, 3, 'next'), 1);
  assert.equal(moveStep(1, 3, 'next'), 2);
  assert.equal(moveStep(2, 3, 'next'), null);
  assert.equal(moveStep(2, 3, 'previous'), 1);
  assert.equal(moveStep(0, 3, 'previous'), 0);
  assert.equal(moveStep(1, 3, 'otra'), 1);
  assert.equal(stepLabel(0, 9), 'Paso 1 de 9');
  assert.equal(stepLabel(8, 9), 'Paso 9 de 9');
});

test('el texto se compara sin mayúsculas, tildes ni espacios de más, por el comienzo', () => {
  assert.equal(textMatches('  Cobrar (F8) ', 'cobrar'), true);
  assert.equal(textMatches('Registrar devolución', 'REGISTRAR DEVOLUCION'), true);
  assert.equal(textMatches('Efectivo\n  recibido (L)', 'Efectivo recibido'), true);
  assert.equal(textMatches('Vender a crédito aunque pase el límite', 'Vender a crédito'), true);
  assert.equal(textMatches('Cerrar caja', 'Cerrar la caja del'), false);
  assert.equal(textMatches(null, 'algo'), false);
  // Con una lista, basta con que empiece con uno: el botón cambia de nombre cuando ya hay descuento.
  const discount = ['Descuento al total', 'Cambiar descuento al total'];
  assert.equal(textMatches('Cambiar descuento al total (F6)', discount), true);
  assert.equal(textMatches('Descuento al total (F6)', discount), true);
  assert.equal(textMatches('Descuento', discount), false);
});

test('el paso de otra pantalla dice cuál es y cómo llegar; con una ventana abierta, que hay que cerrarla', () => {
  const step = TOURS['guia-hacer-una-venta'].steps[1];
  assert.equal(awayNote(step, false), 'Este paso es en la pantalla Vender. Abrir Vender desde el menú, o pasar al paso siguiente.');
  assert.equal(
    awayNote(step, true),
    'Este paso es en la pantalla Vender. Cerrar la ventana abierta y abrir Vender desde el menú, o pasar al paso siguiente.',
  );
  const sale = TOURS['guia-registrar-una-devolucion'].steps[4];
  assert.equal(
    awayNote(sale, false),
    'Este paso es en la venta abierta. Abrir la venta desde Ventas registradas, o pasar al paso siguiente.',
  );
});

test('la pantalla de un paso sale de su dirección', () => {
  assert.equal(onScreen({}, '#/inicio'), true);
  assert.equal(onScreen({ screen: '^#/vender$' }, '#/vender'), true);
  assert.equal(onScreen({ screen: '^#/vender$' }, '#/ventas'), false);
  assert.equal(onScreen({ screen: '^#/clientes/\\d+$' }, '#/clientes/12'), true);
  assert.equal(onScreen({ screen: '^#/clientes/\\d+$' }, '#/clientes'), false);
  // Entrada de mercadería: con o sin el producto elegido desde su historial, y nada más.
  const entry = TOURS['guia-registrar-mercaderia'].steps[1];
  assert.equal(onScreen(entry, '#/entrada'), true);
  assert.equal(onScreen(entry, '#/entrada/12'), true);
  assert.equal(onScreen(entry, '#/entradas'), false);
  assert.equal(onScreen(entry, '#/entrada/abc'), false);
});

const viewport = { width: 1366, height: 768 };
const bubble = { width: 352, height: 200 };
const gap = 12;

test('el globo va debajo de lo señalado, arriba si no cabe, al costado si tampoco, y nunca sale de la ventana', () => {
  assert.deepEqual(placeBubble({ target: { top: 100, left: 300, width: 200, height: 40 }, bubble, viewport, gap }), {
    side: 'below',
    top: 152,
    left: 300,
  });
  assert.deepEqual(placeBubble({ target: { top: 600, left: 300, width: 200, height: 40 }, bubble, viewport, gap }), {
    side: 'above',
    top: 388,
    left: 300,
  });
  // Pegado al borde derecho: el globo se corre a la izquierda para entrar.
  assert.equal(placeBubble({ target: { top: 100, left: 1300, width: 60, height: 40 }, bubble, viewport, gap }).left, 1366 - 352 - 12);
  // Un panel tan alto como la ventana: va al costado.
  assert.deepEqual(placeBubble({ target: { top: 20, left: 40, width: 500, height: 700 }, bubble, viewport, gap }), {
    side: 'right',
    top: 20,
    left: 552,
  });
  assert.equal(placeBubble({ target: { top: 20, left: 900, width: 400, height: 700 }, bubble, viewport, gap }).side, 'left');
  assert.equal(placeBubble({ target: { top: 10, left: 10, width: 1340, height: 740 }, bubble, viewport, gap }).side, 'corner');
});

test('sin nada señalado, o con lo señalado fuera de la ventana, el globo va abajo a la derecha', () => {
  const corner = { side: 'corner', top: 768 - 200 - 12, left: 1366 - 352 - 12 };
  assert.deepEqual(placeBubble({ target: null, bubble, viewport, gap }), corner);
  assert.deepEqual(placeBubble({ target: { top: 900, left: 300, width: 200, height: 40 }, bubble, viewport, gap }), corner);
  assert.deepEqual(placeBubble({ target: { top: -100, left: 300, width: 200, height: 40 }, bubble, viewport, gap }), corner);
  assert.deepEqual(placeBubble({ target: { top: 100, left: -300, width: 200, height: 40 }, bubble, viewport, gap }), corner);
  // Ventana más chica que el globo: queda pegado arriba a la izquierda, con su margen.
  assert.deepEqual(placeBubble({ target: null, bubble, viewport: { width: 300, height: 150 }, gap }), {
    side: 'corner',
    top: 12,
    left: 12,
  });
});
