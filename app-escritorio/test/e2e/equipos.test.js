import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, tempDataDir } from './helpers.js';
import {
  ROLES,
  fillSale,
  fitWindow,
  openScreen,
  pageSize,
  readIds,
  screenLabel,
  screenModals,
  screensFor,
  seedLongData,
  seedUsers,
  switchRole,
} from './recorrido.js';

// Fase 13, equipos: pantallas de 1366x768 y 1920x1080 con la escala de Windows al 100 %, 125 % y 150 %.
// La escala se aplica como en Windows, con --force-device-scale-factor: Chromium dibuja con esa densidad y la pantalla
// tiene menos píxeles CSS. La ventana va maximizada, así que lo que se ve es el área de trabajo: la pantalla dividida por
// la escala, menos la barra de tareas de Windows 11 (48) y la barra de título (31), que son las más altas.
// Windows 10 y 11 reales no se pueden aquí: el CI de Windows corre esta misma prueba.
const SCREENS = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
];
const SCALES = [1, 1.25, 1.5];
const WINDOWS_CHROME = 48 + 31;

const workArea = ({ width, height }, scale) => ({
  width: Math.floor(width / scale),
  height: Math.floor(height / scale) - WINDOWS_CHROME,
});

// Hallazgos pendientes: fallas reales de la app que esta prueba encontró y que se corrigen en su propio PR.
// Cada clave es pantalla | tipo | elemento, con las condiciones (pantalla@escala) en que pasa; la medida del comentario
// es la de la primera condición. Mientras estén aquí la prueba las acepta; al corregirse, la prueba falla hasta que se
// quita la condición, para que la lista no quede vieja.
const KNOWN = new Map();
// Criterio de Moises: a 1366x768 al 100 y 125 % todo cabe; al 150 % una tabla ancha puede desplazarse de lado dentro
// Criterio de equipos (opción recomendada a Moises): a 1366x768 al 150 % una tabla ancha puede desplazarse de lado dentro
// de su panel, hasta 1.5 veces su ancho, si al llevarla al extremo derecho siguen a la vista el encabezado y la primera celda.
const SCROLL_IN_PANEL = new Set(['1366x768@150']);

// Revisa en la ventana que nada se salga ni se encime. Devuelve una lista de { type, element, measure }.
// Con un modal abierto solo se revisa el modal: lo de atrás queda tapado a propósito.
function layoutProblems() {
  const problems = [];
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const modal = document.querySelector('.modal-backdrop .modal');
  const root = modal ?? document.body;
  const px = (n) => `${Math.round(n)}px`;
  const describe = (el) => {
    const label = el.getAttribute('aria-label') || el.textContent.trim().replace(/\s+/g, ' ');
    const cls = [...el.classList].slice(0, 2).join('.');
    // Las fechas cambian cada día: la clave del hallazgo no las lleva.
    const text = label.replace(/\d{4}-\d{2}-\d{2}/g, 'aaaa-mm-dd').slice(0, 40);
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
  };
  const visible = (el) => {
    if (!el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    // El texto con aria-hidden se ve igual, como el nombre de la clínica junto al logo: solo cuenta lo escondido a la vista.
    return !el.closest('.visually-hidden');
  };
  const add = (type, el, measure, extra = {}) => problems.push({ type, element: describe(el), measure, ...extra });
  // Lleva la tabla al extremo derecho: el encabezado y la primera celda de la primera fila tienen que seguir a la vista,
  // encima de las demás celdas y con fondo propio. Más de 1.5 veces el ancho del panel ya no se lee así.
  const panelScrollKeepsFirstColumn = (wrap) => {
    const cells = [wrap.querySelector('thead th'), wrap.querySelector('tbody tr td, tbody tr th')];
    if (cells.includes(null) || wrap.scrollWidth > wrap.clientWidth * 1.5) return false;
    const before = [wrap.scrollLeft, wrap.scrollTop, scrollX, scrollY];
    const ok = cells.every((cell) => {
      cell.scrollIntoView({ block: 'center' });
      wrap.scrollLeft = wrap.scrollWidth;
      const box = wrap.getBoundingClientRect();
      const r = cell.getBoundingClientRect();
      // Una fila alta no entra entera: se mira el medio de la parte que se ve.
      const y = (Math.max(r.top, box.top, 0) + Math.min(r.bottom, box.bottom, innerHeight)) / 2;
      const hit = document.elementFromPoint(r.left + r.width / 2, y);
      const opaque = !/rgba\(.*, 0\)|transparent/.test(getComputedStyle(cell).backgroundColor);
      return wrap.scrollLeft > 0 && r.left >= box.left - 1 && r.right <= box.left + wrap.clientWidth + 1 && cell.contains(hit) && opaque;
    });
    wrap.scrollTo(before[0], before[1]);
    scrollTo(before[2], before[3]);
    return ok;
  };

  // 1. El documento no se desplaza hacia los lados: se informa el elemento que se sale de su contenedor.
  // Con un modal abierto ya se informó con la pantalla de atrás.
  const scroller = document.scrollingElement;
  if (!modal && scroller.scrollWidth > vw + 1) {
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      const parent = el.parentElement.getBoundingClientRect();
      if (r.width && r.right > vw + 1 && parent.right <= vw + 1 && visible(el)) {
        add('desborde horizontal de la ventana', el, `llega a ${px(r.right)} con la ventana de ${px(vw)}`);
      }
    }
  }

  // 2. Contenedores que piden desplazamiento horizontal propio: lo de la derecha no se ve sin mover la barra.
  for (const el of root.querySelectorAll('*')) {
    const s = getComputedStyle(el);
    if (!['auto', 'scroll'].includes(s.overflowX) || el.scrollWidth <= el.clientWidth + 1 || !visible(el)) continue;
    add('contenido que necesita desplazarse hacia los lados', el, `${px(el.scrollWidth)} de contenido en ${px(el.clientWidth)}`, {
      panelScroll: el.matches('.table-wrap') && panelScrollKeepsFirstColumn(el),
    });
  }

  // 3. Texto cortado: un contenedor que esconde lo que sobra, sin los tres puntos puestos a propósito.
  const clipping = (s) => ['hidden', 'clip'].includes(s.overflowX) || ['hidden', 'clip'].includes(s.overflowY);
  for (const el of root.querySelectorAll('*')) {
    const nodes = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (!nodes.length || !visible(el)) continue;
    // Solo el texto propio: el texto para el lector de pantalla va en un hijo escondido y no cuenta.
    const rects = nodes.map((n) => {
      const range = document.createRange();
      range.selectNodeContents(n);
      return range.getBoundingClientRect();
    });
    const text = {
      left: Math.min(...rects.map((r) => r.left)),
      right: Math.max(...rects.map((r) => r.right)),
      top: Math.min(...rects.map((r) => r.top)),
      bottom: Math.max(...rects.map((r) => r.bottom)),
    };
    text.width = text.right - text.left;
    text.height = text.bottom - text.top;
    const s = getComputedStyle(el);
    const ellipsis = s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none';
    // Texto que pasa el borde de su propia caja y se monta sobre lo de al lado.
    const box = el.getBoundingClientRect();
    if (!clipping(s) && (text.right > box.right + 1 || text.left < box.left - 1)) {
      add('texto que se sale de su caja', el, `texto de ${px(text.width)} en una caja de ${px(box.width)}`);
    }
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      const as = getComputedStyle(a);
      // Lo que sobresale arriba o a la izquierda de un área que se desplaza no se alcanza con su barra.
      if (a !== el && [as.overflowX, as.overflowY].some((o) => ['auto', 'scroll'].includes(o))) {
        const r = a.getBoundingClientRect();
        const start = { top: r.top + a.clientTop - a.scrollTop, left: r.left + a.clientLeft - a.scrollLeft };
        if (text.top < start.top - 1 || text.left < start.left - 1) {
          add('texto cortado', el, `texto de ${px(text.width)}x${px(text.height)} que empieza antes del inicio de ${describe(a)}`);
          break;
        }
        continue;
      }
      if (!clipping(as)) continue;
      const r = a.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) break;
      const cutX = text.right > r.right + 1 || text.left < r.left - 1;
      const cutY = text.bottom > r.bottom + 1 || text.top < r.top - 1;
      if ((cutX || cutY) && !(a === el && ellipsis)) {
        add('texto cortado', el, `texto de ${px(text.width)}x${px(text.height)} en ${px(r.width)}x${px(r.height)}`);
      }
      break;
    }
  }

  // 4. Cada botón y campo visible se puede traer a la vista y no queda tapado por otro elemento.
  const INTERACTIVE =
    'button, a[href], input:not([type="hidden"]), textarea, [role="button"], [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [tabindex]:not([tabindex="-1"])';
  // Se guardan también las que están al inicio: traer un control a la vista desplaza su tabla, y la revisión siguiente
  // tiene que verla como la deja la pantalla.
  const scrolls = [...document.querySelectorAll('*')]
    .filter((el) => el.scrollTop || el.scrollLeft || el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
    .map((el) => [el, el.scrollTop, el.scrollLeft]);
  const pageScroll = [scrollX, scrollY];
  // Hasta 8 px fuera se aceptan: un enlace puede agrandar su área con un margen negativo. Un área que se desplaza por
  // dentro y es más alta que la ventana solo tiene que quedar de lado a lado.
  const out = (r) => r.right > vw + 8 || r.left < -8 || (r.height <= vh && (r.bottom > vh + 8 || r.top < -8));
  for (const el of root.querySelectorAll(INTERACTIVE)) {
    // El enlace para saltar al contenido está fuera de la vista a propósito hasta que recibe el foco.
    if (!visible(el) || el.matches('.skip-link')) continue;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    if (out(r)) {
      add(
        'control fuera de la ventana',
        el,
        `queda en ${px(r.left)},${px(r.top)} a ${px(r.right)},${px(r.bottom)} con la ventana de ${px(vw)}x${px(vh)}`,
      );
      continue;
    }
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    // Los avisos breves pasan solos en unos segundos: no cuentan como algo encimado.
    const own =
      !hit ||
      hit.closest('.toast, .modal-toasts') ||
      el.contains(hit) ||
      hit.contains(el) ||
      [...(el.labels ?? [])].some((l) => l.contains(hit));
    if (!own) add('control tapado', el, `en su centro (${px(x)},${px(y)}) está ${describe(hit)}`);
  }
  for (const [el, top, left] of scrolls) el.scrollTo(left, top);
  scrollTo(...pageScroll);

  // 5. El modal cabe en la ventana con su botón principal a la vista, sin desplazar nada.
  if (modal) {
    const r = modal.getBoundingClientRect();
    if (out(r)) {
      add('modal que no cabe', modal, `${px(r.width)}x${px(r.height)} con la ventana de ${px(vw)}x${px(vh)}`);
    }
    const primary = modal.querySelector('.modal-foot .btn-primary, .modal-foot .btn-danger, .modal-foot .btn:last-child');
    const b = primary?.getBoundingClientRect();
    if (b && out(b)) add('botón principal del modal fuera de la vista', primary, `llega a ${px(b.right)},${px(b.bottom)}`);
  }
  // Un mismo hallazgo en cada fila de la tabla se informa una vez.
  const seen = new Set();
  return problems.filter((p) => {
    const key = `${p.type}|${p.element}`;
    return !seen.has(key) && seen.add(key);
  });
}

const ARTIFACTS = process.env.VETCASTRO_CAPTURAS ?? path.join(os.tmpdir(), 'vetcastro-equipos-capturas');

const captured = new Set();

// Una captura por pantalla y condición, solo cuando algo falla.
async function capture(page, name) {
  if (captured.has(name)) return path.join(ARTIFACTS, `${name.replace(/[^a-z0-9]+/gi, '-')}.png`);
  captured.add(name);
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  const file = path.join(ARTIFACTS, `${name.replace(/[^a-z0-9]+/gi, '-')}.png`);
  await page.screenshot({ path: file }).catch(() => {});
  return file;
}

test(
  'equipos: a 1366x768 y 1920x1080, con escala de 100 %, 125 % y 150 %, nada queda cortado ni encimado',
  { timeout: 290_000 },
  async (t) => {
    const dataDir = tempDataDir(t);
    {
      const { app, page } = await launchApp(dataDir, { user: 'cajero' });
      try {
        await seedLongData(page);
        await switchRole(page, ROLES[0], ROLES[1]);
        await seedUsers(page);
      } finally {
        await app.close();
      }
    }
    const ids = readIds(dataDir);
    // Cada pantalla se revisa con el primer puesto que la ve: cajero, administrador y superadmin, en ese orden. El cajero
    // tiene los mismos botones que el administrador en las pantallas que comparten; el superadmin, menos.
    const firstRole = new Map();
    for (const role of ROLES) for (const sc of screensFor(role.role, ids)) if (!firstRole.has(sc.hash)) firstRole.set(sc.hash, role);
    // found: clave → condición → medida.
    const found = new Map();
    const files = new Map();
    // Tablas que se desplazan dentro de su panel según el criterio: van al informe de la prueba.
    const accepted = new Set();
    for (const scale of SCALES) {
      const { app, page } = await launchApp(dataDir, { user: 'cajero', args: [`--force-device-scale-factor=${scale}`] });
      try {
        const record = (key, condition, measure) => {
          if (!found.has(key)) found.set(key, new Map());
          found.get(key).set(condition, measure);
        };
        // La ventana no puede achicarse más que su mínimo: si el mínimo no cabe en el área de trabajo, una parte queda fuera
        // de la pantalla. El mínimo cuenta la barra de título.
        const [minWidth, minHeight] = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
        for (const screenSize of SCREENS) {
          const area = workArea(screenSize, scale);
          if (minWidth > area.width || minHeight > area.height + 31) {
            record(
              'ventana | tamaño mínimo más grande que la pantalla | BrowserWindow',
              `${screenSize.width}x${screenSize.height}@${scale * 100}`,
              `mínimo ${minWidth}x${minHeight}, área de trabajo ${area.width}x${area.height + 31}`,
            );
          }
        }
        let current = ROLES[0];
        for (const role of ROLES) {
          if (role !== current) await switchRole(page, current, role);
          current = role;
          for (const screenSize of SCREENS) {
            const condition = `${screenSize.width}x${screenSize.height}@${scale * 100}`;
            await fitWindow(app, page, workArea(screenSize, scale));
            const check = async (where) => {
              for (const p of await page.evaluate(layoutProblems)) {
                if (p.panelScroll && SCROLL_IN_PANEL.has(condition)) {
                  accepted.add(`${where} ${condition}: ${p.element}, ${p.measure}`);
                  continue;
                }
                const key = `${where} | ${p.type} | ${p.element}`;
                record(key, condition, p.measure);
                if (!KNOWN.get(key)?.includes(condition)) files.set(`${key} ${condition}`, await capture(page, `${where}-${condition}`));
              }
            };
            for (const screen of screensFor(role.role, ids).filter((sc) => firstRole.get(sc.hash) === role)) {
              await openScreen(page, screen);
              if (screen.hash === '#/vender') await fillSale(page);
              const where = screenLabel(screen, role);
              await check(where);
              for (const modal of screenModals(screen.hash)) {
                if (!(await modal.open(page))) continue;
                await check(`${where} ventana ${modal.name}`);
                await modal.close(page);
              }
              // La lista con 50 filas cuenta como la misma pantalla; después vuelve a 25 para la condición siguiente.
              if (screen.list && (await pageSize(page, 50))) {
                await check(where);
                await pageSize(page, 25);
              }
            }
          }
        }
      } finally {
        await app.close();
      }
    }
    for (const line of accepted) t.diagnostic(`tabla que se desplaza en su panel: ${line}`);
    const fixed = [];
    for (const [key, conditions] of KNOWN) {
      for (const condition of conditions) if (!found.get(key)?.has(condition)) fixed.push(`${key} ${condition}`);
    }
    assert.deepEqual(fixed, [], 'hallazgos corregidos: quitarlos de KNOWN');
    const unexpected = [];
    for (const [key, conditions] of found) {
      for (const [condition, measure] of conditions) {
        if (!KNOWN.get(key)?.includes(condition))
          unexpected.push(`${key} ${condition}: ${measure} (captura en ${files.get(`${key} ${condition}`)})`);
      }
    }
    assert.deepEqual(unexpected, []);
  },
);
