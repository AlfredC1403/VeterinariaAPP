import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELP_PAGES } from '../../src/renderer/js/help/pages.js';
import { api, fakeApiResponses, goTo, heading, launchApp, PASSWORDS, readDb, signIn, tempDataDir, waitForScreen } from './helpers.js';
import {
  ROLES,
  fillSale,
  fitWindow,
  openScreen,
  readIds,
  screenLabel,
  screenModals,
  screensFor,
  seedLongData,
  seedUsers,
  switchRole,
} from './recorrido.js';

// Fase 13, teclado y contraste con los criterios de antislop-human, en los dos temas y en el área de trabajo de una
// pantalla de 1366x768 al 100 %, la más chica de las dos que pide el plan.
const AREA = { width: 1366, height: 689 };
const THEMES = ['light', 'dark'];
const FAILED = { ok: false, code: 'unexpected', message: 'No se pudo completar la acción.' };

// Ventanas que un puesto no puede abrir, con el motivo. Cualquier otra que falte es un hallazgo.
const ABSENT_MODALS = new Map([]);

// Funciones de la ventana, cargadas antes que la app para registrar quién escucha clics.
const PAGE_HELPERS = String.raw`
  window.a11y = (() => {
    const CLICK = Symbol.for('a11y-click');
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, ...rest) {
      if (this instanceof Element && ['click', 'mousedown', 'pointerdown', 'mouseup', 'dblclick'].includes(type)) this[CLICK] = true;
      return add.call(this, type, ...rest);
    };
    const TRANSPARENT = { r: 0, g: 0, b: 0, a: 0 };
    const WHITE = { r: 255, g: 255, b: 255, a: 1 };
    const parse = (c) => {
      const m = c?.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const over = (top, base) => {
      const a = top.a + base.a * (1 - top.a);
      if (!a) return TRANSPARENT;
      const mix = (k) => (top[k] * top.a + base[k] * base.a * (1 - top.a)) / a;
      return { r: mix('r'), g: mix('g'), b: mix('b'), a };
    };
    const fade = (c, o) => ({ ...c, a: c.a * o });
    const lum = ({ r, g, b }) => {
      const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    const ratio = (x, y) => {
      const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
      return (hi + 0.05) / (lo + 0.05);
    };
    const hex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    // Un degradado da una capa por cada color, encima del color de fondo, para medir contra el peor.
    const fills = (s) => {
      const color = parse(s.backgroundColor) ?? TRANSPARENT;
      const stops = (s.backgroundImage.match(/rgba?\([^)]+\)/g) ?? []).map(parse);
      return stops.length ? stops.map((c) => over(c, color)) : [color];
    };
    // Pares { fg, bg } de lo que se ve sobre el elemento: top encima de su fondo y de cada contenedor. La opacidad de cada
    // elemento se aplica a todo su grupo, como la dibuja el navegador.
    const paint = (el, top = TRANSPARENT) => {
      let pairs = [{ fg: top, bg: TRANSPARENT }];
      for (let a = el; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        const next = new Map();
        for (const fill of fills(s))
          for (const p of pairs) {
            const q = { fg: fade(over(p.fg, fill), Number(s.opacity)), bg: fade(over(p.bg, fill), Number(s.opacity)) };
            next.set(hex(q.fg) + q.fg.a.toFixed(3) + hex(q.bg) + q.bg.a.toFixed(3), q);
          }
        pairs = [...next.values()];
      }
      return pairs.map((p) => ({ fg: over(p.fg, WHITE), bg: over(p.bg, WHITE) }));
    };
    const opacity = (el) => {
      let o = 1;
      for (let a = el; a; a = a.parentElement) o *= Number(getComputedStyle(a).opacity);
      return o;
    };
    // Lo que se dibuja: con tamaño, sin visibility hidden ni un contenedor con opacidad 0.
    const shown = (el) => {
      if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') return false;
      return opacity(el) > 0 && !el.closest('.visually-hidden');
    };
    // Lo que debería recibir el foco: se ve y no está escondido para el lector de pantalla ni bloqueado.
    const operable = (el) => shown(el) && !el.disabled && !el.closest('[aria-hidden="true"], [inert]');
    const describe = (el) => {
      const label = el.getAttribute('aria-label') || el.textContent.trim().replace(/\s+/g, ' ') || el.getAttribute('placeholder') || '';
      const cls = [...el.classList].filter((c) => !/^(is-|has-)/.test(c)).slice(0, 2).join('.');
      return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + ' "' + label.slice(0, 40) + '"';
    };
    const kind = (el) => describe(el).replace(/ ".*/, '');
    // La ventana abierta, o la página entera.
    const scope = () => document.querySelector('.modal-backdrop .modal') ?? document.body;
    const chain = (el) => [el, el.parentElement, el.parentElement?.parentElement].filter(Boolean);
    const clickable = (el) => Boolean(el[CLICK]);
    // Espera a que el foco quede quieto: algunas pantallas lo mueven en un setTimeout después de la tecla.
    const settle = async () => {
      let last = document.activeElement;
      for (let calm = 0, i = 0; calm < 2 && i < 20; i += 1) {
        await new Promise((r) => setTimeout(r));
        calm = document.activeElement === last ? calm + 1 : 0;
        last = document.activeElement;
      }
    };
    return { parse, over, fade, ratio, hex, paint, opacity, shown, operable, describe, kind, scope, chain, clickable, settle };
  })();
`;

// Contraste de cada texto que se dibuja en la pantalla (o en la ventana abierta): 4.5:1, o 3:1 para el texto grande
// (24 px, o 18.66 px en negrita). Los controles desactivados no cuentan (WCAG 1.4.3). within limita a un elemento.
function textProblems(within) {
  const { parse, ratio, hex, paint, shown, describe, kind, scope } = window.a11y;
  const root = within ? document.querySelector(within) : scope();
  const problems = new Map();
  let checked = 0;
  const check = (el, color, pseudo = '') => {
    checked += 1;
    const s = getComputedStyle(el);
    const size = parseFloat(s.fontSize);
    const need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    const fg = parse(color);
    if (!fg) return;
    for (const pair of paint(el, fg)) {
      const value = ratio(pair.fg, pair.bg);
      const key = kind(el) + pseudo + ' ' + hex(pair.fg) + ' sobre ' + hex(pair.bg);
      if (value < need && !problems.has(key))
        problems.set(key, { element: key, measure: value.toFixed(2) + ':1, pide ' + need + ':1, en ' + describe(el) });
    }
  };
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (!shown(el) || el.closest(':disabled, [aria-disabled="true"]')) continue;
    if ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) check(el, getComputedStyle(el).color);
    if (el.matches('input, textarea')) {
      if (el.value) check(el, getComputedStyle(el).color);
      else if (el.placeholder) check(el, getComputedStyle(el, '::placeholder').color, '::placeholder');
    }
  }
  return { checked, problems: [...problems.values()] };
}

// Contraste 3:1 de lo que no es texto (WCAG 1.4.11): el borde o el fondo de cada campo y casilla contra lo que lo rodea,
// cada ícono, y la marca de lo elegido, la pantalla actual o la opción activa.
function nonTextProblems(within) {
  const { parse, over, fade, ratio, hex, paint, opacity, shown, describe, kind, scope } = window.a11y;
  const root = within ? document.querySelector(within) : scope();
  const problems = new Map();
  let checked = 0;
  // La mejor marca contra el peor fondo de alrededor.
  const measure = (el, what, marks, around) => {
    checked += 1;
    let best = { value: 0, seen: 'sin borde, fondo ni marca' };
    for (const mark of marks.filter((c) => c && c.a > 0)) {
      let worst = null;
      for (const { bg } of paint(around)) {
        const value = ratio(over(fade(mark, opacity(el)), bg), bg);
        if (!worst || value < worst.value) worst = { value, seen: hex(over(mark, bg)) + ' sobre ' + hex(bg) };
      }
      if (worst && worst.value > best.value) best = worst;
    }
    const key = kind(el) + ' ' + what;
    if (best.value < 3 && !problems.has(key))
      problems.set(key, { element: key, measure: best.seen + ' da ' + best.value.toFixed(2) + ':1, pide 3:1, en ' + describe(el) });
  };
  const own = (el) => {
    const s = getComputedStyle(el);
    const border = parseFloat(s.borderTopWidth) >= 1 ? parse(s.borderTopColor) : null;
    const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1 ? parse(s.outlineColor) : null;
    const before = getComputedStyle(el, '::before');
    // Un borde dibujado como sombra inset sin desenfoque cuenta igual que un borde.
    const rings = [...s.boxShadow.matchAll(/(rgba?\([^)]+\)) 0px 0px 0px [\d.]+px inset/g)].map((m) => parse(m[1]));
    return [border, outline, ...rings, parse(s.backgroundColor), before.content !== 'none' ? parse(before.backgroundColor) : null];
  };
  const usable = (el) => shown(el) && !el.closest(':disabled, [aria-disabled="true"]');
  const FIELDS = 'input:not([type="hidden"]), textarea, .select-trigger, .datepicker-control, .checkbox-box, .radio-mark, .switch-track';
  for (const el of root.querySelectorAll(FIELDS)) {
    // El campo de fecha no tiene borde propio: lo lleva el control que lo rodea.
    if (!usable(el) || el.matches('.datepicker-input')) continue;
    measure(el, 'borde', own(el), el.parentElement);
  }
  for (const el of root.querySelectorAll('svg.icon, .select-caret')) {
    if (!usable(el)) continue;
    const s = getComputedStyle(el);
    const color = el.matches('svg') ? s.color : s.borderTopColor;
    measure(el, 'ícono', [parse(color)], el.parentElement);
  }
  // Una marca que no es de color, como la negrita o el subrayado, también distingue el estado.
  const STATES = '[aria-current], [aria-pressed="true"], [aria-checked="true"], [aria-selected="true"], .select-option.active';
  for (const el of root.querySelectorAll(STATES)) {
    if (!usable(el) || el.getAttribute('aria-current') === 'false') continue;
    const twin = [...(el.parentElement?.children ?? [])].find((o) => o !== el && o.tagName === el.tagName && !o.matches(STATES));
    if (twin) {
      const [a, b] = [getComputedStyle(el), getComputedStyle(twin)];
      if (a.fontWeight !== b.fontWeight || a.textDecorationLine !== b.textDecorationLine) continue;
    }
    const marks = [...own(el), ...[...el.children].filter((c) => c.getAttribute('aria-hidden') === 'true').flatMap(own)];
    measure(el, 'estado', marks, el.parentElement);
  }
  return { checked, problems: [...problems.values()] };
}

// Prepara el recorrido: numera lo que debería recibir el foco y guarda cómo se ve sin foco.
function markFocusables() {
  const { operable, describe, scope, chain, clickable } = window.a11y;
  const root = scope();
  // El primer Tab sale del principio de la página o de la ventana, no del último elemento que tuvo el foco.
  const start = document.createElement('span');
  start.tabIndex = -1;
  root.prepend(start);
  start.focus();
  start.blur();
  start.remove();
  const ROVING = '[role="radiogroup"], [role="listbox"], [role="menu"], [role="tablist"], [role="grid"]';
  for (const el of document.querySelectorAll('[data-tab-stop]')) delete el.dataset.tabStop;
  for (const el of document.querySelectorAll('[data-tab-group]')) delete el.dataset.tabGroup;
  window.a11y.lastFocused = null;
  let n = 0;
  const items = [];
  for (const el of root.querySelectorAll(
    'button, a[href], input:not([type="hidden"]), textarea, [role="button"], [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [tabindex]',
  )) {
    if (!operable(el)) continue;
    const group = el.closest(ROVING);
    // Un contenedor con tabindex -1 solo recibe el foco desde el código, como el título al cambiar de pantalla.
    if (el.tabIndex < 0 && !group && !el.matches('button, a[href], input, textarea, [role]')) continue;
    el.dataset.tabStop = String(++n);
    if (group) group.dataset.tabGroup ??= String(n);
    items.push({ id: el.dataset.tabStop, group: group?.dataset.tabGroup ?? null });
  }
  const look = (a) => {
    const s = getComputedStyle(a);
    const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1;
    return {
      outline: outline ? `${s.outlineColor} ${s.outlineWidth} ${s.outlineOffset}` : 'none',
      shadow: s.boxShadow,
      border: s.borderTopColor,
    };
  };
  window.a11y.look = look;
  window.a11y.unfocused = new Map([...root.querySelectorAll('[data-tab-stop]')].map((el) => [el.dataset.tabStop, chain(el).map(look)]));
  // Lo que responde al clic, por la mano del cursor o porque escucha el clic, sin poder recibir el foco ni estar dentro de
  // algo que lo recibe. Las opciones de una lista se eligen con las flechas desde su campo.
  const mouseOnly = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.dataset.tabStop || !operable(el) || el.matches('[role="option"], label, form, .modal-backdrop')) continue;
    if (getComputedStyle(el).cursor !== 'pointer' && !clickable(el)) continue;
    if (el.closest('[data-tab-stop], label, [data-tab-group], [role="listbox"]') || el.querySelector('[data-tab-stop]')) continue;
    if (el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer' && !clickable(el)) continue;
    mouseOnly.push(describe(el));
  }
  return { items, mouseOnly };
}

// Dónde quedó el foco y si se ve: un contorno, una sombra o un borde que aparece con el foco, con 3:1 contra el fondo
// sobre el que se dibuja.
async function focusState() {
  const { parse, over, fade, ratio, paint, opacity, describe, chain, settle, look } = window.a11y;
  await settle();
  const el = document.activeElement;
  const previous = window.a11y.lastFocused;
  window.a11y.lastFocused = el;
  if (!el || el === document.body) return { key: null, element: 'nada' };
  if (!el.dataset.tabStop && !el.closest('[data-tab-group]')) el.dataset.tabExtra ??= String(Math.random()).slice(2);
  const group = el.closest('[data-tab-group]')?.dataset.tabGroup;
  const key = group ? 'grupo ' + group : (el.dataset.tabStop ?? 'extra ' + el.dataset.tabExtra);
  const before = window.a11y.unfocused?.get(el.dataset.tabStop) ?? [];
  let best = { value: 0, seen: 'sin contorno, sombra ni borde nuevo' };
  chain(el).forEach((a, i) => {
    const s = getComputedStyle(a);
    const now = look(a);
    const was = before[i] ?? { outline: 'none', shadow: 'none', border: '' };
    // Cada marca con el fondo sobre el que se dibuja: el contorno hacia adentro y la sombra inset, sobre el propio.
    const marks = [];
    const inward = parseFloat(s.outlineOffset) < 0;
    if (now.outline !== 'none' && now.outline !== was.outline) marks.push([s.outlineColor, inward ? a : a.parentElement]);
    if (now.shadow !== 'none' && now.shadow !== was.shadow)
      for (const color of s.boxShadow.match(/rgba?\([^)]+\)/g) ?? [])
        marks.push([color, s.boxShadow.includes('inset') ? a : a.parentElement]);
    if (i === 0 && now.border !== was.border && parseFloat(s.borderTopWidth) >= 2) marks.push([s.borderTopColor, a.parentElement]);
    for (const [color, around] of marks) {
      const mark = parse(color);
      if (!mark || !mark.a) continue;
      let worst = null;
      for (const { bg } of paint(around ?? a)) {
        const value = ratio(over(fade(mark, opacity(a)), bg), bg);
        if (!worst || value < worst.value) worst = { value, seen: window.a11y.hex(over(mark, bg)) + ' sobre ' + window.a11y.hex(bg) };
      }
      if (worst && worst.value > best.value) best = worst;
    }
  });
  const modal = document.querySelector('.modal-backdrop .modal');
  return {
    key,
    element: describe(el),
    ratio: best.value,
    seen: best.seen + ' da ' + best.value.toFixed(2) + ':1',
    same: el === previous,
    textarea: el.tagName === 'TEXTAREA',
    outside: Boolean(modal) && !modal.contains(el),
  };
}

async function focusedState(page) {
  return page.evaluate(focusState);
}

// Recorre la pantalla (o la ventana) con Tab hasta volver al principio y luego todo el camino al revés con Shift+Tab.
async function walk(page) {
  const { items, mouseOnly } = await page.evaluate(markFocusables);
  const inModal = await page.evaluate(() => Boolean(document.querySelector('.modal-backdrop .modal')));
  const problems = mouseOnly.map((element) => ({ type: 'solo con el mouse', element, measure: 'responde al clic y no recibe el foco' }));
  const reached = new Set();
  const stops = [];
  let wrapped = false;
  const limit = Math.ceil(items.length * 1.3) + 15;
  for (let i = 0; i < limit; i += 1) {
    await page.keyboard.press('Tab');
    const state = await focusedState(page);
    if (state.key && state.key === stops[0] && stops.length > 1) {
      wrapped = true;
      break;
    }
    if (!state.key) continue;
    if (state.outside) problems.push({ type: 'el foco sale de la ventana', element: state.element, measure: `después de ${i + 1} Tab` });
    if (state.ratio < 3) problems.push({ type: 'foco que no se ve', element: state.element, measure: state.seen });
    if (state.same && !state.textarea) {
      problems.push({ type: 'trampa de foco', element: state.element, measure: 'Tab deja el foco en el mismo lugar' });
      break;
    }
    reached.add(state.key);
    stops.push(state.key);
  }
  if (inModal && !wrapped)
    problems.push({ type: 'Tab no da la vuelta dentro de la ventana', element: '.modal', measure: `${limit} Tab sin volver al primero` });
  const missing = await page.evaluate(
    ([all, got]) =>
      all
        .filter((item) => !got.includes(item.id) && !(item.group && got.includes('grupo ' + item.group)))
        .map((item) => document.querySelector(`[data-tab-stop="${item.id}"]`))
        // Lo que la pantalla quitó mientras se recorría, como un aviso que se va solo, ya no cuenta.
        .filter(Boolean)
        .map((el) => window.a11y.describe(el)),
    [items, [...reached]],
  );
  for (const element of missing)
    problems.push({ type: 'no se alcanza con Tab', element, measure: `${items.length - missing.length} de ${items.length} alcanzados` });
  if (stops.length >= 2) {
    // Shift+Tab desde el último vuelve por el mismo camino, parada por parada.
    await page.evaluate((key) => {
      const [type, id] = key.split(' ');
      const selector =
        { grupo: `[data-tab-group="${id}"] [tabindex="0"]`, extra: `[data-tab-extra="${id}"]` }[type] ?? `[data-tab-stop="${key}"]`;
      document.querySelector(selector)?.focus();
    }, stops.at(-1));
    await focusedState(page);
    for (let i = stops.length - 2; i >= 0; i -= 1) {
      await page.keyboard.press('Shift+Tab');
      const back = await focusedState(page);
      if (back.key !== stops[i]) {
        problems.push({
          type: 'Shift+Tab no vuelve por el mismo camino',
          element: back.element,
          measure: `parada ${i + 1} de ${stops.length}`,
        });
        break;
      }
    }
  }
  // Mismos problemas en cada fila de una tabla: uno solo por tipo y elemento.
  const seen = new Set();
  return problems
    .map((p) => (['no se alcanza con Tab', 'solo con el mouse'].includes(p.type) ? p : { ...p, element: p.element.replace(/ ".*/, '') }))
    .filter((p) => {
      const key = `${p.type}|${p.element}`;
      return !seen.has(key) && seen.add(key);
    });
}

async function forEachTheme(page, fn) {
  for (const theme of THEMES) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme);
    await fn(theme);
  }
}

// Recorrido con teclado en los dos temas; los hallazgos quedan en found con su lugar.
async function walkBothThemes(page, where, found) {
  await forEachTheme(page, async (theme) => {
    for (const p of await walk(page)) found.push(`${where} | ${theme} | ${p.type} | ${p.element}: ${p.measure}`);
  });
}

// Contraste de textos y de lo que no es texto en los dos temas.
async function measureBothThemes(page, where, found, within) {
  await forEachTheme(page, async (theme) => {
    for (const check of [textProblems, nonTextProblems]) {
      const { checked, problems } = await page.evaluate(check, within);
      if (check === textProblems && checked <= 5) found.push(`${where} | ${theme} | solo ${checked} textos medidos`);
      for (const p of problems) found.push(`${where} | ${theme} | ${p.element}: ${p.measure}`);
    }
  });
}

// Espera hasta timeout a que la condición de la ventana se cumpla; devuelve false en vez de fallar por tiempo.
const until = (page, fn, arg, timeout = 2000) =>
  page
    .waitForFunction(fn, arg, { timeout })
    .then(() => true)
    .catch(() => false);

async function prepare(page) {
  await page.addInitScript(PAGE_HELPERS);
  await page.reload();
  await page.waitForSelector('main h1');
}

async function setup(t) {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: null });
  t.after(() => app.close());
  await prepare(page);
  await signIn(page, 'cajero');
  await seedLongData(page);
  await switchRole(page, ROLES[0], ROLES[1]);
  await seedUsers(page);
  await switchRole(page, ROLES[1], ROLES[0]);
  await fitWindow(app, page, AREA);
  return { app, page, ids: readIds(dataDir) };
}

// Cada pantalla de cada puesto una sola vez: la que ya revisó otro puesto con el mismo contenido no se repite.
function* everyScreen(ids) {
  const done = new Set();
  for (const role of ROLES) {
    for (const screen of screensFor(role.role, ids)) {
      if (done.has(screen.hash)) continue;
      done.add(screen.hash);
      yield { role, screen };
    }
  }
}

// Recorre las pantallas de los tres puestos; visit recibe cada una ya abierta.
async function eachScreen(page, ids, visit) {
  let current = ROLES[0];
  for (const { role, screen } of everyScreen(ids)) {
    if (role !== current) await switchRole(page, current, role);
    current = role;
    await openScreen(page, screen);
    if (screen.hash === '#/vender') await fillSale(page);
    await visit(screen, role, screenLabel(screen, role));
  }
}

// Ventanas de la pantalla con su botón; la que falta sin estar en ABSENT_MODALS queda como hallazgo.
async function modalsOf(page, screen, where, found) {
  const present = [];
  for (const modal of screenModals(screen.hash)) {
    const opener = await modal.button(page);
    if (opener) present.push({ modal, opener });
    else if (!ABSENT_MODALS.has(`${where}|${modal.name}`)) found.push(`${where} | falta el botón de la ventana ${modal.name}`);
  }
  return present;
}

// Las tres clases de desplegable propio, con lo que las abre y dónde queda el foco al cerrarlas con Esc.
const POPUPS = [
  { kind: 'lista de opciones', opener: 'main button.select-trigger', popup: '.select-popup', back: 'opener' },
  { kind: 'calendario', opener: 'main .datepicker-toggle', popup: '.datepicker-popup', back: 'input' },
  { kind: 'menú de la persona', opener: '.menu-trigger', popup: '.menu-popup', back: 'opener' },
];

const popupOpen = (selector) => [...document.querySelectorAll(selector)].some((p) => !p.hidden && p.getClientRects().length);
const popupClosed = (selector) => ![...document.querySelectorAll(selector)].some((p) => !p.hidden && p.getClientRects().length);

// Abre el desplegable con Enter y con Espacio, lo recorre con las flechas y lo cierra con Esc (RD-21).
async function operatePopup(page, popup, where, found) {
  const opener = page.locator(popup.opener).first();
  const issue = (key, text) => found.push(`${where} | ${popup.kind} con ${key === ' ' ? 'Espacio' : key} | ${text}`);
  for (const key of ['Enter', ' ']) {
    await opener.focus();
    await page.keyboard.press(key);
    if (!(await until(page, popupOpen, popup.popup))) {
      issue(key, 'no abre');
      continue;
    }
    const position = () =>
      page.evaluate((sel) => {
        const box = [...document.querySelectorAll(sel)].find((p) => !p.hidden);
        const active = document.activeElement;
        return (active?.getAttribute('aria-activedescendant') ?? '') + '|' + (box?.contains(active) ? active.textContent : '');
      }, popup.popup);
    const start = await position();
    await page.keyboard.press('ArrowDown');
    await page.evaluate(() => window.a11y.settle());
    if ((await position()) === start) issue(key, 'Flecha abajo no cambia la opción marcada');
    await page.keyboard.press('Escape');
    if (!(await until(page, popupClosed, popup.popup))) {
      issue(key, 'Esc no lo cierra');
      await opener.click();
      continue;
    }
    const back = await opener.evaluate(
      (el, to) => document.activeElement === (to === 'input' ? el.closest('.datepicker').querySelector('input') : el),
      popup.back,
    );
    if (!back) issue(key, 'al cerrar, el foco no vuelve al campo');
  }
}

test('teclado: cada pantalla y ventana se recorre con Tab y Shift+Tab, el foco se ve y Esc cierra', { timeout: 600_000 }, async (t) => {
  const { page, ids } = await setup(t);
  const found = [];
  const popups = new Set();
  await eachScreen(page, ids, async (screen, role, where) => {
    await walkBothThemes(page, where, found);
    for (const popup of POPUPS) {
      const opener = page.locator(popup.opener).first();
      if (popups.has(popup.kind) || !(await opener.count()) || (await opener.isDisabled())) continue;
      popups.add(popup.kind);
      await operatePopup(page, popup, where, found);
    }
    for (const { modal, opener } of await modalsOf(page, screen, where, found)) {
      // El botón se enfoca y se activa con Enter, sin el mouse.
      await opener.focus();
      await page.keyboard.press('Enter');
      if (!(await until(page, () => document.querySelector('.modal-backdrop .modal')))) {
        found.push(`${where} | Enter no abre la ventana ${modal.name}`);
        continue;
      }
      const inside = `${where} ventana ${modal.name}`;
      await walkBothThemes(page, inside, found);
      await page.keyboard.press('Escape');
      if (!(await until(page, () => !document.querySelector('.modal-backdrop')))) {
        found.push(`${inside} | Esc no cierra la ventana`);
        await modal.close(page);
        continue;
      }
      // El botón puede haberse vuelto a dibujar al cerrar: se busca de nuevo por su nombre.
      const back = await until(page, () => document.activeElement?.closest('main') && document.activeElement.matches('button, a'));
      const same = back && (await opener.evaluate((el) => el === document.activeElement, null, { timeout: 1000 }).catch(() => false));
      if (!same) found.push(`${inside} | el foco no vuelve al botón que la abrió`);
    }
  });
  assert.deepEqual([...popups].sort(), POPUPS.map((p) => p.kind).sort());
  // Sin hallazgos pendientes: lo que aparezca aquí es una falla nueva de la app.
  assert.deepEqual(found, []);
});

test(
  'contraste: textos, bordes, íconos y estados de cada pantalla y ventana cumplen AA en claro y oscuro',
  { timeout: 600_000 },
  async (t) => {
    const { page, ids } = await setup(t);
    const found = [];
    const popups = new Set();
    const hovered = new Set();
    await eachScreen(page, ids, async (screen, role, where) => {
      await measureBothThemes(page, where, found);
      await hoverEach(page, where, found, hovered);
      for (const popup of POPUPS) {
        const opener = page.locator(popup.opener).first();
        if (popups.has(popup.kind) || !(await opener.count()) || (await opener.isDisabled())) continue;
        popups.add(popup.kind);
        await opener.focus();
        await page.keyboard.press('Enter');
        if (!(await until(page, popupOpen, popup.popup))) {
          found.push(`${where} | ${popup.kind} no abre con Enter`);
          continue;
        }
        await measureBothThemes(page, `${where} ${popup.kind} abierto`, found);
        await page.keyboard.press('Escape');
        if (!(await until(page, popupClosed, popup.popup))) found.push(`${where} | ${popup.kind} no cierra con Esc`);
      }
      for (const { modal } of await modalsOf(page, screen, where, found)) {
        await modal.open(page);
        await measureBothThemes(page, `${where} ventana ${modal.name}`, found);
        if (modal.withErrors) {
          await page.locator('.modal-foot .btn-primary').click();
          const shown = await until(page, () =>
            document.querySelector('.modal .field-error:not(:empty), .modal .form-error:not([hidden])'),
          );
          if (shown) await measureBothThemes(page, `${where} ventana ${modal.name} con avisos`, found);
          else found.push(`${where} ventana ${modal.name} | guardar vacía no muestra avisos`);
        }
        await modal.close(page);
      }
    });
    assert.deepEqual([...popups].sort(), POPUPS.map((p) => p.kind).sort());
    assert.deepEqual(found, []);
  },
);

// Pasa el mouse por un elemento de cada clase de control que aún no se revisó y mide sus textos y bordes con el fondo
// del hover.
async function hoverEach(page, where, found, hovered) {
  const SELECTOR = 'main button, main a[href], .sidebar a[href], .topbar button, main tbody tr, .menu-item';
  for (const theme of THEMES) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme);
    const targets = await page.evaluate(
      ([selector, done]) => {
        const { shown, kind } = window.a11y;
        const out = [];
        for (const el of document.querySelectorAll(selector)) {
          const key = kind(el);
          const box = el.getBoundingClientRect();
          if (done.includes(key) || out.some((o) => o.key === key) || !shown(el) || el.closest(':disabled, [aria-disabled="true"]'))
            continue;
          if (box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth) continue;
          el.dataset.hoverTarget = key;
          out.push({ key, x: box.left + box.width / 2, y: box.top + box.height / 2 });
        }
        return out;
      },
      [SELECTOR, [...hovered].filter((k) => k.startsWith(theme + ' ')).map((k) => k.slice(theme.length + 1))],
    );
    for (const target of targets) {
      hovered.add(`${theme} ${target.key}`);
      await page.mouse.move(target.x, target.y);
      const selector = `[data-hover-target="${target.key}"]`;
      for (const check of [textProblems, nonTextProblems]) {
        const { problems } = await page.evaluate(check, selector);
        for (const p of problems) found.push(`${where} | ${theme} | con el mouse encima | ${p.element}: ${p.measure}`);
      }
    }
    await page.mouse.move(0, AREA.height - 1);
  }
}

// La guía de ayuda lista los atajos de Vender: cada uno se presiona y se comprueba lo que hace.
test('teclado: los atajos de Vender que lista la guía de ayuda hacen lo que dicen', { timeout: 120_000 }, async (t) => {
  const listed = new Set(
    HELP_PAGES.find((p) => p.key === 'atajos-de-teclado')
      .steps.join(' ')
      .match(/\b(F\d+|Ctrl\+Supr|Alt\+\d)\b/g),
  );
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'administrador' });
  t.after(() => app.close());
  const [category, unit] = [
    await api(page, 'categories.create', { name: 'Medicinas' }),
    await api(page, 'units.create', { name: 'pastilla' }),
  ];
  for (const [code, name] of [
    ['MED-001', 'Meloxicam 15 mg'],
    ['MED-002', 'Ivermectina 1 %'],
  ]) {
    const product = await api(page, 'products.create', {
      code,
      name,
      categoryId: category.id,
      unitId: unit.id,
      allowsFraction: false,
      tracksExpiry: false,
      costCents: 150,
      priceCents: 300,
    });
    await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: product.id, quantityMilli: 30000, unitCostCents: 150 });
  }
  await api(page, 'customers.create', {
    name: 'Ana Castro',
    identity: '0801-1990-00001',
    phone: '+504 9999-0000',
    creditLimitCents: 100000,
  });
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  const pressed = new Set();
  const press = async (key) => {
    pressed.add(key.replace('Control+Delete', 'Ctrl+Supr'));
    await page.keyboard.press(key);
    await page.evaluate(() => window.a11y?.settle?.());
  };
  const focused = (name) => page.getByRole('textbox', { name, exact: true }).evaluate((el) => el === document.activeElement);
  const rows = () => page.locator('main tbody tr').count();

  await page.locator('main h1').focus();
  await press('F2');
  assert.equal(
    await page.evaluate(() => document.activeElement === document.querySelector('.search-box input')),
    true,
    'F2 va a la búsqueda',
  );
  for (const code of ['MED-001', 'MED-002']) {
    await page.keyboard.type(code);
    await page.locator('.search-option').first().waitFor();
    await page.keyboard.press('Enter');
  }
  await page.locator('main tbody tr').nth(1).waitFor();

  await press('F4');
  assert.deepEqual(
    await page.evaluate(() => {
      const el = document.activeElement;
      return [el.getAttribute('aria-label'), el.selectionStart, el.selectionEnd === el.value.length];
    }),
    ['Cantidad de Ivermectina 1 %', 0, true],
    'F4 va a la cantidad de la última línea con el número marcado',
  );
  await page.keyboard.type('3');
  await page.locator('.sale-total', { hasText: 'L 12.00' }).waitFor();

  // Con el cursor en la búsqueda, Ctrl+Supr no quita nada; en la cantidad, quita esa línea.
  await press('F2');
  await press('Control+Delete');
  assert.equal(await rows(), 2);
  await press('F4');
  await press('Control+Delete');
  await page.waitForFunction(() => document.querySelectorAll('main tbody tr').length === 1);
  assert.match(await page.locator('main tbody tr').textContent(), /Meloxicam/);

  await press('F6');
  await page.getByRole('dialog', { name: 'Descuento al total' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.modal-backdrop').waitFor({ state: 'detached' });

  await press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  await press('Alt+2');
  assert.equal(await focused('Monto por transferencia (L)'), true, 'Alt+2 va a la transferencia');
  await page.keyboard.type('1');
  await press('Alt+3');
  assert.equal(await focused('Monto con tarjeta (L)'), true, 'Alt+3 va a la tarjeta');
  await page.keyboard.type('1');
  await press('Alt+1');
  assert.equal(await focused('Monto en efectivo (L)'), true, 'Alt+1 va al efectivo');
  const credit = checkout.getByRole('checkbox', { name: 'Vender a crédito' });
  await press('Alt+4');
  assert.equal(await credit.getAttribute('aria-checked'), 'true');
  await press('Alt+4');
  assert.equal(await credit.getAttribute('aria-checked'), 'false');
  // El efectivo toma lo que falta de L 3.00 y Enter confirma el pago mixto.
  await press('Alt+1');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: /^Venta P-\d+ guardada$/ }).waitFor();
  assert.deepEqual(readDb(dataDir, 'SELECT method, amount_cents AS amount FROM sale_payments ORDER BY method'), [
    { method: 'card', amount: 100 },
    { method: 'cash', amount: 100 },
    { method: 'transfer', amount: 100 },
  ]);
  await page.keyboard.press('Escape');
  await page.locator('.modal-backdrop').waitFor({ state: 'detached', timeout: 5000 });

  await press('F1');
  await page.waitForFunction(() => document.querySelector('main h1')?.textContent.startsWith('Ayuda'));
  assert.deepEqual([...pressed].filter((k) => /^(F\d+|Ctrl\+Supr|Alt\+\d)$/.test(k)).sort(), [...listed].sort());
});

// Primer arranque, inicio de sesión, cambio de clave obligatorio, lista vacía, lista con error y avisos, que no salen
// en el recorrido de las pantallas con datos.
test('teclado y contraste: primer arranque, sesión, cambio de clave, estados vacío y error, y avisos', { timeout: 180_000 }, async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { prepare: false });
  t.after(() => app.close());
  await prepare(page);
  await fitWindow(app, page, AREA);
  const found = [];
  const check = async (where) => {
    await walkBothThemes(page, where, found);
    await measureBothThemes(page, where, found);
  };

  await heading(page, 'Preparar esta computadora');
  await check('primer arranque');
  await page.getByRole('button', { name: 'Preparar' }).focus();
  await page.keyboard.press('Enter');
  await page.locator('.field-error:not(:empty)').first().waitFor();
  await measureBothThemes(page, 'primer arranque con avisos', found);
  await page.getByLabel('Nombre de la sucursal').fill('Principal');
  await page.getByLabel('Usuario del superadmin').fill('moises');
  await page.getByLabel('Clave del superadmin', { exact: true }).fill(PASSWORDS.moises);
  await page.getByLabel('Repetir la clave del superadmin').fill(PASSWORDS.moises);
  await page.getByLabel('Clave inicial del administrador').fill(PASSWORDS.administrador);
  await page.getByLabel('Clave inicial del cajero').fill(PASSWORDS.cajero);
  await page.keyboard.press('Enter');
  await heading(page, 'Iniciar sesión');
  await check('inicio de sesión');
  await page.getByLabel('Usuario', { exact: true }).fill('cajero');
  await page.getByLabel('Clave', { exact: true }).fill('otra-clave-1');
  await page.keyboard.press('Enter');
  await until(page, () => document.querySelector('.form-error:not([hidden]):not(:empty), .field-error:not(:empty)'), null, 5000);
  await measureBothThemes(page, 'inicio de sesión con la clave mal', found);

  await page.getByLabel('Clave', { exact: true }).fill(PASSWORDS.cajero);
  await page.keyboard.press('Enter');
  await heading(page, 'Cambiar la clave');
  await check('cambio de clave obligatorio');
  await page.getByLabel('Clave actual').fill(PASSWORDS.cajero);
  await page.getByLabel('Clave nueva', { exact: true }).fill('mi-clave-propia');
  await page.getByLabel('Repetir la clave nueva').fill('mi-clave-propia');
  await page.keyboard.press('Enter');
  await heading(page, 'Inicio');

  // Sin servicios todavía: la lista muestra el estado vacío. Con el pedido fallando, el de error.
  await openScreen(page, { hash: '#/servicios', title: 'Servicios' });
  await page.locator('main .state').first().waitFor();
  await check('#/servicios vacía (cajero)');
  await fakeApiResponses(app, { 'services.list': FAILED });
  await openScreen(page, { hash: '#/inicio', title: 'Inicio' });
  await openScreen(page, { hash: '#/servicios', title: 'Servicios' });
  await page.locator('main .state-error').waitFor();
  await check('#/servicios con error (cajero)');
  await fakeApiResponses(app, {});

  // Un aviso de error se queda hasta cerrarlo: se alcanza con Tab y Cerrar lo quita con Enter.
  await page.evaluate(async () => {
    const { toast } = await import(new URL('js/ui/toast.js', location.href));
    toast('Venta guardada.', { duration: 600_000 });
    toast('No se pudo imprimir el ticket. Revisar la impresora.', { type: 'error' });
  });
  await check('avisos');
  const close = page.locator('.toast-error button');
  await close.focus();
  await page.keyboard.press('Enter');
  if (!(await until(page, () => !document.querySelector('.toast-error')))) found.push('avisos | Enter en Cerrar no quita el aviso');
  assert.deepEqual(found, []);
});
