// Reglas de la clave, iguales en la pantalla y en la capa de datos.
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

// Mensaje que dice cómo corregir la clave, o '' si sirve.
export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length === 0) return 'Ingresar la clave.';
  if (!password.trim()) return 'La clave tiene que tener letras, números o signos, no solo espacios.';
  if (password.length < PASSWORD_MIN) return `La clave tiene que tener al menos ${PASSWORD_MIN} caracteres.`;
  if (password.length > PASSWORD_MAX) return `La clave admite hasta ${PASSWORD_MAX} caracteres.`;
  return '';
}
