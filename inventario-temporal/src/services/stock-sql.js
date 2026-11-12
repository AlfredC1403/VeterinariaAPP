// SQL de existencia y alertas que comparten la lista de inventario, el panel de inicio y los reportes:
// así el número de un reporte coincide con los productos que muestra el filtro.

// Existencia por producto (ps.stock) y el vencimiento más próximo con existencia (ps.next_expiry).
// `branchParam` limita a una sucursal; sin él cubre todas.
export function stockCte(branchParam = null) {
  return `
  WITH batch_stock AS (
    SELECT b.id, b.product_id, b.expires_on, coalesce(sum(m.quantity), 0) AS stock
      FROM batches b LEFT JOIN movements m ON m.batch_id = b.id
     ${branchParam ? `WHERE b.branch_id = ${branchParam}` : ''}
     GROUP BY b.id
  ), product_stock AS (
    SELECT product_id, sum(stock) AS stock, min(expires_on) FILTER (WHERE stock > 0) AS next_expiry
      FROM batch_stock GROUP BY product_id
  )`;
}

// Condición de cada alerta sobre ps. Los parámetros son los marcadores ($n) de la consulta que la usa.
// red: vence en los días del aviso rojo o menos; yellow: después del rojo y hasta los del amarillo.
export function alertConditions({ lowMin, today, redDays, yellowDays }) {
  return {
    low: `coalesce(ps.stock, 0) <= ${lowMin}::numeric`,
    out: 'coalesce(ps.stock, 0) <= 0',
    expired: `ps.next_expiry < ${today}::date`,
    red: `ps.next_expiry >= ${today}::date AND ps.next_expiry <= ${today}::date + ${redDays}::int`,
    yellow: `ps.next_expiry > ${today}::date + ${redDays}::int AND ps.next_expiry <= ${today}::date + ${yellowDays}::int`,
  };
}
