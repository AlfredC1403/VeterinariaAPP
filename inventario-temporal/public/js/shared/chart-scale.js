// Cálculos de las gráficas de Reportes, sin DOM para poder probarlos solos.

// Marcas del eje desde 0 hasta cubrir `max`, separadas por 1, 2 o 5 por una potencia de 10 para que
// sean números redondos. Los valores son enteros (centavos o conteos), así que el paso mínimo es 1.
export function niceTicks(max, count = 4) {
  if (!(max > 0)) return [0];
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough),
  );
  const ticks = [0];
  while (ticks.at(-1) < max) ticks.push(ticks.at(-1) + step);
  return ticks;
}

// Cuántas columnas se saltan entre una fecha del eje y la siguiente para que no se encimen.
export function labelStep(count, maxLabels) {
  return Math.max(1, Math.ceil(count / Math.max(1, maxLabels)));
}

// Una gráfica de barras con más de `max` filas junta las últimas en una sola. `rows` ya viene ordenada
// de mayor a menor; `restLabel(n)` nombra la fila que junta n filas.
export function foldTail(rows, restLabel, max = 8) {
  if (rows.length <= max) return rows;
  const rest = rows.slice(max - 1);
  return [...rows.slice(0, max - 1), { label: restLabel(rest.length), value: rest.reduce((sum, r) => sum + r.value, 0) }];
}
