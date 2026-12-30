import { test } from 'node:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { normalizeText } from '../../src/renderer/js/shared/text.js';
import { pageRefs, searchHelp } from '../../src/renderer/js/shared/help-search.js';
import { HELP_GUIDES, HELP_PAGES, helpPage, isGuide } from '../../src/renderer/js/help/pages.js';
import { MANUAL_IMAGE_DIR, manualImageFile, manualImageSrc } from '../../src/renderer/js/help/images.js';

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
    [
      'Hacer una venta',
      'Registrar una devolución',
      'Vender a crédito',
      'Recibir un abono',
      'Cerrar la caja',
      'Registrar mercadería',
      'Hacer un ajuste de inventario',
    ],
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
    ['guia-hacer-una-venta', 'guia-recibir-un-abono'],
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

test('los clientes con crédito tienen sus páginas y sus dos guías', () => {
  for (const key of ['clientes-con-credito', 'vender-a-credito', 'recibir-un-abono']) assert.ok(helpPage(key)?.steps.length, key);
  assert.ok(helpPage('atajos-de-teclado').steps.join(' ').includes('Alt+4'));
  assert.deepEqual(
    searchHelp(HELP_GUIDES, 'límite').map((g) => g.key),
    ['guia-vender-a-credito'],
  );
  assert.equal(
    helpPage('guia-recibir-un-abono').screens.some((s) => s.key === 'recibir-un-abono'),
    true,
  );
});

test('"Ver la página ..." se vuelve un enlace, y cada una de esas páginas existe', () => {
  assert.deepEqual(pageRefs('Marcar Vender a crédito. Ver la página Vender a crédito. Sigue.', HELP_PAGES), [
    { text: 'Marcar Vender a crédito. Ver la página ' },
    { key: 'vender-a-credito', title: 'Vender a crédito' },
    { text: '.' },
    { text: ' Sigue.' },
  ]);
  assert.deepEqual(pageRefs('Ver la página Que no existe.', HELP_PAGES), [{ text: 'Ver la página Que no existe.' }]);
  assert.deepEqual(pageRefs('Sin enlaces.', HELP_PAGES), [{ text: 'Sin enlaces.' }]);
  for (const page of [...HELP_PAGES, ...HELP_GUIDES]) {
    for (const step of [...page.steps, ...page.fields, ...page.messages]) {
      for (const match of step.matchAll(/Ver la página ([^.]+)\./g)) {
        assert.ok(
          HELP_PAGES.some((p) => p.title === match[1]),
          `${page.key}: ${match[1]}`,
        );
      }
    }
  }
});

test('la caja tiene sus páginas, con mensajes, y la guía del cierre', () => {
  for (const key of ['caja', 'abrir-caja', 'salidas-para-gastos', 'cerrar-caja', 'reabrir-un-cierre']) {
    assert.ok(helpPage(key)?.messages.length, key);
  }
  assert.deepEqual(
    helpPage('guia-cerrar-la-caja').screens.map((s) => s.key),
    ['caja', 'salidas-para-gastos', 'cerrar-caja', 'reabrir-un-cierre'],
  );
  assert.deepEqual(
    searchHelp(HELP_GUIDES, 'contar efectivo').map((g) => g.key),
    ['guia-cerrar-la-caja'],
  );
  assert.doesNotMatch(helpPage('inicio').purpose, /próxima versión/);
});

// Fase 14: cada página tiene su captura dentro de la app y ninguna quedó con la marca de captura pendiente.
const RENDERER = fileURLToPath(new URL('../../src/renderer/', import.meta.url));
const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
  );

test('no queda ninguna marca [Captura pendiente en la app', () => {
  const marked = filesUnder(RENDERER)
    .filter((file) => /\.(js|html|css)$/.test(file))
    .filter((file) => readFileSync(file, 'utf8').includes('[Captura pendiente'));
  assert.deepEqual(marked, []);
});

test('cada página y guía tiene su captura PNG, y no sobra ninguna', () => {
  const pages = [...HELP_PAGES, ...HELP_GUIDES];
  const dir = path.join(RENDERER, MANUAL_IMAGE_DIR);
  for (const page of pages) {
    const file = path.join(RENDERER, manualImageSrc(page.key));
    assert.ok(existsSync(file), `falta la captura de ${page.key}`);
    // Firma de un PNG: el archivo es una imagen y no quedó vacío.
    assert.deepEqual([...readFileSync(file).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], page.key);
  }
  assert.deepEqual(readdirSync(dir).sort(), pages.map((p) => manualImageFile(p.key)).sort());
});

test('el script de capturas tiene una escena por cada página y guía', async () => {
  const { SCENES } = await import('../../herramientas/manual/escenas.js');
  assert.deepEqual(SCENES.map((s) => s.key).sort(), [...HELP_PAGES, ...HELP_GUIDES].map((p) => p.key).sort());
});
