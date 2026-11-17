import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { normalizeText } from '../../src/renderer/js/shared/text.js';
import { searchHelp } from '../../src/renderer/js/shared/help-search.js';
import { HELP_GUIDES, HELP_PAGES, helpPage, isGuide } from '../../src/renderer/js/help/pages.js';

test('compara textos sin mayúsculas ni tildes', () => {
  assert.equal(normalizeText('VACÚNA Ñandú'), 'vacuna nandu');
  assert.equal(normalizeText(null), '');
});

const pages = [
  { key: 'a', title: 'Cerrar caja', purpose: 'Cuadre del día', steps: ['Contar el efectivo'] },
  { key: 'b', title: 'Vender', purpose: 'Cobrar una venta', steps: ['Cerrar la venta'], messages: ['La caja de hoy ya se cerró'] },
];

test('la búsqueda pide todas las palabras, ignora tildes y pone primero las del título', () => {
  assert.deepEqual(
    searchHelp(pages, '').map((p) => p.key),
    ['a', 'b'],
  );
  assert.deepEqual(
    searchHelp(pages, '   ').map((p) => p.key),
    ['a', 'b'],
  );
  assert.deepEqual(
    searchHelp(pages, 'EFECTIVO').map((p) => p.key),
    ['a'],
  );
  assert.deepEqual(
    searchHelp(pages, 'cerró caja').map((p) => p.key),
    ['b'],
  );
  assert.deepEqual(
    searchHelp(pages, 'vender cerrar').map((p) => p.key),
    ['b'],
  );
  assert.deepEqual(
    searchHelp(pages, 'caja').map((p) => p.key),
    ['a', 'b'],
  );
  assert.deepEqual(
    searchHelp([...pages].reverse(), 'cerrar').map((p) => p.key),
    ['a', 'b'],
  );
  assert.deepEqual(searchHelp(pages, 'inventario'), []);
});

test('cada página del manual tiene el formato de docs/08_estructura_manual.md y no menciona lo oculto', () => {
  const keys = new Set();
  for (const page of [...HELP_PAGES, ...HELP_GUIDES]) {
    assert.match(page.key, /^[a-z-]+$/);
    assert.ok(!keys.has(page.key), `clave repetida: ${page.key}`);
    keys.add(page.key);
    assert.ok(page.title && page.purpose && page.capture, page.key);
    assert.ok(Array.isArray(page.steps) && Array.isArray(page.fields) && Array.isArray(page.messages), page.key);
    const text = JSON.stringify(page);
    assert.doesNotMatch(text, /superadmin|super admin|soporte|nube|drive|onedrive|respaldo en línea|sincroniz/i, page.key);
    assert.doesNotMatch(text, /—/, page.key);
    // Textos impersonales, sin tú ni usted (RD-22).
    assert.doesNotMatch(text, /(?<!\p{L})(usted|tú|tu|tus|puedes|debes|haz|toca)(?!\p{L})/iu, page.key);
  }
  // Las teclas de los controles también se encuentran con el buscador.
  assert.deepEqual(
    searchHelp(HELP_PAGES, 'Alt+Flecha calendario').map((p) => p.key),
    ['ayuda'],
  );
  assert.match('Si tú quieres', /(?<!\p{L})(tú)(?!\p{L})/iu);
  assert.equal(helpPage('inicio').title, 'Inicio');
  assert.equal(helpPage('no-existe'), null);
});

test('la Fase 2 tiene sus cuatro páginas de ayuda, con mensajes', () => {
  for (const title of ['Iniciar sesión', 'Usuarios', 'Configuración de la sucursal', 'Auditoría']) {
    const page = HELP_PAGES.find((p) => p.title === title);
    assert.ok(page, title);
    assert.ok(page.messages.length > 0, title);
  }
});

test('cada guía enlaza páginas que existen y la Fase 4 tiene sus páginas y sus dos guías', () => {
  for (const guide of HELP_GUIDES) {
    assert.ok(guide.screens.length > 0 && guide.steps.length > 0, guide.key);
    for (const screen of guide.screens)
      assert.ok(
        HELP_PAGES.some((p) => p.key === screen.key),
        `${guide.key}: ${screen.key}`,
      );
  }
  assert.deepEqual(
    HELP_GUIDES.map((g) => g.title),
    ['Hacer una venta', 'Registrar una devolución', 'Registrar mercadería', 'Hacer un ajuste de inventario'],
  );
  assert.equal(helpPage('guia-ajuste-de-inventario').title, 'Hacer un ajuste de inventario');
  for (const key of ['inventario', 'que-significa-cada-alerta', 'registrar-mercaderia', 'ajustar-inventario', 'historial-de-un-producto']) {
    assert.ok(helpPage(key)?.messages, key);
  }
  assert.deepEqual(
    searchHelp(HELP_GUIDES, 'factura').map((g) => g.key),
    ['guia-registrar-mercaderia'],
  );
  // Los nombres de las pantallas que recorre también se encuentran.
  assert.deepEqual(
    searchHelp(HELP_GUIDES, 'ventana ajustar').map((g) => g.key),
    ['guia-ajuste-de-inventario'],
  );
  assert.equal(isGuide('guia-registrar-mercaderia'), true);
  assert.equal(isGuide('registrar-mercaderia'), false);
});

test('la ayuda que abre F1 desde cada pantalla existe', () => {
  const main = readFileSync(new URL('../../src/renderer/js/main.js', import.meta.url), 'utf8');
  const keys = [...main.matchAll(/help: '([a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(keys.length >= 10);
  for (const key of keys) assert.ok(helpPage(key), key);
});

test('la venta tiene sus páginas, la guía y todos los atajos de la pantalla', async () => {
  const { SALE_SHORTCUTS } = await import('../../src/renderer/js/views/sell.js');
  for (const key of ['vender', 'cobrar-y-pago-mixto', 'descuentos', 'atajos-de-teclado']) assert.ok(helpPage(key)?.steps.length, key);
  const keysPage = helpPage('atajos-de-teclado').steps.join(' ');
  for (const [key] of SALE_SHORTCUTS) assert.ok(keysPage.includes(key), key);
  assert.deepEqual(
    searchHelp(HELP_GUIDES, 'cambio').map((g) => g.key),
    ['guia-hacer-una-venta'],
  );
});

test('las ventas registradas tienen sus páginas y la guía de la devolución', () => {
  for (const key of ['ventas-del-dia', 'anular-una-venta', 'devoluciones']) assert.ok(helpPage(key)?.messages.length, key);
  assert.equal(helpPage('guia-registrar-una-devolucion').screens[1].key, 'devoluciones');
  assert.deepEqual(
    searchHelp(HELP_GUIDES, 'Se devuelve').map((g) => g.key),
    ['guia-registrar-una-devolucion'],
  );
});
