import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchApp, tempDataDir } from './helpers.js';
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

// Fase 13, teclado y contraste, con los criterios de la skill antislop-human: todo se alcanza con Tab, el foco se ve con
// 3:1 contra el fondo, Esc cierra las ventanas, y cada texto tiene 4.5:1 (3:1 si es grande) en los dos temas.
// Se mide en el área de trabajo de una pantalla de 1366x768 al 100 %, la más chica de las dos que pide el plan.
const AREA = { width: 1366, height: 689 };

// Funciones de la ventana: se pasan como texto a evaluate, porque Playwright solo lleva una función por llamada.
const PAGE_HELPERS = String.raw`
  window.__kb = (() => {
    const parse = (c) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const over = (top, base) => ({
      r: top.r * top.a + base.r * (1 - top.a),
      g: top.g * top.a + base.g * (1 - top.a),
      b: top.b * top.a + base.b * (1 - top.a),
      a: 1,
    });
    const lum = ({ r, g, b }) => {
      const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    const ratio = (x, y) => {
      const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
      return (hi + 0.05) / (lo + 0.05);
    };
    const hex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    // Fondos posibles detrás de el: compone los fondos semitransparentes de abajo hacia arriba. Un degradado da un fondo
    // por cada color, para medir contra el peor.
    const backgrounds = (el) => {
      const layers = [];
      for (let a = el; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        const colors = (s.backgroundImage.match(/rgba?\([^)]+\)/g) ?? []).map(parse);
        const color = parse(s.backgroundColor);
        if (colors.length) {
          layers.push({ options: colors.map((c) => (c.a < 1 && color ? over(c, color) : c)) });
          if (colors.every((c) => c.a === 1)) break;
        } else if (color && color.a > 0) {
          layers.push({ options: [color] });
          if (color.a === 1) break;
        }
      }
      let bases = [{ r: 255, g: 255, b: 255, a: 1 }];
      for (const layer of layers.reverse()) bases = layer.options.flatMap((c) => bases.map((base) => (c.a < 1 ? over(c, base) : c)));
      return bases;
    };
    const opacity = (el) => {
      let o = 1;
      for (let a = el; a; a = a.parentElement) o *= Number(getComputedStyle(a).opacity);
      return o;
    };
    const describe = (el) => {
      const label = el.getAttribute('aria-label') || el.textContent.trim().replace(/\s+/g, ' ') || el.getAttribute('placeholder') || '';
      const cls = [...el.classList].filter((c) => !/^(is-|has-)/.test(c)).slice(0, 2).join('.');
      return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + ' "' + label.slice(0, 40) + '"';
    };
    const visible = (el) => {
      if (!el.getClientRects().length) return false;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
      return !el.closest('.visually-hidden, [aria-hidden="true"], [inert]');
    };
    return { parse, over, ratio, hex, backgrounds, opacity, describe, visible };
  })();
`;

// Contraste de cada texto visible de la pantalla (o del modal abierto), como el verificador de la skill: 4.5:1, o 3:1
// para el texto grande (24 px, o 18.66 px en negrita). Los controles desactivados no cuentan (WCAG 1.4.3).
function contrastProblems() {
  const { parse, over, ratio, hex, backgrounds, opacity, describe, visible } = window.__kb;
  const root = document.querySelector('.modal-backdrop .modal') ?? document.body;
  const problems = new Map();
  let checked = 0;
  const check = (el, colorText, pseudo = '') => {
    checked += 1;
    const s = getComputedStyle(el);
    const size = parseFloat(s.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    const fg = parse(colorText);
    if (!fg) return;
    fg.a *= opacity(el);
    for (const bg of backgrounds(el)) {
      const shown = fg.a < 1 ? over(fg, bg) : fg;
      const value = ratio(shown, bg);
      if (value < need) {
        const key = describe(el).replace(/ ".*/, '') + pseudo + ' ' + hex(shown) + ' sobre ' + hex(bg);
        if (!problems.has(key))
          problems.set(key, { element: key, measure: value.toFixed(2) + ':1, pide ' + need + ':1, en ' + describe(el) });
      }
    }
  };
  for (const el of root.querySelectorAll('*')) {
    if (!visible(el) || el.closest(':disabled, [aria-disabled="true"]')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (own) check(el, getComputedStyle(el).color);
    if (el.matches('input, textarea') && el.type !== 'checkbox' && el.type !== 'radio') {
      if (el.value) check(el, getComputedStyle(el).color);
      else if (el.placeholder) check(el, getComputedStyle(el, '::placeholder').color, '::placeholder');
    }
  }
  return { checked, problems: [...problems.values()] };
}

// Prepara el recorrido: marca cada elemento que debería recibir el foco y guarda cómo se ve sin foco.
function markFocusables() {
  const { visible } = window.__kb;
  const root = document.querySelector('.modal-backdrop .modal') ?? document.body;
  const ROVING = '[role="radiogroup"], [role="listbox"], [role="menu"], [role="tablist"], [role="grid"]';
  window.__kbLast = null;
  for (const el of document.querySelectorAll('[data-kb]')) delete el.dataset.kb;
  for (const el of document.querySelectorAll('[data-kb-group]')) delete el.dataset.kbGroup;
  let n = 0;
  const items = [];
  for (const el of root.querySelectorAll(
    'button, a[href], input:not([type="hidden"]), textarea, [role="button"], [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [tabindex]',
  )) {
    if (!visible(el) || el.disabled || el.closest('[inert]')) continue;
    const group = el.tabIndex < 0 ? el.closest(ROVING) : null;
    // Un contenedor con tabindex -1 solo recibe el foco desde el código, como el título al cambiar de pantalla. Un
    // botón, enlace o campo con tabindex -1 fuera de un grupo de flechas sí queda sin teclado.
    if (el.tabIndex < 0 && !group && !el.matches('button, a[href], input, textarea, [role]')) continue;
    el.dataset.kb = String(++n);
    if (group) group.dataset.kbGroup ??= String(n);
    items.push({ id: el.dataset.kb, group: group?.dataset.kbGroup ?? null });
  }
  // Cómo se ven el elemento y sus dos contenedores sin foco, para saber qué cambia al recibirlo.
  window.__kbBefore = new Map();
  for (const el of root.querySelectorAll('[data-kb]')) {
    const chain = [el, el.parentElement, el.parentElement?.parentElement].filter(Boolean);
    window.__kbBefore.set(
      el.dataset.kb,
      chain.map((a) => {
        const s = getComputedStyle(a);
        return { outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1, shadow: s.boxShadow, border: s.borderTopColor };
      }),
    );
  }
  // Lo que responde al clic (muestra la mano) sin poder recibir el foco ni estar dentro de algo que lo recibe.
  const mouseOnly = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.dataset.kb || !visible(el) || getComputedStyle(el).cursor !== 'pointer') continue;
    if (el.closest('[data-kb], label, [data-kb-group]') || el.querySelector('[data-kb]')) continue;
    if (el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer') continue;
    mouseOnly.push(window.__kb.describe(el));
  }
  document.activeElement?.blur();
  return { items, mouseOnly };
}

// Dónde está el foco y si se ve: un contorno, una sombra o un borde que aparece con el foco, con 3:1 contra el fondo.
function focusState() {
  const { parse, ratio, backgrounds, describe, hex } = window.__kb;
  const el = document.activeElement;
  window.__kbPrevious = window.__kbLast;
  if (!el || el === document.body) {
    window.__kbLast = null;
    return { id: null, element: 'nada' };
  }
  const id = el.dataset.kb ?? null;
  const group = el.closest('[data-kb-group]')?.dataset.kbGroup ?? null;
  const before = window.__kbBefore?.get(id) ?? [];
  const chain = [el, el.parentElement, el.parentElement?.parentElement].filter(Boolean);
  let best = 0;
  let seen = 'sin contorno, sombra ni borde nuevo';
  chain.forEach((a, i) => {
    const s = getComputedStyle(a);
    const was = before[i] ?? { outline: false, shadow: 'none', border: '' };
    const marks = [];
    if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1 && (i === 0 || !was.outline)) marks.push(s.outlineColor);
    if (s.boxShadow !== 'none' && s.boxShadow !== was.shadow) marks.push(...(s.boxShadow.match(/rgba?\([^)]+\)/g) ?? []));
    if (i === 0 && s.borderTopColor !== was.border && parseFloat(s.borderTopWidth) >= 2) marks.push(s.borderTopColor);
    // El contorno se dibuja por fuera: se mide contra el fondo del contenedor.
    const behind = backgrounds(a.parentElement ?? a);
    for (const mark of marks.map(parse).filter((c) => c && c.a > 0)) {
      for (const bg of behind) {
        const value = ratio(mark, bg);
        if (value > best || best === 0) {
          best = best === 0 ? value : Math.min(best, value);
          seen = hex(mark) + ' sobre ' + hex(bg) + ' da ' + value.toFixed(2) + ':1';
        }
      }
    }
  });
  // same: para saber si Tab dejó el foco en el mismo elemento, aunque no tenga marca.
  window.__kbLast = el;
  return { id, group, element: describe(el), ratio: best, seen, same: el === window.__kbPrevious, textarea: el.tagName === 'TEXTAREA' };
}

// Recorre la pantalla (o el modal) con Tab y luego unos pasos con Shift+Tab. Devuelve los problemas encontrados.
async function walk(page) {
  const { items, mouseOnly } = await page.evaluate(markFocusables);
  const problems = mouseOnly.map((element) => ({ type: 'solo con el mouse', element, measure: 'responde al clic y no recibe el foco' }));
  const reached = new Set();
  const reachedGroups = new Set();
  const order = [];
  const limit = Math.ceil(items.length * 1.3) + 15;
  for (let i = 0; i < limit; i += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(focusState);
    if (state.id && state.id === order[0] && order.length > 1) break;
    if (state.element !== 'nada') {
      if (state.ratio < 3) problems.push({ type: 'foco que no se ve', element: state.element, measure: state.seen });
      if (state.same && !state.textarea) {
        problems.push({ type: 'trampa de foco', element: state.element, measure: 'Tab deja el foco en el mismo lugar' });
        break;
      }
    }
    if (state.id) {
      reached.add(state.id);
      order.push(state.id);
    }
    if (state.group) reachedGroups.add(state.group);
  }
  const missing = items.filter((item) => !reached.has(item.id) && !(item.group && reachedGroups.has(item.group)));
  for (const item of missing) {
    const element = await page.evaluate((id) => {
      const el = document.querySelector(`[data-kb="${id}"]`);
      return el ? window.__kb.describe(el) : null;
    }, item.id);
    // La pantalla lo quitó mientras se recorría, como un aviso que se va solo.
    if (!element) continue;
    problems.push({ type: 'no se alcanza con Tab', element, measure: `${reached.size} de ${items.length} alcanzados` });
  }
  // Shift+Tab vuelve por el mismo camino.
  if (order.length >= 3) {
    await page.evaluate((id) => document.querySelector(`[data-kb="${id}"]`).focus(), order[2]);
    // Chromium deja recibir el foco a una tabla que se desplaza por dentro: esa parada intermedia se salta.
    let back;
    for (let tries = 0; tries < 3 && !back?.id; tries += 1) {
      await page.keyboard.press('Shift+Tab');
      back = await page.evaluate(focusState);
    }
    if (back.id !== order[1])
      problems.push({ type: 'Shift+Tab no vuelve al anterior', element: back.element, measure: `se esperaba el elemento ${order[1]}` });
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

// El foco tiene que verse en los dos temas: el recorrido se hace en claro y en oscuro.
async function walkBothThemes(page, where, found) {
  for (const theme of ['light', 'dark']) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme);
    for (const p of await walk(page)) found.push({ key: `${where} | ${theme} | ${p.type} | ${p.element}`, measure: p.measure });
  }
}

async function setup(t) {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  await seedLongData(page);
  await switchRole(page, ROLES[0], ROLES[1]);
  await seedUsers(page);
  await switchRole(page, ROLES[1], ROLES[0]);
  await fitWindow(app, page, AREA);
  await page.addInitScript(PAGE_HELPERS);
  await page.evaluate(PAGE_HELPERS);
  t.after(() => app.close());
  return { page, ids: readIds(dataDir) };
}

// Cada pantalla de cada puesto una sola vez: la que ya revisó otro puesto con el mismo contenido no se repite.
function* everyScreen(ids) {
  const done = new Set();
  for (const role of ROLES) {
    for (const screen of screensFor(role.role, ids)) {
      const key = screen.hash;
      if (done.has(key)) continue;
      done.add(key);
      yield { role, screen };
    }
  }
}

test('teclado: cada pantalla y ventana se recorre con Tab, el foco se ve y Esc cierra', { timeout: 290_000 }, async (t) => {
  const { page, ids } = await setup(t);
  const found = [];
  let current = ROLES[0];
  for (const { role, screen } of everyScreen(ids)) {
    if (role !== current) await switchRole(page, current, role);
    current = role;
    await openScreen(page, screen);
    if (screen.hash === '#/vender') await fillSale(page);
    const where = screenLabel(screen, role);
    await walkBothThemes(page, where, found);
    for (const modal of screenModals(screen.hash)) {
      // El botón se enfoca y se activa con Enter, sin el mouse.
      const opener = await modal.button(page);
      if (!opener) continue;
      await opener.focus();
      await page.keyboard.press('Enter');
      const dialog = page.locator('.modal-backdrop .modal');
      await dialog.waitFor({ timeout: 5000 });
      const inside = `${where} ventana ${modal.name}`;
      await walkBothThemes(page, inside, found);
      await page.keyboard.press('Escape');
      const closed = await page
        .locator('.modal-backdrop')
        .waitFor({ state: 'detached', timeout: 2000 })
        .then(() => true)
        .catch(() => false);
      if (!closed) {
        found.push({ key: `${inside} | Esc no cierra la ventana | .modal`, measure: 'la ventana sigue abierta' });
        await modal.close(page);
      } else if (!(await opener.evaluate((el) => el === document.activeElement).catch(() => true))) {
        found.push({ key: `${inside} | el foco no vuelve al botón al cerrar | ${modal.name}`, measure: 'el foco quedó en otro lugar' });
      }
    }
  }
  // Sin hallazgos pendientes: lo que aparezca aquí es una falla nueva de la app.
  assert.deepEqual(
    found.map((f) => `${f.key}: ${f.measure}`),
    [],
  );
});

test('contraste: cada texto de cada pantalla y ventana cumple AA en claro y oscuro', { timeout: 290_000 }, async (t) => {
  const { page, ids } = await setup(t);
  const found = [];
  const popovers = new Set();
  let current = ROLES[0];
  const measure = async (where) => {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme);
      const { checked, problems } = await page.evaluate(contrastProblems);
      assert.ok(checked > 5, `${where}: solo ${checked} textos medidos`);
      for (const p of problems) found.push({ key: `${where} | ${theme} | ${p.element}`, measure: p.measure });
    }
  };
  for (const { role, screen } of everyScreen(ids)) {
    if (role !== current) await switchRole(page, current, role);
    current = role;
    await openScreen(page, screen);
    if (screen.hash === '#/vender') await fillSale(page);
    const where = screenLabel(screen, role);
    await measure(where);
    // Listas y calendarios abiertos: cada clase de control una vez, en la primera pantalla que lo tiene.
    for (const [kind, opener] of [
      ['lista de opciones', page.locator('main button.select-trigger').first()],
      [
        'calendario',
        page
          .locator('main')
          .getByRole('button', { name: /^Abrir calendario/ })
          .first(),
      ],
      ['menú de la persona', page.locator('.menu-trigger').first()],
    ]) {
      if (popovers.has(kind) || !(await opener.count()) || (await opener.isDisabled())) continue;
      popovers.add(kind);
      await opener.focus();
      await page.keyboard.press('Enter');
      await page.locator('[role="listbox"]:visible, [role="menu"]:visible, .datepicker-popup:visible').first().waitFor({ timeout: 2000 });
      await measure(`${where} ${kind} abierto`);
      await page.keyboard.press('Escape');
    }
    for (const modal of screenModals(screen.hash)) {
      if (!(await modal.open(page))) continue;
      await measure(`${where} ventana ${modal.name}`);
      // En las ventanas que crean algo, los avisos de los campos vacíos también se leen.
      if (/^(Nuevo|Registrar salida)/.test(modal.name)) {
        await page.locator('.modal-foot .btn-primary').click();
        await page.locator('.modal .field-error:not(:empty), .modal .form-error:not([hidden])').first().waitFor();
        await measure(`${where} ventana ${modal.name} con avisos`);
      }
      await modal.close(page);
    }
  }
  assert.deepEqual([...popovers].sort(), ['calendario', 'lista de opciones', 'menú de la persona']);
  assert.deepEqual(
    found.map((f) => `${f.key}: ${f.measure}`),
    [],
  );
});
