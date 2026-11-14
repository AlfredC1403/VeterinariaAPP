// Semáforo de vencimiento por lote. Las fechas son aaaa-mm-dd locales.

const DAY_MS = 86_400_000;

export function daysBetween(fromIsoDate, toIsoDate) {
  const from = Date.UTC(...isoParts(fromIsoDate));
  const to = Date.UTC(...isoParts(toIsoDate));
  return Math.round((to - from) / DAY_MS);
}

function isoParts(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m - 1, d];
}

export function expiryStatus(expiresOn, today, { yellowDays, redDays }) {
  if (!expiresOn) return 'none';
  const days = daysBetween(today, expiresOn);
  if (days < 0) return 'expired';
  if (days <= redDays) return 'red';
  if (days <= yellowDays) return 'yellow';
  return 'green';
}

export const EXPIRY_LABELS = {
  expired: 'Vencido',
  red: 'Vence pronto',
  yellow: 'Por vencer',
  green: 'Vigente',
  none: 'Sin vencimiento',
};

// Texto de los días que faltan para vencer; negativo es que ya venció.
export function daysLeftText(days) {
  if (days === 0) return 'Vence hoy';
  if (days === 1) return 'Falta 1 día';
  if (days > 1) return `Faltan ${days} días`;
  if (days === -1) return 'Venció hace 1 día';
  return `Venció hace ${-days} días`;
}

// Opciones del filtro Estado de Vencimientos; los valores son los que acepta /api/batches/expiring.
export function expiryFilterOptions({ expiryRedDays, expiryYellowDays }) {
  const firstYellowDay = expiryRedDays + 1;
  return [
    { value: 'soon', label: `Vencidos y que vencen en ${expiryYellowDays} días o menos` },
    { value: 'expired', label: 'Vencidos' },
    { value: 'red', label: `Vencen en ${expiryRedDays} días o menos` },
    {
      value: 'yellow',
      label:
        firstYellowDay === expiryYellowDays
          ? `Vencen en ${expiryYellowDays} días`
          : `Vencen en ${firstYellowDay} a ${expiryYellowDays} días`,
    },
    { value: 'all', label: 'Todos los lotes con fecha' },
  ];
}
