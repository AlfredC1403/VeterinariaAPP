import { validPageSize } from '../renderer/js/shared/pagination.js';

// Página de la lista donde queda el registro id, con el mismo filtro y orden que la lista; null si no aparece en ella.
// from, where y order los escribe el código, nunca llegan de la pantalla; los valores van en params.
export function pageOf(db, { from, where = '1', params = [], order, id, pageSize }) {
  if (!Number.isSafeInteger(id)) return null;
  const position = db
    .prepare(
      `SELECT position FROM (SELECT id, row_number() OVER (ORDER BY ${order}) - 1 AS position FROM ${from} WHERE ${where}) WHERE id = ?`,
    )
    .pluck()
    .get(...params, id);
  return position === undefined ? null : Math.floor(position / validPageSize(pageSize)) + 1;
}
