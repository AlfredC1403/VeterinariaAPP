import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { contrast, errorLog, launchApp } from './helpers.js';

// Los componentes todavía no tienen pantallas que los usen: cada prueba los monta en la ventana real de la app,
// con su CSS y su política de contenido, importando el módulo desde app://local/.
let app;
let page;
let dataDir;
const pageErrors = [];

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-e2e-'));
  ({ app, page } = await launchApp(dataDir));
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });
});

after(async () => {
  await app?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(async () => {
  // Cada prueba cierra su modal: el módulo recuerda el abierto y no dejaría abrir otro.
  assert.equal(await page.locator('.modal-backdrop').count(), 0);
  await page.evaluate(() => {
    window.__events = [];
    const stage = document.createElement('div');
    stage.id = 'stage';
    document.querySelector('main').replaceChildren(stage);
  });
});

const activeText = () => page.evaluate(() => document.activeElement?.textContent?.trim());
const events = () => page.evaluate(() => window.__events);

async function mountSelect(count = 3, extra = {}) {
  await page.evaluate(
    async ({ count, extra }) => {
      const { createSelect } = await import('app://local/js/ui/select.js');
      const names = ['Efectivo', 'Tarjeta', 'Transferencia', 'Crédito', 'Cheque', 'Depósito', 'Vale', 'Mixto'];
      const select = createSelect({
        ariaLabel: 'Método de pago',
        options: names.slice(0, count).map((label, i) => ({ value: i + 1, label })),
        onChange: (value) => window.__events.push(value),
        ...extra,
      });
      window.__select = select;
      document.getElementById('stage').append(select.el);
    },
    { count, extra },
  );
  return page.getByRole('combobox', { name: 'Método de pago' });
}

test('select: Enter abre, las flechas recorren, Enter elige y el foco vuelve al campo', async () => {
  const trigger = await mountSelect();
  await trigger.focus();
  await page.keyboard.press('Enter');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('.select-option.active').textContent(), 'Efectivo');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  // La última opción es el tope: no da la vuelta.
  assert.equal(await page.locator('.select-option.active').textContent(), 'Transferencia');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await trigger.textContent(), 'Tarjeta');
  assert.deepEqual(await events(), [2]);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('role')), 'combobox');
});

test('select: Espacio abre y elige, Esc cierra sin cambiar y una letra salta a la opción', async () => {
  const trigger = await mountSelect();
  await trigger.focus();
  await page.keyboard.press(' ');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('t');
  assert.equal(await page.locator('.select-option.active').textContent(), 'Tarjeta');
  await page.keyboard.press('t');
  assert.equal(await page.locator('.select-option.active').textContent(), 'Transferencia');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await trigger.textContent(), 'Seleccionar');
  assert.deepEqual(await events(), []);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press(' ');
  assert.equal(await trigger.textContent(), 'Transferencia');
});

test('select con muchas opciones: escribir sobre el campo abre la lista ya filtrada, sin tildes', async () => {
  const trigger = await mountSelect(8);
  await trigger.focus();
  await page.keyboard.type('depo');
  const filter = page.getByRole('combobox', { name: 'Filtrar opciones' });
  assert.equal(await filter.inputValue(), 'depo');
  assert.deepEqual(await page.locator('.select-option').allTextContents(), ['Depósito']);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  assert.equal(await page.locator('.select-option').count(), 8);
  await page.keyboard.type('zzz');
  assert.equal(await page.locator('.select-empty').textContent(), 'Ninguna opción coincide. Probar con otra palabra.');
  await page.keyboard.press('Enter');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await events(), []);
  // Un clic afuera también la cierra.
  await trigger.click();
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  await page.mouse.click(5, 300);
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
});

test('combobox que busca: muestra lo encontrado, avisa si nada coincide y si la búsqueda falla', async () => {
  await page.evaluate(() => {
    window.__search = async (query) => {
      if (query === 'falla') throw new Error('base ocupada');
      const all = [
        { value: 'a', label: 'Vacuna antirrábica', detail: 'VAC-001' },
        { value: 'b', label: 'Collar' },
      ];
      return query ? all.filter((o) => o.label.toLowerCase().includes(query)) : [];
    };
  });
  await page.evaluate(async () => {
    const { createSelect } = await import('app://local/js/ui/select.js');
    const select = createSelect({ ariaLabel: 'Producto', search: window.__search, onChange: (v) => window.__events.push(v) });
    document.getElementById('stage').append(select.el);
  });
  const trigger = page.getByRole('combobox', { name: 'Producto' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.locator('.select-empty', { hasText: 'Escribir para buscar.' }).waitFor();
  await page.keyboard.type('vac');
  await page.locator('.select-option', { hasText: 'Vacuna antirrábica' }).waitFor();
  assert.equal(await page.locator('.option-detail').textContent(), 'VAC-001');
  await page.keyboard.press('Enter');
  assert.deepEqual(await events(), ['a']);
  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('falla');
  await page.locator('.select-empty', { hasText: 'No se pudo buscar. Escribir de nuevo para reintentar.' }).waitFor();
  await page.keyboard.press('Escape');
});

test('menú: Enter abre en la primera acción, las flechas dan la vuelta, Esc cierra y Enter ejecuta', async () => {
  await page.evaluate(async () => {
    const { createMenu } = await import('app://local/js/ui/menu.js');
    const menu = createMenu({
      label: 'Acciones',
      items: [
        { label: 'Ver detalle', onSelect: () => window.__events.push('detalle') },
        { label: 'Reimprimir', onSelect: () => window.__events.push('reimprimir') },
        { label: 'Anular', danger: true, onSelect: () => window.__events.push('anular') },
      ],
    });
    document.getElementById('stage').append(menu.el);
  });
  const trigger = page.getByRole('button', { name: 'Acciones' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(await activeText(), 'Ver detalle');
  await page.keyboard.press('ArrowUp');
  assert.equal(await activeText(), 'Anular');
  assert.match(await page.getByRole('menuitem', { name: 'Anular' }).getAttribute('class'), /menu-item-danger/);
  await page.keyboard.press('ArrowDown');
  assert.equal(await activeText(), 'Ver detalle');
  await page.keyboard.press('r');
  assert.equal(await activeText(), 'Reimprimir');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await activeText(), 'Acciones');
  assert.deepEqual(await events(), []);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.deepEqual(await events(), ['reimprimir']);
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  // Con el mouse también abre y ejecuta.
  await trigger.click();
  await page.getByRole('menuitem', { name: 'Ver detalle' }).click();
  assert.deepEqual(await events(), ['reimprimir', 'detalle']);
});

test('selector de fecha: Alt+Flecha abajo abre el calendario, las flechas mueven y Enter elige', async () => {
  await page.evaluate(async () => {
    const { createDatePicker } = await import('app://local/js/ui/datepicker.js');
    const picker = createDatePicker({ label: 'Desde', ariaLabel: 'Desde', value: '2026-11-10', today: () => '2026-11-15' });
    window.__picker = picker;
    document.getElementById('stage').append(picker.el);
  });
  const input = page.getByRole('textbox', { name: 'Desde' });
  assert.equal(await input.getAttribute('type'), 'text');
  await input.focus();
  await page.keyboard.press('Alt+ArrowDown');
  const dialog = page.getByRole('dialog', { name: 'Elegir fecha' });
  await dialog.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.iso), '2026-11-10');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.iso), '2026-11-18');
  await page.keyboard.press('PageDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.iso), '2026-12-18');
  await page.keyboard.press('Enter');
  assert.equal(await input.inputValue(), '2026-12-18');
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('datepicker-input')), true);
  // Esc cierra sin cambiar la fecha.
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(), '2026-12-18');
  assert.equal(await dialog.isVisible(), false);
  // Una fecha escrita que no existe da el mensaje para corregirla.
  await input.fill('2026-02-30');
  assert.equal(await page.evaluate(() => window.__picker.error()), 'La fecha 2026-02-30 no existe. Revisar el día y el mes.');
  await page.getByRole('button', { name: 'Abrir calendario de Desde' }).click();
  await page.getByRole('button', { name: 'Hoy' }).click();
  assert.equal(await input.inputValue(), '2026-11-15');
});

test('casilla, interruptor y grupo de opciones responden a Espacio y a las flechas', async () => {
  await page.evaluate(async () => {
    const { createCheckbox } = await import('app://local/js/ui/checkbox.js');
    const { createSwitch } = await import('app://local/js/ui/switch.js');
    const { createRadioGroup } = await import('app://local/js/ui/radio.js');
    const stage = document.getElementById('stage');
    stage.append(
      createCheckbox({ label: 'Vende por libra', onChange: (v) => window.__events.push(['casilla', v]) }).el,
      createSwitch({ label: 'Imprimir ticket', onChange: (v) => window.__events.push(['interruptor', v]) }).el,
      createRadioGroup({
        label: 'Tipo de venta',
        options: [
          { value: 'cash', label: 'Contado' },
          { value: 'credit', label: 'Crédito' },
          { value: 'mixed', label: 'Mixto' },
        ],
        onChange: (v) => window.__events.push(['radio', v]),
      }).el,
    );
  });
  const checkbox = page.getByRole('checkbox', { name: 'Vende por libra' });
  await checkbox.focus();
  await page.keyboard.press(' ');
  assert.equal(await checkbox.getAttribute('aria-checked'), 'true');
  await page.keyboard.press('Tab');
  const toggle = page.getByRole('switch', { name: /Imprimir ticket/ });
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('role')), 'switch');
  assert.match(await toggle.textContent(), /No$/);
  await page.keyboard.press(' ');
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  assert.match(await toggle.textContent(), /Sí$/);
  // Sin opción elegida, Tab entra al grupo por la primera; después solo la elegida queda en el orden de Tab.
  await page.keyboard.press('Tab');
  assert.equal(await activeText(), 'Contado');
  await page.keyboard.press('ArrowDown');
  assert.equal(await activeText(), 'Crédito');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await activeText(), 'Mixto');
  assert.equal(await page.getByRole('radio', { name: 'Mixto' }).getAttribute('aria-checked'), 'true');
  assert.equal(await page.getByRole('radio', { name: 'Contado' }).getAttribute('tabindex'), '-1');
  assert.deepEqual(await events(), [
    ['casilla', true],
    ['interruptor', true],
    ['radio', 'credit'],
    ['radio', 'cash'],
    ['radio', 'mixed'],
  ]);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('role')), 'switch');
});

test('tooltip: aparece al llegar con Tab y al pasar el mouse, y Esc lo oculta', async () => {
  // El botón Ayuda del encabezado usa el tooltip propio en lugar del title del navegador.
  const help = page.getByRole('button', { name: 'Ayuda', exact: true });
  assert.equal(await help.getAttribute('title'), null);
  const tip = page.getByRole('tooltip', { name: 'Ayuda de esta pantalla (F1)' });
  assert.equal(await tip.isVisible(), false);
  await help.hover();
  await tip.waitFor();
  await page.mouse.move(400, 500);
  assert.equal(await tip.isVisible(), false);
  await page.evaluate(() => document.querySelector('.skip-link').focus());
  // La cantidad de Tab depende de las entradas del menú que ve el usuario.
  const onHelp = () => help.evaluate((el) => el === document.activeElement);
  for (let i = 0; i < 20 && !(await onHelp()); i += 1) await page.keyboard.press('Tab');
  assert.equal(await onHelp(), true);
  await tip.waitFor();
  const describedBy = await help.getAttribute('aria-describedby');
  assert.equal(describedBy, await tip.getAttribute('id'));
  await page.keyboard.press('Escape');
  assert.equal(await tip.isVisible(), false);
  assert.equal(await onHelp(), true);
  await page.keyboard.press('Tab');
  assert.equal(await tip.isVisible(), false);
});

async function openFormModal(options = {}) {
  await page.evaluate(async (options) => {
    const { openModal } = await import('app://local/js/ui/modal.js');
    const { h } = await import('app://local/js/ui/dom.js');
    const opener = h('button', { type: 'button', class: 'btn', id: 'opener' }, 'Abrir');
    document.getElementById('stage').append(opener);
    opener.focus();
    window.__modal = openModal({
      title: 'Producto nuevo',
      size: 'md',
      body: [
        h('input', { class: 'input', type: 'text', 'aria-label': 'Nombre' }),
        h('input', { class: 'input', type: 'text', 'aria-label': 'Código' }),
      ],
      onSubmit: () => {
        window.__events.push('guardado');
      },
      onClose: () => window.__events.push('cerrado'),
      ...options,
    });
  }, options);
  return page.getByRole('dialog', { name: 'Producto nuevo' });
}

test('modal: el foco queda atrapado, la acción principal va a la derecha y no se abre otro encima', async () => {
  const dialog = await openFormModal();
  assert.match(await dialog.getAttribute('class'), /modal-md/);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Nombre');
  const cancel = await dialog.getByRole('button', { name: 'Cancelar' }).boundingBox();
  const save = await dialog.getByRole('button', { name: 'Guardar' }).boundingBox();
  assert.ok(save.x > cancel.x, 'Guardar a la derecha de Cancelar');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await activeText(), 'Guardar');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Nombre');
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.querySelector('.modal').contains(document.activeElement)));
  }
  const second = await page.evaluate(async () => {
    const { openModal } = await import('app://local/js/ui/modal.js');
    return openModal({ title: 'Otro', size: 'sm', body: [] });
  });
  assert.equal(second, null);
  assert.equal(await page.locator('.modal').count(), 1);
  // Sin datos escritos, Esc cierra y el foco vuelve al botón que lo abrió.
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.modal').count(), 0);
  assert.deepEqual(await events(), ['cerrado']);
  assert.equal(await activeText(), 'Abrir');
});

test('modal sin datos: el segundo clic de un doble clic que cae afuera no lo cierra; un clic suelto afuera sí', async () => {
  const dialog = await openFormModal();
  await page.mouse.move(5, 5);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Nombre');
  await page.mouse.click(5, 5);
  assert.equal(await page.locator('.modal').count(), 0);
  assert.deepEqual(await events(), ['cerrado']);
  assert.equal(await activeText(), 'Abrir');
});

test('modal con datos escritos: clic afuera no cierra y Esc o Cancelar piden confirmar', async () => {
  const dialog = await openFormModal();
  await page.keyboard.type('Collar');
  await page.mouse.click(5, 5);
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.value), 'Collar');
  await page.keyboard.press('Escape');
  const bar = dialog.getByRole('alert').filter({ hasText: 'Hay cambios sin guardar.' });
  await bar.waitFor();
  assert.equal(await activeText(), 'Seguir editando');
  await page.keyboard.press('Enter');
  assert.equal(await bar.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.value), 'Collar');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await bar.waitFor();
  await dialog.getByRole('button', { name: 'Descartar cambios' }).click();
  assert.equal(await page.locator('.modal').count(), 0);
  assert.deepEqual(await events(), ['cerrado']);
});

test('modal: un select abierto adentro se cierra con Esc sin cerrar el modal, y un cambio en él cuenta como dato', async () => {
  await page.evaluate(async () => {
    const { openModal } = await import('app://local/js/ui/modal.js');
    const { createSelect } = await import('app://local/js/ui/select.js');
    const select = createSelect({
      ariaLabel: 'Unidad',
      options: [
        { value: 'lb', label: 'Libra' },
        { value: 'u', label: 'Unidad' },
      ],
    });
    openModal({ title: 'Unidad de venta', size: 'sm', body: select.el, onSubmit: () => {} });
  });
  const dialog = page.getByRole('dialog', { name: 'Unidad de venta' });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), true);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await dialog.getByText('Hay cambios sin guardar.').waitFor();
  await dialog.getByRole('button', { name: 'Descartar cambios' }).click();
});

test('modal que anula: botón rojo que pide confirmar antes de ejecutar, y se desactiva mientras guarda', async () => {
  await page.evaluate(async () => {
    const { openModal } = await import('app://local/js/ui/modal.js');
    const { h } = await import('app://local/js/ui/dom.js');
    let release;
    window.__release = () => release();
    openModal({
      title: 'Anular venta',
      size: 'sm',
      danger: true,
      submitLabel: 'Anular venta',
      busyLabel: 'Anulando...',
      body: h('input', { class: 'input', type: 'text', 'aria-label': 'Motivo' }),
      onSubmit: () =>
        new Promise((resolve) => {
          window.__events.push('anulada');
          release = resolve;
        }),
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Anular venta' });
  const submit = dialog.locator('.modal-foot button[type="submit"]');
  assert.match(await submit.getAttribute('class'), /btn-danger/);
  await page.keyboard.type('Producto equivocado');
  await page.keyboard.press('Enter');
  const confirm = dialog.getByRole('alert').filter({ hasText: 'Esta acción no se puede deshacer.' });
  await confirm.waitFor();
  assert.deepEqual(await events(), []);
  assert.equal(await activeText(), 'Volver');
  await page.keyboard.press('Enter');
  assert.equal(await confirm.isVisible(), false);
  await submit.click();
  await confirm.getByRole('button', { name: 'Anular venta' }).click();
  assert.deepEqual(await events(), ['anulada']);
  // Mientras procesa no responde, pero el foco sigue en el botón y no cae al fondo de la página.
  assert.equal(await confirm.getByRole('button', { name: 'Anulando...' }).getAttribute('aria-disabled'), 'true');
  assert.equal(await dialog.getByRole('button', { name: 'Cancelar' }).getAttribute('aria-disabled'), 'true');
  assert.equal(await activeText(), 'Anulando...');
  await confirm.getByRole('button', { name: 'Anulando...' }).click({ force: true });
  await page.keyboard.press('Escape');
  assert.deepEqual(await events(), ['anulada']);
  assert.equal(await dialog.isVisible(), true);
  await page.evaluate(() => window.__release());
  await page.locator('.modal').waitFor({ state: 'detached' });
});

test('confirmDialog reemplaza a confirm(): da true al aceptar y false al cancelar, con el foco en Cancelar si borra', async () => {
  const run = (danger) =>
    page.evaluate(async (danger) => {
      const { confirmDialog } = await import('app://local/js/ui/modal.js');
      window.__answer = confirmDialog({ title: 'Quitar producto', message: 'Se quita de la venta.', confirmLabel: 'Quitar', danger });
    }, danger);
  await run(true);
  const dialog = page.getByRole('dialog', { name: 'Quitar producto' });
  assert.match(await dialog.getAttribute('class'), /modal-sm/);
  assert.equal(await activeText(), 'Cancelar');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__answer), false);
  await run(true);
  await dialog.getByRole('button', { name: 'Quitar' }).click();
  assert.equal(await page.evaluate(() => window.__answer), true);
  await run(false);
  assert.equal(await activeText(), 'Quitar');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__answer), false);
});

test('confirmDialog con holdMs: Enter dentro de la espera o mantenido no acepta; Enter suelto después sí', async () => {
  const run = (holdMs) =>
    page.evaluate(async (holdMs) => {
      const { confirmDialog } = await import('app://local/js/ui/modal.js');
      window.__answer = confirmDialog({ title: 'Sin existencia', message: 'Existencia 0.', confirmLabel: 'Vender', holdMs });
    }, holdMs);
  const dialog = page.getByRole('dialog', { name: 'Sin existencia' });
  await run(800);
  assert.equal(await activeText(), 'Vender');
  await page.keyboard.down('Enter');
  await page.waitForTimeout(900);
  // Playwright marca como repetido un segundo keydown sin soltar la tecla, como la repetición del teclado.
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  assert.equal(await dialog.isVisible(), true);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__answer), true);
  await run(0);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__answer), true);
});

test('modal de un tamaño que no existe falla al programarlo, no en manos del cajero', async () => {
  const message = await page.evaluate(async () => {
    const { openModal } = await import('app://local/js/ui/modal.js');
    try {
      openModal({ title: 'X', size: 'xl', body: [] });
      return null;
    } catch (error) {
      return error.message;
    }
  });
  assert.equal(message, 'Tamaño de modal desconocido: xl');
});

test('paginación de 25 por defecto, cambia de página y de tamaño, y el encabezado de la tabla queda fijo', async () => {
  await page.evaluate(async () => {
    const { h } = await import('app://local/js/ui/dom.js');
    const { pagination } = await import('app://local/js/ui/pagination.js');
    const { DEFAULT_PAGE_SIZE } = await import('app://local/js/shared/pagination.js');
    const stage = document.getElementById('stage');
    const rows = Array.from({ length: 50 }, (_, i) => h('tr', {}, h('td', {}, `Producto ${i + 1}`), h('td', {}, String(i))));
    const table = h(
      'div',
      { class: 'table-wrap' },
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Nombre'), h('th', {}, 'Existencia'))), h('tbody', {}, rows)),
    );
    const render = (state) => {
      window.__events.push(state);
      stage.replaceChildren(table, pagination({ total: 1250, ...state, onChange: render }));
    };
    stage.replaceChildren(table, pagination({ total: 1250, page: 1, pageSize: DEFAULT_PAGE_SIZE, onChange: render }));
  });
  const nav = page.getByRole('navigation', { name: 'Paginación' });
  assert.match(await nav.textContent(), /1 a 25 de 1,250/);
  assert.match(await nav.textContent(), /Página 1 de 50/);
  assert.equal(await nav.getByRole('button', { name: 'Anterior' }).isDisabled(), true);
  await nav.getByRole('button', { name: 'Siguiente' }).click();
  assert.match(await nav.textContent(), /26 a 50 de 1,250/);
  const size = nav.getByRole('combobox', { name: 'Registros por página' });
  assert.equal(await size.textContent(), '25');
  await size.focus();
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.locator('.select-option').allTextContents(), ['10', '25', '50']);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  assert.match(await nav.textContent(), /1 a 50 de 1,250/);
  assert.match(await nav.textContent(), /Página 1 de 25/);
  assert.deepEqual(await events(), [
    { page: 2, pageSize: 25 },
    { page: 1, pageSize: 50 },
  ]);
  const header = await page.evaluate(() => {
    const wrap = document.querySelector('.table-wrap');
    wrap.scrollTop = 400;
    const th = wrap.querySelector('th');
    return { scrolled: wrap.scrollTop > 0, gap: Math.abs(th.getBoundingClientRect().top - wrap.getBoundingClientRect().top) };
  });
  assert.ok(header.scrolled, 'la tabla se desplaza adentro');
  assert.ok(header.gap <= 1, `encabezado pegado arriba (${header.gap}px)`);
});

test('campo: la etiqueta nombra el control y el error aparece junto a él, con aria-invalid', async () => {
  await page.evaluate(async () => {
    const { field } = await import('app://local/js/ui/field.js');
    const { createSelect } = await import('app://local/js/ui/select.js');
    const { h } = await import('app://local/js/ui/dom.js');
    const quantity = field({ label: 'Cantidad', control: h('input', { class: 'input', type: 'text' }), hint: 'En libras' });
    const unit = field({ label: 'Unidad', control: createSelect({ options: [{ value: 'lb', label: 'Libra' }] }) });
    window.__fields = { quantity, unit };
    document.getElementById('stage').append(quantity.el, unit.el);
  });
  const quantity = page.getByRole('textbox', { name: 'Cantidad' });
  assert.equal(await quantity.getAttribute('aria-invalid'), null);
  await page.evaluate(() => {
    window.__fields.quantity.setError('La cantidad tiene que ser mayor que 0');
    window.__fields.unit.setError('Seleccionar una unidad');
  });
  assert.equal(await quantity.getAttribute('aria-invalid'), 'true');
  assert.equal(
    await page.getByRole('textbox', { name: 'Cantidad' }).getAttribute('aria-describedby'),
    await page.evaluate(() => {
      const input = document.querySelector('#stage input');
      return `${input.id}-hint ${input.id}-error`;
    }),
  );
  assert.equal(await page.locator('.field-error').first().textContent(), 'La cantidad tiene que ser mayor que 0');
  assert.equal(await page.getByRole('combobox', { name: 'Unidad' }).getAttribute('aria-invalid'), 'true');
  await page.evaluate(() => window.__fields.quantity.setError(''));
  assert.equal(await quantity.getAttribute('aria-invalid'), null);
  assert.equal(await page.locator('.field-error').first().isVisible(), false);
});

test('formulario que anula: los campos se revisan antes de la confirmación y el aviso se quita al corregirlo', async () => {
  await page.evaluate(async () => {
    const { openFormModal } = await import('app://local/js/ui/form.js');
    const { h } = await import('app://local/js/ui/dom.js');
    openFormModal({
      title: 'Anular el abono',
      size: 'sm',
      danger: true,
      submitLabel: 'Anular abono',
      defs: [
        {
          name: 'reason',
          label: 'Motivo',
          input: h('input', { class: 'input', type: 'text' }),
          check: (v) => (v.trim().length >= 3 ? '' : 'Escribir el motivo, de al menos 3 letras.'),
        },
      ],
      send: async (v) => window.__events.push(v.reason),
      done: () => {},
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Anular el abono' });
  // Issue 63: con el motivo vacío se marca el campo y no aparece la confirmación.
  await dialog.locator('.modal-foot').getByRole('button', { name: 'Anular abono' }).click();
  const error = dialog.locator('.field-error');
  await error.getByText('Escribir el motivo, de al menos 3 letras.').waitFor();
  assert.equal(await dialog.locator('.modal-bar', { hasText: 'Esta acción no se puede deshacer.' }).isVisible(), false);
  const reason = dialog.getByRole('textbox', { name: 'Motivo' });
  assert.equal(await reason.getAttribute('aria-invalid'), 'true');
  // Todavía corto: el aviso sigue. Ya corregido: se quita mientras se escribe.
  await page.keyboard.type('ab');
  assert.equal(await error.innerText(), 'Escribir el motivo, de al menos 3 letras.');
  await page.keyboard.type('c');
  assert.equal(await error.innerText(), '');
  assert.equal(await reason.getAttribute('aria-invalid'), null);
  // Un campo sin marcar no avisa mientras se escribe por primera vez.
  await page.keyboard.press('Backspace');
  assert.equal(await error.innerText(), '');
  await page.keyboard.type('c');
  const confirmBar = dialog.locator('.modal-bar', { hasText: 'Esta acción no se puede deshacer.' });
  const footButton = dialog.locator('.modal-foot').getByRole('button', { name: 'Anular abono' });
  await footButton.click();
  assert.equal(await confirmBar.isVisible(), true);
  // Con la confirmación a la vista, borrar el motivo y volver a pulsar el botón del pie la quita y marca el campo.
  await reason.fill('');
  await footButton.click();
  assert.equal(await confirmBar.isVisible(), false);
  assert.equal(await reason.getAttribute('aria-invalid'), 'true');
  assert.equal(await reason.evaluate((el) => el === document.activeElement), true);
  await reason.fill('abc');
  await footButton.click();
  await confirmBar.getByRole('button', { name: 'Anular abono' }).click();
  await page.locator('.modal').waitFor({ state: 'detached' });
  assert.deepEqual(await events(), ['abc']);
});

test('formulario que anula: si el campo marcado no es el primero, el foco va a él al confirmar', async () => {
  await page.evaluate(async () => {
    const { openFormModal } = await import('app://local/js/ui/form.js');
    const { h } = await import('app://local/js/ui/dom.js');
    openFormModal({
      title: 'Anular la venta',
      size: 'sm',
      danger: true,
      submitLabel: 'Anular venta',
      defs: [
        { name: 'note', label: 'Nota', input: h('input', { class: 'input', type: 'text' }) },
        {
          name: 'reason',
          label: 'Motivo',
          input: h('input', { class: 'input', type: 'text' }),
          check: (v) => (v.trim().length >= 3 ? '' : 'Escribir el motivo, de al menos 3 letras.'),
        },
      ],
      send: async (v) => window.__events.push(v.reason),
      done: () => {},
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Anular la venta' });
  const reason = dialog.getByRole('textbox', { name: 'Motivo' });
  const confirmBar = dialog.locator('.modal-bar', { hasText: 'Esta acción no se puede deshacer.' });
  await reason.fill('abc');
  await dialog.locator('.modal-foot').getByRole('button', { name: 'Anular venta' }).click();
  assert.equal(await confirmBar.isVisible(), true);
  await reason.fill('');
  await confirmBar.getByRole('button', { name: 'Anular venta' }).click();
  await dialog.locator('.field-error').getByText('Escribir el motivo, de al menos 3 letras.').waitFor();
  assert.equal(await confirmBar.isVisible(), false);
  assert.equal(await reason.evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press('Escape');
  await dialog.locator('.modal-bar').getByRole('button', { name: 'Descartar cambios' }).click();
  await page.locator('.modal').waitFor({ state: 'detached' });
  assert.deepEqual(await events(), []);
});

test('formulario: la promesa se cumple al cerrarse, con lo guardado o null, y el modal siguiente no queda encima', async () => {
  const run = () =>
    page.evaluate(async () => {
      const { openFormModal } = await import('app://local/js/ui/form.js');
      const { h } = await import('app://local/js/ui/dom.js');
      window.__answer = 'pendiente';
      openFormModal({
        title: 'Cerrar la caja',
        size: 'sm',
        submitLabel: 'Cerrar caja',
        intro: [h('p', {}, 'Efectivo esperado'), h('p', {}, 'El cierre ya no cambia.')],
        defs: [{ name: 'counted', label: 'Contado', input: h('input', { class: 'input', type: 'text' }) }],
        send: async (v) => ({ counted: v.counted }),
      }).then(async (saved) => {
        window.__answer = saved;
        if (!saved) return;
        const { confirmDialog } = await import('app://local/js/ui/modal.js');
        confirmDialog({ title: 'Siguiente', message: 'Abrir la de hoy.', confirmLabel: 'Seguir' });
      });
    });
  await run();
  const dialog = page.getByRole('dialog', { name: 'Cerrar la caja' });
  await dialog.getByText('El cierre ya no cambia.').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.modal').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.__answer), null);

  await run();
  await dialog.getByRole('textbox', { name: 'Contado' }).fill('500');
  await dialog.getByRole('button', { name: 'Cerrar caja' }).click();
  await page.getByRole('dialog', { name: 'Siguiente' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__answer), { counted: '500' });
  assert.equal(await page.locator('.modal').count(), 1);
  await page.keyboard.press('Escape');
  await page.locator('.modal').waitFor({ state: 'detached' });
});

test('estados de pantalla: cargando, vacío con su acción y error con qué hacer', async () => {
  await page.evaluate(async () => {
    const { emptyState, errorState, loadingState } = await import('app://local/js/ui/states.js');
    document.getElementById('stage').append(
      loadingState('Cargando productos...'),
      emptyState({
        message: 'Todavía no hay productos.',
        action: { label: 'Registrar mercadería', onClick: () => window.__events.push('llenar') },
      }),
      errorState({ retry: () => window.__events.push('reintentar') }),
    );
  });
  assert.equal(await page.getByRole('status').filter({ hasText: 'Cargando productos...' }).count(), 1);
  await page.getByRole('button', { name: 'Registrar mercadería' }).click();
  const error = page.locator('#stage').getByRole('alert');
  assert.match(await error.textContent(), /No se pudo cargar la información\. Intentar de nuevo/);
  await error.getByRole('button', { name: 'Intentar de nuevo' }).click();
  assert.deepEqual(await events(), ['llenar', 'reintentar']);
});

test('paginación: el foco sigue en el control usado aunque la pantalla la redibuje, y una página que ya no existe se corrige', async () => {
  await page.evaluate(async () => {
    const { pagination } = await import('app://local/js/ui/pagination.js');
    const stage = document.getElementById('stage');
    window.__total = 30;
    const render = (state) => {
      window.__events.push(state);
      stage.replaceChildren(pagination({ total: window.__total, ...state, onChange: render }));
    };
    window.__render = render;
    stage.replaceChildren(pagination({ total: 30, page: 1, pageSize: 10, onChange: render }));
  });
  const nav = page.getByRole('navigation', { name: 'Paginación' });
  await nav.getByRole('button', { name: 'Siguiente' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.textContent === 'Siguiente');
  // En la última página Siguiente queda desactivado y el foco pasa a Anterior.
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.textContent === 'Anterior');
  assert.match(await nav.textContent(), /Página 3 de 3/);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.textContent === 'Anterior');
  const size = nav.getByRole('combobox', { name: 'Registros por página' });
  await size.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Registros por página');
  assert.equal(await size.textContent(), '50');
  // Pedir la página 5 de una lista que ahora tiene 2 avisa a la pantalla la página que sí se muestra.
  await page.evaluate(() => {
    window.__events = [];
    window.__total = 15;
    window.__render({ page: 5, pageSize: 10 });
  });
  await page.waitForFunction(() => window.__events.length === 2);
  assert.deepEqual(await events(), [
    { page: 5, pageSize: 10 },
    { page: 2, pageSize: 10 },
  ]);
  assert.match(await nav.textContent(), /11 a 15 de 15/);
});

test('select con pocas opciones: una letra con la lista cerrada la abre en esa opción; sin opciones lo dice', async () => {
  const trigger = await mountSelect(3);
  await trigger.focus();
  await page.keyboard.press('t');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('.select-option.active').textContent(), 'Tarjeta');
  await page.keyboard.press('Enter');
  assert.equal(await trigger.textContent(), 'Tarjeta');
  await page.evaluate(() => window.__select.setOptions([]));
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.select-empty').textContent(), 'No hay opciones para elegir.');
  await page.keyboard.press('Escape');
});

test('menú sin acciones no se abre, y Esc no deja nada colgado', async () => {
  await page.evaluate(async () => {
    const { createMenu } = await import('app://local/js/ui/menu.js');
    document.getElementById('stage').append(createMenu({ label: 'Acciones', items: [] }).el);
  });
  const trigger = page.getByRole('button', { name: 'Acciones' });
  await trigger.click();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('.menu-popup:not([hidden])').count(), 0);
});

test('menú: la acción que anula lleva el triángulo además del rojo', async () => {
  await page.evaluate(async () => {
    const { createMenu } = await import('app://local/js/ui/menu.js');
    document
      .getElementById('stage')
      .append(createMenu({ label: 'Acciones', items: [{ label: 'Anular', danger: true, onSelect() {} }] }).el);
  });
  await page.getByRole('button', { name: 'Acciones' }).click();
  const mask = await page.getByRole('menuitem', { name: 'Anular' }).evaluate((el) => getComputedStyle(el, '::before').maskImage);
  assert.match(mask, /^url\(/);
  await page.keyboard.press('Escape');
});

test('selector de fecha: el calendario no pasa de 2100 ni baja de 1900, y una fecha afuera da el rango', async () => {
  await page.evaluate(async () => {
    const { createDatePicker } = await import('app://local/js/ui/datepicker.js');
    const picker = createDatePicker({ ariaLabel: 'Fecha', value: '2100-12-20', today: () => '2026-11-15' });
    window.__picker = picker;
    document.getElementById('stage').append(picker.el);
  });
  const input = page.getByRole('textbox', { name: 'Fecha' });
  await input.focus();
  await page.keyboard.press('Alt+ArrowDown');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+PageDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.iso), '2100-12-31');
  assert.equal(await page.locator('.datepicker-title').textContent(), 'Elegir otro mes: diciembre 2100');
  await page.keyboard.press('Escape');
  await input.fill('2101-01-01');
  assert.equal(await page.evaluate(() => window.__picker.error()), 'La fecha tiene que estar entre 1900-01-01 y 2100-12-31.');
  // Con una fecha fuera de rango escrita, el calendario abre en hoy.
  await page.keyboard.press('Alt+ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.iso), '2026-11-15');
  await page.keyboard.press('Escape');
  await input.fill('1900-01-01');
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('PageUp');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.iso), '1900-01-01');
  await page.keyboard.press('Escape');
});

test('casilla, interruptor y radio no cambian con Enter, como los del navegador', async () => {
  await page.evaluate(async () => {
    const { createCheckbox } = await import('app://local/js/ui/checkbox.js');
    const { createSwitch } = await import('app://local/js/ui/switch.js');
    const { createRadioGroup } = await import('app://local/js/ui/radio.js');
    document.getElementById('stage').append(
      createCheckbox({ label: 'Vende por libra' }).el,
      createSwitch({ label: 'Imprimir ticket' }).el,
      createRadioGroup({
        label: 'Tipo',
        options: [
          { value: 1, label: 'Contado' },
          { value: 2, label: 'Crédito' },
        ],
      }).el,
    );
  });
  for (const [role, name] of [
    ['checkbox', 'Vende por libra'],
    ['switch', /Imprimir ticket/],
    ['radio', 'Contado'],
  ]) {
    const control = page.getByRole(role, { name });
    await control.focus();
    await page.keyboard.press('Enter');
    assert.equal(await control.getAttribute('aria-checked'), 'false', role);
    await page.keyboard.press(' ');
    assert.equal(await control.getAttribute('aria-checked'), 'true', role);
  }
});

test('tooltip: si la pantalla cambia con el tooltip a la vista, el Esc siguiente llega a su destino', async () => {
  // Ningún otro tooltip queda a la vista: el del botón con foco también se quedaría con el Esc.
  await page.evaluate(() => document.activeElement?.blur());
  await page.evaluate(async () => {
    const { withTooltip } = await import('app://local/js/ui/tooltip.js');
    const { h } = await import('app://local/js/ui/dom.js');
    document.getElementById('stage').append(withTooltip(h('button', { type: 'button', class: 'btn' }, 'Reimprimir'), 'Imprime otra copia'));
  });
  await page.getByRole('button', { name: 'Reimprimir' }).hover();
  await page.getByRole('tooltip', { name: 'Imprime otra copia' }).waitFor();
  await page.evaluate(() => {
    document.getElementById('stage').replaceChildren();
    document.addEventListener('keydown', (event) => event.key === 'Escape' && window.__events.push('esc'), { once: true });
  });
  // Un tooltip a la vista, como los del encabezado, se quedaría con el Esc: si esta prueba falla, aquí se ve cuál.
  assert.deepEqual(await page.locator('.tooltip:not([hidden])').allTextContents(), []);
  await page.keyboard.press('Escape');
  assert.deepEqual(await events(), ['esc']);
});

test('modal: el foco empieza en la opción elegida y Tab salta los radios no elegidos', async () => {
  await page.evaluate(async () => {
    const { openModal } = await import('app://local/js/ui/modal.js');
    const { createRadioGroup } = await import('app://local/js/ui/radio.js');
    const group = createRadioGroup({
      label: 'Tipo de venta',
      value: 'credit',
      options: [
        { value: 'cash', label: 'Contado' },
        { value: 'credit', label: 'Crédito' },
        { value: 'mixed', label: 'Mixto' },
      ],
    });
    openModal({ title: 'Tipo', size: 'sm', body: group.el, onSubmit: () => {} });
  });
  assert.equal(await activeText(), 'Crédito');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await activeText(), 'Guardar');
  await page.keyboard.press('Tab');
  assert.equal(await activeText(), 'Crédito');
  await page.keyboard.press('Tab');
  assert.equal(await activeText(), 'Cancelar');
  await page.keyboard.press('Escape');
});

test('modal grande: el título y la confirmación quedan a la vista y solo el cuerpo se desplaza', async () => {
  await page.evaluate(async () => {
    const { openModal } = await import('app://local/js/ui/modal.js');
    const { h } = await import('app://local/js/ui/dom.js');
    const rows = Array.from({ length: 60 }, (_, i) => h('p', {}, `Línea ${i + 1}`));
    openModal({ title: 'Detalle de la venta', size: 'lg', danger: true, submitLabel: 'Anular venta', body: rows, onSubmit: () => {} });
  });
  const dialog = page.getByRole('dialog', { name: 'Detalle de la venta' });
  assert.match(await dialog.getAttribute('class'), /modal-lg/);
  const layout = await page.evaluate(() => {
    const body = document.querySelector('.modal-body');
    body.scrollTop = body.scrollHeight;
    const box = (sel) => document.querySelector(sel).getBoundingClientRect();
    return {
      scrolls: body.scrollTop > 0,
      backdropScrolls: document.querySelector('.modal-backdrop').scrollTop,
      headTop: box('.modal-head').top,
      footBottom: box('.modal-foot').bottom,
      viewport: window.innerHeight,
    };
  });
  assert.ok(layout.scrolls, 'el cuerpo se desplaza');
  assert.equal(layout.backdropScrolls, 0);
  assert.ok(layout.headTop >= 0 && layout.footBottom <= layout.viewport, JSON.stringify(layout));
  await dialog.getByRole('button', { name: 'Anular venta' }).click();
  const bar = dialog.getByRole('alert').filter({ hasText: 'Esta acción no se puede deshacer.' });
  assert.ok((await bar.boundingBox()).y >= 0);
  // Esc quita solo la confirmación; el modal sigue abierto.
  await page.keyboard.press('Escape');
  assert.equal(await bar.isVisible(), false);
  assert.equal(await dialog.isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), false);
});

test('modal: si guardar falla, queda abierto con un mensaje de qué hacer y el detalle va al log', async () => {
  await page.evaluate(async () => {
    const { openModal } = await import('app://local/js/ui/modal.js');
    const { ApiError } = await import('app://local/js/api.js');
    const { h } = await import('app://local/js/ui/dom.js');
    let attempt = 0;
    openModal({
      title: 'Producto nuevo',
      size: 'sm',
      body: h('input', { class: 'input', type: 'text', 'aria-label': 'Nombre' }),
      onSubmit: () => {
        attempt += 1;
        if (attempt === 1) throw new TypeError('fallo interno de prueba');
        throw new ApiError('Ya existe un producto con ese código.');
      },
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Producto nuevo' });
  await page.keyboard.press('Enter');
  const message = dialog.locator('.form-error');
  await message.waitFor();
  assert.equal(
    await message.textContent(),
    'No se pudo completar la acción. Lo que ya estaba guardado no se perdió. Intentar de nuevo y, si se repite, avisar al administrador.',
  );
  assert.doesNotMatch(await dialog.textContent(), /TypeError|fallo interno/);
  assert.equal(await dialog.getByRole('button', { name: 'Guardar' }).getAttribute('aria-disabled'), null);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.form-error').textContent === 'Ya existe un producto con ese código.');
  for (let i = 0; i < 50 && !errorLog(dataDir).some((row) => /fallo interno de prueba/.test(row.message)); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(errorLog(dataDir).some((row) => /fallo interno de prueba/.test(row.message)));
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), false);
});

test('las barras de desplazamiento usan los colores de la app en los dos temas, y nada falló en la ventana', async () => {
  const colors = () =>
    page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return {
        used: root.scrollbarColor,
        thumb: root.getPropertyValue('--color-scrollbar').trim(),
        track: root.getPropertyValue('--color-scrollbar-track').trim(),
      };
    });
  const toRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
  };
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
    const { used, thumb, track } = await colors();
    assert.equal(used, `${toRgb(thumb)} ${toRgb(track)}`, theme);
    // El indicador se distingue de su riel (contraste de lo que no es texto, 3:1), también en el menú rojo.
    const pairs = [used, await page.evaluate(() => getComputedStyle(document.querySelector('.sidebar')).scrollbarColor)];
    for (const pair of pairs) {
      const [a, b] = pair.match(/rgb\([^)]+\)/g);
      assert.ok(contrast(a, b) >= 3, `${theme}: ${pair} da ${contrast(a, b).toFixed(2)}:1`);
    }
  }
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(
    errorLog(dataDir).filter((row) => !/base ocupada|fallo interno de prueba/.test(row.message)),
    [],
  );
});
