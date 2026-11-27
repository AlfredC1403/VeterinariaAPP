// Reportes (propuesta 2.8 y plan, Fase 9): la lista, el periodo y el formato de cada celda. La pantalla y la descarga
// en PDF o Excel muestran los mismos datos con estas mismas funciones.
import { MONTHS, dateTextError, fromIso, toIso } from './calendar.js';
import {
  formatCount,
  formatDate,
  formatDateTime,
  formatDays,
  formatMoney,
  formatQuantityWithUnit,
  formatSignedMoney,
  formatTime,
} from './format.js';
import { formatRate } from './sales.js';
import { balanceText } from './credit.js';
import { differenceText } from './cash.js';

// periodic: se pide por día, mes o rango. Los que no lo son muestran cómo está todo al momento de abrirlos.
export const REPORTS = [
  {
    key: 'cierre-de-caja',
    group: 'Ventas y caja',
    title: 'Cierre de caja',
    description: 'Cada caja con lo vendido, los abonos, las devoluciones, las salidas, el efectivo esperado, el contado y la diferencia.',
    periodic: true,
  },
  {
    key: 'ventas',
    group: 'Ventas y caja',
    title: 'Ventas',
    description: 'Lo vendido de cada producto y de cada servicio, por separado, y las ventas anuladas.',
    periodic: true,
  },
  {
    key: 'ganancia',
    group: 'Ventas y caja',
    title: 'Ganancia',
    description: 'Lo vendido de cada producto menos lo que costó, con el costo del lote del que salió. Los servicios van aparte.',
    periodic: true,
  },
  {
    key: 'cuentas-por-cobrar',
    group: 'Ventas y caja',
    title: 'Cuentas por cobrar',
    description: 'El saldo de cada cliente con crédito al inicio y al final del periodo, sus compras a crédito y sus abonos.',
    periodic: true,
  },
  {
    key: 'descuentos-y-devoluciones',
    group: 'Ventas y caja',
    title: 'Descuentos y devoluciones',
    description: 'Los descuentos dados y quién los dio, las devoluciones y los servicios cobrados a otro precio.',
    periodic: true,
  },
  {
    key: 'salidas-de-caja',
    group: 'Ventas y caja',
    title: 'Salidas de caja',
    description: 'El efectivo que salió de la gaveta para gastos, con el monto, el motivo y quién lo registró.',
    periodic: true,
  },
  {
    key: 'inventario',
    group: 'Inventario',
    title: 'Inventario',
    description: 'La existencia de cada producto y lo que vale en mercadería, al costo de cada lote.',
    periodic: false,
  },
  {
    key: 'por-vencer',
    group: 'Inventario',
    title: 'Por vencer y vencidos',
    description: 'Los lotes vencidos y los que vencen pronto, con cuánto dinero representan.',
    periodic: false,
  },
  {
    key: 'por-acabarse',
    group: 'Inventario',
    title: 'Por acabarse',
    description: 'Los productos agotados o con la cantidad mínima o menos: lo que hay que pedir.',
    periodic: false,
  },
  {
    key: 'mas-vendidos',
    group: 'Inventario',
    title: 'Más vendidos y sin movimiento',
    description: 'Lo que más se vendió en el periodo y los productos que no se vendieron.',
    periodic: true,
  },
  {
    key: 'perdidas-y-ajustes',
    group: 'Inventario',
    title: 'Pérdidas y ajustes',
    description: 'Lo que se rebajó del inventario o se sumó por conteo, con su motivo y su valor al costo.',
    periodic: true,
  },
];

export const REPORT_GROUPS = ['Ventas y caja', 'Inventario'];
export const PERIOD_MODES = { day: 'Por día', month: 'Por mes', range: 'Rango de fechas' };
export const REPORT_MISSING = 'Ese reporte no existe. Volver a Reportes y elegir uno de la lista.';
export const RANGE_ORDER = 'La fecha final tiene que ser la misma o posterior a la de inicio.';
export const futureDay = (today) => `La fecha no puede ser posterior a hoy, ${today}. Elegir hoy o un día anterior.`;
export const futureMonth = (today) =>
  `El mes no puede ser posterior al actual. Seleccionar ${monthLabel(today.slice(0, 7))} o un mes anterior.`;

export const reportOf = (key) => REPORTS.find((r) => r.key === key) ?? null;
export const reportHelpKey = (key) => `reporte-${key}`;

const MONTH_TEXT = /^(\d{4})-(\d{2})$/;

// "noviembre de 2026".
export function monthLabel(month) {
  const m = MONTH_TEXT.exec(month ?? '');
  return m ? `${MONTHS[Number(m[2]) - 1]} de ${m[1]}` : '';
}

// Meses para elegir, del actual hacia atrás: los 5 años que guarda una sucursal (plan, sección 2).
export function monthOptions(today, count = 60) {
  const date = fromIso(today);
  const options = [];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - i, 1));
    const value = toIso(d).slice(0, 7);
    options.push({ value, label: monthLabel(value) });
  }
  return options;
}

function dateProblem(text, empty, today) {
  if (!text) return empty;
  return dateTextError(text) || (text > today ? futureDay(today) : '');
}

// Días locales que abarca el periodo pedido (RD-36), con su nombre. { ok: false, field, message } si falta algo o pide
// días después de today, el día local de hoy.
// period: { mode: 'day', date } | { mode: 'month', month: 'aaaa-mm' } | { mode: 'range', from, to }.
export function resolvePeriod(period, today) {
  const p = period && typeof period === 'object' ? period : {};
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  if (p.mode === 'day') {
    const date = text(p.date);
    const problem = dateProblem(date, 'Ingresar el día del reporte.', today);
    if (problem) return { ok: false, field: 'date', message: problem };
    return { ok: true, from: date, to: date, label: date };
  }
  if (p.mode === 'month') {
    const month = text(p.month);
    const m = MONTH_TEXT.exec(month);
    const first = m ? fromIso(`${month}-01`) : null;
    if (!first || dateTextError(`${month}-01`)) return { ok: false, field: 'month', message: 'Seleccionar el mes del reporte.' };
    if (month > today.slice(0, 7)) return { ok: false, field: 'month', message: futureMonth(today) };
    const last = toIso(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)));
    return { ok: true, from: `${month}-01`, to: last, label: `${monthLabel(month)} (${month}-01 a ${last})` };
  }
  if (p.mode === 'range') {
    const from = text(p.from);
    const to = text(p.to);
    const fromProblem = dateProblem(from, 'Ingresar el primer día del rango.', today);
    if (fromProblem) return { ok: false, field: 'from', message: fromProblem };
    const toProblem = dateProblem(to, 'Ingresar el último día del rango.', today);
    if (toProblem) return { ok: false, field: 'to', message: toProblem };
    if (to < from) return { ok: false, field: 'to', message: RANGE_ORDER };
    return { ok: true, from, to, label: from === to ? from : `${from} a ${to}` };
  }
  return { ok: false, field: 'mode', message: 'Elegir si el reporte es por día, por mes o por un rango de fechas.' };
}

// Valor al costo de una cantidad de un lote: cantidad × costo / factor, redondeado al centavo, la mitad hacia afuera
// de 0. El mismo cálculo que el costo de una venta (RD-26).
export function lotCost(qtyMilli, unitCostCents, factorMilli) {
  const qty = BigInt(Math.abs(qtyMilli));
  const factor = BigInt(factorMilli);
  const cents = Number((qty * BigInt(unitCostCents) * 2n + factor) / (factor * 2n));
  return qtyMilli < 0 ? -cents : cents;
}

// "Vencido hace 3 días", "Vence hoy", "Vence en 12 días".
export function daysLeftText(days) {
  if (days === null || days === undefined) return '';
  if (days < 0) return `Vencido hace ${formatDays(-days)}`;
  if (days === 0) return 'Vence hoy';
  return `Vence en ${formatDays(days)}`;
}

// Texto de una celda según el tipo de su columna. unitKey nombra el campo de la fila con la unidad de una cantidad, y
// empty, el texto de una celda sin valor.
export function formatCell(column, row) {
  const value = row[column.key];
  if (value === null || value === undefined || value === '') return column.empty ?? '';
  switch (column.type) {
    case 'money':
      return formatMoney(value);
    case 'signedMoney':
      return formatSignedMoney(value);
    case 'balance':
      return balanceText(value);
    case 'difference':
      return differenceText(value);
    case 'quantity':
      return formatQuantityWithUnit(value, column.unitKey ? row[column.unitKey] : null);
    case 'count':
      return formatCount(value);
    case 'date':
      return formatDate(value);
    case 'datetime':
      return formatDateTime(value);
    case 'time':
      return formatTime(value);
    case 'rate':
      return formatRate(value);
    case 'daysLeft':
      return daysLeftText(value);
    default:
      return String(value);
  }
}

export const MONEY_TYPES = new Set(['money', 'signedMoney', 'balance', 'difference']);
export const NUMERIC_TYPES = new Set([...MONEY_TYPES, 'quantity', 'count']);
