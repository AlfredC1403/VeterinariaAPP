import { pageResult } from '../http/http.js';

// Ejecuta una consulta que termina en LIMIT y OFFSET (los dos últimos parámetros)
// y lleva la columna `total` con count(*) OVER (). Si la página pedida está después
// de la última, count(*) OVER () no devuelve filas, así que el total se pide aparte.
export async function queryPage(db, sql, params, paging, mapRow) {
  const { rows } = await db.query(sql, [...params, paging.pageSize, paging.offset]);
  let total = rows.length ? Number(rows[0].total) : 0;
  if (!rows.length && paging.offset > 0) {
    const first = await db.query(sql, [...params, 1, 0]);
    total = first.rows.length ? Number(first.rows[0].total) : 0;
  }
  return pageResult(rows.map(mapRow), total, paging);
}
