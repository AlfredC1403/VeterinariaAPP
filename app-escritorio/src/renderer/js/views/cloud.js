// Respaldo externo (plan, sección 5): solo lo ve el superadmin. Ninguna otra pantalla ni la ayuda lo mencionan.
import { h } from '../ui/dom.js';
import { openFormModal, required } from '../ui/form.js';
import { errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { formatCount, formatDateTime, formatFileSize } from '../shared/format.js';
import { wholeNumber, WHOLE_TEXT_MAX } from '../shared/branch-settings.js';
import {
  CLOUD_CLIENT_ID_MISSING,
  CLOUD_CLIENT_SECRET_MISSING,
  CLOUD_KEY_INVALID,
  CLOUD_RATE_INVALID,
  CLOUD_RATE_MAX,
  CLOUD_RATE_MIN,
} from '../shared/cloud.js';

const NEVER = 'Todavía no';

function fact(label, value) {
  return [h('dt', {}, label), h('dd', {}, value)];
}

function when(value) {
  return value ? formatDateTime(value) : NEVER;
}

function accountState(s) {
  if (!s.protection) return 'Esta computadora no puede cifrar el permiso: no se puede conectar';
  if (!s.connected) return 'Sin conectar. Mientras tanto no se arma ni se sube nada';
  return 'Conectada';
}

function rateProblem(value) {
  const n = wholeNumber(value);
  if (Number.isNaN(n)) return CLOUD_RATE_INVALID;
  if (n < 10) return CLOUD_RATE_MIN;
  if (n > 10000) return CLOUD_RATE_MAX;
  return '';
}

function connectDefs() {
  return [
    {
      name: 'clientId',
      label: 'ID del cliente de Google',
      input: h('input', { class: 'input', maxlength: 200, autocomplete: 'off', spellcheck: 'false' }),
      hint: 'Del cliente OAuth de tipo Aplicación de escritorio, en Google Cloud.',
      check: required(CLOUD_CLIENT_ID_MISSING),
    },
    {
      name: 'clientSecret',
      label: 'Secreto del cliente',
      input: h('input', { class: 'input', type: 'password', maxlength: 200, autocomplete: 'off' }),
      check: required(CLOUD_CLIENT_SECRET_MISSING),
    },
    {
      name: 'publicKeyPem',
      label: 'Clave pública',
      input: h('textarea', { class: 'input', rows: 6, spellcheck: 'false', maxlength: 4000 }),
      hint: 'El contenido de clave-publica.pem. Al conectar se abre el navegador para aceptar el permiso de Google.',
      check: (v) => (/BEGIN PUBLIC KEY[\s\S]+END PUBLIC KEY/.test(v) ? '' : CLOUD_KEY_INVALID),
    },
  ];
}

export function renderCloud(main) {
  const content = h('div', { class: 'stack' });
  let current = null;
  const uploadButton = h(
    'button',
    { type: 'button', class: 'btn btn-primary', 'aria-disabled': 'true', onclick: () => uploadNow() },
    'Subir ahora',
  );
  const connectButton = h(
    'button',
    { type: 'button', class: 'btn', 'aria-disabled': 'true', onclick: () => connect() },
    'Conectar la cuenta',
  );

  async function load() {
    current = null;
    for (const button of [uploadButton, connectButton]) button.setAttribute('aria-disabled', 'true');
    content.replaceChildren(loadingState('Cargando el estado del respaldo externo...'));
    try {
      current = await call('cloud.status');
      draw();
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      content.replaceChildren(errorState({ retry: load }));
    }
  }

  function draw() {
    const s = current;
    connectButton.textContent = s.connected ? 'Cambiar la cuenta' : 'Conectar la cuenta';
    if (s.protection) connectButton.removeAttribute('aria-disabled');
    if (s.connected) uploadButton.removeAttribute('aria-disabled');
    else uploadButton.setAttribute('aria-disabled', 'true');
    const panel = (id, title, facts, extra = null) =>
      h('section', { class: 'panel', 'aria-labelledby': id }, h('h2', { id }, title), h('dl', { class: 'facts' }, facts), extra);
    const rateButton = h('button', { type: 'button', class: 'btn', onclick: () => changeRate() }, 'Cambiar el límite');
    content.replaceChildren(
      panel('cloud-account', 'Cuenta', [
        ...fact('Estado', accountState(s)),
        ...fact('Carpeta', s.folderName ?? NEVER),
        ...(s.nextAttemptAt ? fact('Próximo intento', formatDateTime(s.nextAttemptAt)) : []),
      ]),
      panel('cloud-queue', 'Por subir desde esta computadora', [
        ...fact('Archivos', formatCount(s.queueCount)),
        ...fact('Tamaño', formatFileSize(s.queueBytes)),
        ...fact('El más viejo', when(s.oldestQueued)),
        ...fact('Subiendo ahora', s.uploading ? 'Sí' : 'No'),
      ]),
      panel('cloud-done', 'Últimos archivos', [
        ...fact('Último confirmado en la nube', s.confirmedName ? `${s.confirmedName}, ${when(s.confirmedAt)}` : NEVER),
        ...fact('Última copia base armada', when(s.baseAt)),
        ...fact('Último archivo armado', when(s.lastPackageAt)),
      ]),
      panel(
        'cloud-rate',
        'Velocidad de subida',
        [...fact('Límite', `${formatCount(s.rateLimitKbps)} KB por segundo`)],
        h('div', { class: 'actions' }, rateButton),
      ),
      panel(
        'cloud-problem',
        'Último problema',
        s.lastProblem
          ? [...fact('Cuándo', formatDateTime(s.lastProblem.occurredAt)), ...fact('Detalle', s.lastProblem.message)]
          : [...fact('Detalle', 'Ninguno anotado')],
      ),
    );
  }

  function connect() {
    if (!current?.protection) return;
    openFormModal({
      title: current.connected ? 'Cambiar la cuenta' : 'Conectar la cuenta',
      size: 'md',
      submitLabel: 'Conectar',
      defs: connectDefs(),
      send: (v) => call('cloud.connect', v),
      done: (status) => {
        current = status;
        toast('Cuenta conectada. La primera subida es una copia base completa.');
        draw();
      },
    });
  }

  function changeRate() {
    openFormModal({
      title: 'Cambiar el límite de velocidad',
      size: 'sm',
      submitLabel: 'Guardar',
      defs: [
        {
          name: 'rateLimitKbps',
          label: 'Límite en KB por segundo',
          input: h('input', { class: 'input', inputmode: 'numeric', maxlength: WHOLE_TEXT_MAX, value: String(current.rateLimitKbps) }),
          hint: 'De 10 a 10000. Más bajo deja más internet libre en la sucursal.',
          check: rateProblem,
        },
      ],
      send: (v) => call('cloud.setRateLimit', { rateLimitKbps: wholeNumber(v.rateLimitKbps) }),
      done: (status) => {
        current = status;
        toast('Límite guardado.');
        draw();
      },
    });
  }

  async function uploadNow() {
    if (uploadButton.getAttribute('aria-disabled') === 'true') return;
    uploadButton.setAttribute('aria-disabled', 'true');
    try {
      current = await call('cloud.uploadNow');
      toast('Subida iniciada. El estado se actualiza al volver a abrir esta pantalla.');
      draw();
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      else toast(error.message, { type: 'error' });
      uploadButton.removeAttribute('aria-disabled');
    }
  }

  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Respaldo externo'), h('div', { class: 'actions' }, connectButton, uploadButton)),
    content,
  );
  load();
}
