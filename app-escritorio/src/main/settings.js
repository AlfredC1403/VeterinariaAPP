import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { BRANCH_NAME_MAX, WHOLE_FIELD_NAMES, wholeFieldProblem } from '../renderer/js/shared/branch-settings.js';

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

// Valores que usan las alertas, la caja y el ticket. Dinero en centavos y cantidades en milésimas (RD-26).
export function getBranchSettings(db) {
  const row = db
    .prepare(
      `SELECT branch_name, expiry_warning_days, expiry_urgent_days, min_quantity_milli, fixed_fund_cents, ticket_width_mm
       FROM branch_settings WHERE id = 1`,
    )
    .get();
  return {
    branchName: row.branch_name,
    expiryWarningDays: row.expiry_warning_days,
    expiryUrgentDays: row.expiry_urgent_days,
    minQuantityMilli: row.min_quantity_milli,
    fixedFundCents: row.fixed_fund_cents,
    ticketWidthMm: row.ticket_width_mm,
  };
}

function checkValues(args) {
  const values = { branchName: checkBranchName(args.branchName) };
  for (const name of WHOLE_FIELD_NAMES) values[name] = args[name];
  for (const name of WHOLE_FIELD_NAMES) {
    const problem = wholeFieldProblem(name, values[name], values);
    if (problem) throw new UserError(problem, { field: name });
  }
  if (!Number.isSafeInteger(args.minQuantityMilli) || args.minQuantityMilli <= 0) {
    throw new UserError('La cantidad tiene que ser mayor que 0.', { field: 'minQuantityMilli' });
  }
  if (!Number.isSafeInteger(args.fixedFundCents) || args.fixedFundCents < 0) {
    throw new UserError('El monto no puede ser negativo.', { field: 'fixedFundCents' });
  }
  return { ...values, minQuantityMilli: args.minQuantityMilli, fixedFundCents: args.fixedFundCents };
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
         fixed_fund_cents = ?, ticket_width_mm = ?, updated_at = ?, change_count = change_count + 1 WHERE id = 1`,
    ).run(
      next.branchName,
      next.expiryWarningDays,
      next.expiryUrgentDays,
      next.minQuantityMilli,
      next.fixedFundCents,
      next.ticketWidthMm,
      at.toISOString(),
    );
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
