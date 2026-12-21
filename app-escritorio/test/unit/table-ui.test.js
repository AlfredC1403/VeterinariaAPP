import { test } from 'node:test';
import assert from 'node:assert/strict';

// DOM mínimo para los componentes que solo crean elementos y leen su texto.
class FakeNode {}
class FakeText extends FakeNode {
  constructor(text) {
    super();
    this.textContent = text;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.attributes = {};
    this.children = [];
    this.dataset = {};
    this.properties = {};
    this.style = { setProperty: (name, value) => (this.properties[name] = value) };
    this.classList = { add: (name) => (this.attributes.class = [this.attributes.class, name].filter(Boolean).join(' ')) };
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  addEventListener() {}
  append(...nodes) {
    this.children.push(...nodes);
  }
  get textContent() {
    return this.children.map((c) => c.textContent).join('');
  }
}
globalThis.Node = FakeNode;
const document = { createElement: (tag) => new FakeElement(tag), createTextNode: (text) => new FakeText(text) };
globalThis.document = document;

const { fitMoney } = await import('../../src/renderer/js/ui/fit-money.js');
const { dateTimeCell } = await import('../../src/renderer/js/ui/cells.js');
const { watchStickyColumns } = await import('../../src/renderer/js/ui/table-scroll.js');

test('fitMoney marca el monto y guarda cuántos caracteres tiene, con la L y los centavos', () => {
  const el = document.createElement('strong');
  el.append(document.createTextNode('L 1,001,271,604.00'));
  assert.equal(fitMoney(el), el);
  assert.equal(el.attributes.class, 'fit-money');
  assert.equal(el.properties['--money-chars'], '18');
  const zero = fitMoney(document.createElement('strong'));
  assert.equal(zero.properties['--money-chars'], '0');
});

test('dateTimeCell deja la fecha y la hora en partes que no se cortan, y sin hora solo la fecha', () => {
  // 2026-03-05 18:07 UTC es 12:07 en Honduras.
  const cell = dateTimeCell('2026-03-05T18:07:00Z');
  assert.equal(cell.tagName, 'TD');
  assert.equal(cell.attributes.class, 'cell-datetime');
  const [date, space, time] = cell.children;
  assert.deepEqual([date.attributes.class, date.textContent], ['nowrap', '2026-03-05']);
  assert.equal(space.textContent, ' ');
  assert.deepEqual([time.attributes.class, time.textContent], ['nowrap', '12:07']);
  const onlyDate = dateTimeCell('2026-03-05');
  assert.deepEqual(
    onlyDate.children.map((c) => c.textContent),
    ['2026-03-05'],
  );
});

test('watchStickyColumns pone el ancho de la primera columna en su tabla y deja de seguir las que se quitaron', () => {
  const wrap = document.createElement('div');
  const cell = (width) => ({ isConnected: true, getBoundingClientRect: () => ({ width }), closest: () => wrap });
  const first = cell(117.2);
  let found = [first];
  const root = { querySelectorAll: () => found };
  let onSizes;
  let onChanges;
  const observed = [];
  const unobserved = [];
  class Sizes {
    constructor(callback) {
      onSizes = callback;
    }
    observe(target) {
      observed.push(target);
    }
    unobserve(target) {
      unobserved.push(target);
    }
  }
  class Changes {
    constructor(callback) {
      onChanges = callback;
    }
    observe() {}
  }
  watchStickyColumns(root, Sizes, Changes);
  assert.equal(wrap.properties['--sticky-column-width'], '118px');
  assert.deepEqual(observed, [first]);
  // Una tabla nueva se mide al aparecer; la que ya se seguía no se vuelve a agregar.
  const second = cell(96);
  found = [first, second];
  onChanges();
  assert.equal(wrap.properties['--sticky-column-width'], '96px');
  assert.deepEqual(observed, [first, second]);
  // La columna cambia de ancho con la ventana.
  first.getBoundingClientRect = () => ({ width: 192 });
  onSizes([{ target: first }]);
  assert.equal(wrap.properties['--sticky-column-width'], '192px');
  second.isConnected = false;
  onSizes([{ target: second }]);
  assert.deepEqual(unobserved, [second]);
});
