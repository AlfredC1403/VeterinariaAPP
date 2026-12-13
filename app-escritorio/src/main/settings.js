import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { BRANCH_NAME_MAX, WHOLE_FIELD_NAMES, wholeFieldProblem } from '../renderer/js/shared/branch-settings.js';
import { MAX_MONEY_CENTS, MONEY_NEGATIVE, MONEY_TOO_LARGE } from '../renderer/js/shared/money.js';
import { MAX_QUANTITY_MILLI, QUANTITY_NOT_POSITIVE, QUANTITY_TOO_LARGE } from '../renderer/js/shared/quantity.js';

const THEMES = new Set(['light', 'dark']);

export function getSettings(db) {
  const row = db.prepare('SELECT branch_name, theme FROM branch_settings WHERE id = 1').get();
  return { branchName: row.branch_name, theme: row.theme };
}

export function setTheme(db, theme) {
  if (!THEMES.has(theme)) throw new TypeError('Tema no válido');
  db.prepare('UPDATE branch_settings SET theme = ?, updated_at = ?, change_count = change_count + 1 WHERE id = 1').run(
    theme,
    new Date().toISOString(),
  );
  return getSettings(db);
}

export function checkBranchName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new UserError('Ingresar el nombre de la sucursal.', { field: 'branchName' });
  if (name.length > BRANCH_NAME_MAX) {
    throw new UserError(`El nombre de la sucursal admite hasta ${BRANCH_NAME_MAX} caracteres.`, { field: 'branchName' });
  }
  return name;
}

// Valores que usan las alertas y la caja, en centavos y milésimas (RD-26). La impresora y el ticket están en tickets.js.
export function getBranchSettings(db) {
  const row = db
    .prepare(
      `SELECT branch_name, expiry_warning_days, expiry_urgent_days, min_quantity_milli, fixed_fund_cents
       FROM branch_settings WHERE id = 1`,
    )
    .get();
  return {
    branchName: row.branch_name,
    expiryWarningDays: row.expiry_warning_days,
    expiryUrgentDays: row.expiry_urgent_days,
    minQuantityMilli: row.min_quantity_milli,
    fixedFundCents: row.fixed_fund_cents,
  };
}

function checkValues(args) {
  const values = { branchName: checkBranchName(args.branchName) };
  for (const name of WHOLE_FIELD_NAMES) values[name] = args[name];
  for (const name of WHOLE_FIELD_NAMES) {
    const problem = wholeFieldProblem(name, values[name], values);
    if (problem) throw new UserError(problem, { field: name });
  }
  const minQuantityMilli = optionalWhole(args.minQuantityMilli, 'minQuantityMilli', {
    min: 1,
    max: MAX_QUANTITY_MILLI,
    low: QUANTITY_NOT_POSITIVE,
    high: QUANTITY_TOO_LARGE,
  });
  const fixedFundCents = optionalWhole(args.fixedFundCents, 'fixedFundCents', {
    min: 0,
    max: MAX_MONEY_CENTS,
    low: MONEY_NEGATIVE,
    high: MONEY_TOO_LARGE,
  });
  return { ...values, minQuantityMilli, fixedFundCents };
}

// La cantidad mínima y el fondo fijo pueden quedar sin definir (null); si traen valor, es un entero en el rango de la pantalla.
function optionalWhole(value, field, { min, max, low, high }) {
  if (value === null) return null;
  if (!Number.isInteger(value) || value < min) throw new UserError(low, { field });
  if (value > max) throw new UserError(high, { field });
  return value;
}

// Guarda todos los valores juntos. Si nada cambió no escribe ni deja fila en la auditoría.
export function updateBranchSettings(db, actor, args = {}, { now = () => new Date() } = {}) {
  const next = checkValues(args);
  return db.transaction(() => {
    const current = getBranchSettings(db);
    const changed = Object.keys(next).filter((key) => next[key] !== current[key]);
    if (changed.length === 0) return current;
    const at = now();
    db.prepare(
      `UPDATE branch_settings SET branch_name = ?, expiry_warning_days = ?, expiry_urgent_days = ?, min_quantity_milli = ?,
         fixed_fund_cents = ?, updated_at = ?, change_count = change_count + 1 WHERE id = 1`,
    ).run(next.branchName, next.expiryWarningDays, next.expiryUrgentDays, next.minQuantityMilli, next.fixedFundCents, at.toISOString());
    recordAudit(db, {
      actor,
      action: 'settings_updated',
      entity: 'branch_settings',
      before: Object.fromEntries(changed.map((key) => [key, current[key]])),
      after: Object.fromEntries(changed.map((key) => [key, next[key]])),
      at,
    });
    return getBranchSettings(db);
  })();
}

// Modo pruebas (plan, sección 7): solo lo ve y lo cambia el superadmin. Como toda acción del superadmin, no deja
// auditoría (excepción a RD-33 en docs/excepciones.md).
export function getTestMode(db) {
  return { testMode: db.prepare('SELECT test_mode FROM branch_settings WHERE id = 1').pluck().get() === 1 };
}

export function setTestMode(db, args, { now = () => new Date() } = {}) {
  if (typeof args?.testMode !== 'boolean') throw new TypeError('Modo pruebas no válido');
  db.prepare('UPDATE branch_settings SET test_mode = ?, updated_at = ?, change_count = change_count + 1 WHERE id = 1').run(
    args.testMode ? 1 : 0,
    now().toISOString(),
  );
  return getTestMode(db);
}
