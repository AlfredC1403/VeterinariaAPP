// Servicios: precio sugerido en esta sucursal y si se ofrece aquí. El precio se puede cambiar al cobrar.
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { openModal } from '../../../../inventario-temporal/public/js/ui/modal.js';
import { toast } from '../../../../inventario-temporal/public/js/ui/toast.js';
import { createCheckbox } from '../../../../inventario-temporal/public/js/ui/checkbox.js';
import { field, textInput } from '../../../../inventario-temporal/public/js/ui/field.js';
import { centsToPlain, parseMoney } from '../../../../inventario-temporal/public/js/shared/money.js';
import { items } from '../data.js';
import { listState } from '../store.js';
import { ZERO_PRICE, emptyState, money, pageHead, pagedTable } from '../ui.js';

function serviceModal(service, refresh) {
  const code = textInput({ value: service?.code ?? '', maxlength: 20 });
  const name = textInput({ value: service?.name ?? '', maxlength: 80 });
  const price = textInput({ value: service ? centsToPlain(service.price) : '', inputmode: 'decimal' });
  const offered = createCheckbox({ label: 'Se ofrece en esta sucursal', checked: service ? service.offered !== false : true });
  const f = {
    code: field({ label: 'Código', control: code }),
    name: field({ label: 'Nombre', control: name }),
    price: field({ label: 'Precio sugerido', control: price, hint: 'Al cobrar se puede cambiar. El cambio queda registrado.' }),
  };
  openModal({
    title: service ? `Editar ${service.name}` : 'Servicio nuevo',
    size: 'md',
    body: h('div', { class: 'stack' }, f.code.el, f.name.el, f.price.el, offered.el),
    submitLabel: service ? 'Guardar cambios' : 'Crear servicio',
    onSubmit: () => {
      let ok = true;
      Object.values(f).forEach((x) => x.setError(''));
      const newCode = code.value.trim();
      if (!newCode) (f.code.setError('Ingresar el código.'), (ok = false));
      else if (items.some((i) => i !== service && i.code.toLowerCase() === newCode.toLowerCase())) {
        f.code.setError('Ya hay un producto o servicio con ese código.');
        ok = false;
      }
      if (!name.value.trim()) (f.name.setError('Ingresar el nombre.'), (ok = false));
      const p = parseMoney(price.value);
      if (!p.ok) (f.price.setError(p.error), (ok = false));
      else if (p.value === 0) (f.price.setError(ZERO_PRICE), (ok = false));
      if (!ok) return false;
      const data = { code: newCode, name: name.value.trim(), price: p.value, offered: offered.checked };
      if (service) Object.assign(service, data);
      else items.push({ id: `s${items.length + 1}`, kind: 'service', ...data });
      toast(service ? 'Servicio guardado' : 'Servicio creado');
      setTimeout(refresh);
    },
  });
}

export function renderServices(container, { refresh }) {
  const services = items.filter((i) => i.kind === 'service');
  container.replaceChildren(
    pageHead(
      'Servicios',
      'Precio sugerido en esta sucursal. Vacunación y desparasitación se cobran como producto.',
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => serviceModal(null, refresh) }, 'Servicio nuevo'),
    ),
    h(
      'section',
      { class: 'panel' },
      pagedTable({
        state: listState('servicios'),
        caption: 'Servicios de la sucursal',
        rows: services,
        empty: emptyState(
          'Todavía no hay servicios.',
          h('button', { type: 'button', class: 'btn', onclick: () => serviceModal(null, refresh) }, 'Crear un servicio'),
        ),
        columns: [
          { label: 'Código', render: (s) => h('span', { class: 'nowrap' }, s.code) },
          { label: 'Servicio', render: (s) => h('span', { class: 'cell-title' }, s.name) },
          { label: 'Precio sugerido', num: true, render: (s) => money(s.price) },
          {
            label: 'En esta sucursal',
            render: (s) =>
              s.offered === false
                ? h('span', { class: 'chip chip-neutral' }, 'No se ofrece')
                : h('span', { class: 'chip chip-green' }, 'Se ofrece'),
          },
          {
            label: 'Acciones',
            render: (s) =>
              h(
                'div',
                { class: 'cell-actions' },
                h(
                  'button',
                  { type: 'button', class: 'btn btn-small', onclick: () => serviceModal(s, refresh) },
                  'Editar',
                  h('span', { class: 'visually-hidden' }, ` ${s.name}`),
                ),
              ),
          },
        ],
      }),
    ),
  );
}
