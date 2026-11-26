// Clientes con crédito y abonos: límites y avisos, los mismos en la pantalla y en la capa de datos (RD-32).
import { cleanText } from './items.js';
import { formatMoney } from './format.js';
import { normalizeText } from './text.js';

export const CUSTOMER_NAME_MAX = 80;
export const IDENTITY_MAX = 20;
export const PHONE_MAX = 20;
export const CUSTOMER_SEARCH = {
  maxlength: CUSTOMER_NAME_MAX,
  'aria-label': 'Buscar por nombre o identidad',
  placeholder: 'Nombre o identidad',
};
// Código del error cuando la venta pasa el límite: la pantalla pregunta y vuelve a mandar con overLimitAccepted.
export const CREDIT_OVER_LIMIT = 'credit_over_limit';
export const CUSTOMER_NOT_FOUND = 'customer_not_found';
export const DUPLICATE_IDENTITY = 'Ya hay un cliente con ese número de identidad. Buscarlo en Clientes, también entre los desactivados.';
export const PAYMENT_REPEATED = 'Este abono ya se registró con otros datos. Volver a abrir el cliente para ver su saldo.';
export const NOTHING_OWED = 'Este cliente no tiene saldo pendiente: no hay nada que abonar.';
export const PAYMENT_ALREADY_VOIDED = 'Este abono ya está anulado. Volver a abrir el cliente para ver su saldo.';
export const NOTHING_ON_CREDIT = 'Lo pagado cubre todo el total y no queda nada a crédito. Quitar Vender a crédito o bajar lo pagado.';
export const ZERO_LIMIT = 'El límite de crédito tiene que ser mayor que 0.';
export const OWING_OPTIONS = [
  { value: 'all', label: 'Con y sin saldo' },
  { value: 'owing', label: 'Con saldo pendiente' },
];

// Lo que mueve el saldo de un cliente, como se ve en su historial.
export const MOVEMENT_LABELS = {
  credit_sale: 'Compra a crédito',
  sale_void: 'Venta anulada',
  sale_return: 'Devolución',
  payment: 'Abono',
  payment_void: 'Abono anulado',
};

// "0801-1990-12345" y "0801199012345" son la misma identidad.
export const identityKey = (text) => normalizeText(cleanText(text)).replace(/[\s-]/g, '').toUpperCase();
export const customerKey = (text) => normalizeText(cleanText(text));

export function customerNameProblem(value) {
  const name = cleanText(value);
  if (!name) return 'Ingresar el nombre del cliente.';
  if ([...name].length > CUSTOMER_NAME_MAX) return `El nombre admite hasta ${CUSTOMER_NAME_MAX} caracteres.`;
  return '';
}

// La identidad es opcional: números, letras y guiones, como el DNI 0801-1990-12345 o un pasaporte.
export function identityProblem(value) {
  const text = cleanText(value);
  if (!text) return '';
  if (text.length > IDENTITY_MAX) return `La identidad admite hasta ${IDENTITY_MAX} caracteres.`;
  if (!/^[0-9A-Za-z -]+$/.test(text) || !identityKey(text)) {
    return 'La identidad lleva solo números, letras y guiones, por ejemplo 0801-1990-12345.';
  }
  return '';
}

export function phoneProblem(value) {
  const text = cleanText(value);
  if (!text) return '';
  if (text.length > PHONE_MAX) return `El teléfono admite hasta ${PHONE_MAX} caracteres.`;
  if (!/^\+?[0-9 -]+$/.test(text) || !/\d/.test(text)) return 'El teléfono lleva solo números, espacios y guiones, por ejemplo 9876-5432.';
  return '';
}

export function overLimitMessage({ name, balanceCents, creditCents, limitCents }) {
  return `Con esta venta, ${name} quedaría debiendo ${formatMoney(balanceCents + creditCents)} y su límite es ${formatMoney(limitCents)}.`;
}

export const inactiveCustomerMessage = (name) =>
  `El cliente ${name} está desactivado y ya no compra a crédito. Activarlo en Clientes con crédito o elegir otro cliente.`;

export const paymentCode = (prefix, number) => `${prefix}-A-${String(number).padStart(6, '0')}`;

// Saldo en palabras: lo que debe, o a favor si una anulación lo dejó por debajo de 0.
export function balanceText(cents) {
  if (cents < 0) return `${formatMoney(-cents)} a favor`;
  return formatMoney(cents);
}

// El saldo con su verbo, para una línea suelta como la de la búsqueda: "Debe L 700.00" o "L 50.00 a favor".
export const owesText = (cents) => (cents < 0 ? balanceText(cents) : `Debe ${formatMoney(cents)}`);
