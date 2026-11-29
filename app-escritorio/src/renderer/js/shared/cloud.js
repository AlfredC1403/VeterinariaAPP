// Mensajes de la pantalla del respaldo externo. Solo la ve el superadmin.
export const CLOUD_CLIENT_ID_MISSING = 'Ingresar el ID del cliente de Google.';
export const CLOUD_CLIENT_SECRET_MISSING = 'Ingresar el secreto del cliente de Google.';
export const CLOUD_KEY_INVALID =
  'Pegar la clave pública completa, desde la línea BEGIN PUBLIC KEY hasta END PUBLIC KEY. Tiene que ser RSA de 3072 bits o más.';
export const CLOUD_RATE_INVALID = 'Ingresar el límite en KB por segundo, sin decimales.';
export const CLOUD_RATE_MIN = 'El límite tiene que ser de al menos 10 KB por segundo.';
export const CLOUD_RATE_MAX = 'El límite admite hasta 10000 KB por segundo.';
export const CLOUD_NO_PROTECTION = 'Esta computadora no puede cifrar el permiso de la cuenta, así que no se guardó nada.';
export const CLOUD_AUTH_FAILED = 'Google no dio el permiso. Revisar el ID y el secreto del cliente, y aceptar el permiso en el navegador.';
