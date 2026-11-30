// Mensajes de la pantalla del respaldo externo. Solo la ve el superadmin.
import { wholeNumber } from './branch-settings.js';

export const CLOUD_CLIENT_ID_MISSING = 'Ingresar el ID del cliente de Google.';
export const CLOUD_CLIENT_SECRET_MISSING = 'Ingresar el secreto del cliente de Google.';
export const CLOUD_KEY_INVALID =
  'Pegar la clave pública completa, desde la línea BEGIN PUBLIC KEY hasta END PUBLIC KEY. Tiene que ser RSA de 3072 bits o más.';
export const CLOUD_RATE_INVALID = 'Ingresar el límite en KB por segundo, sin decimales.';
export const CLOUD_RATE_SEPARATOR = 'Escribir el límite sin separador de miles, por ejemplo 1000.';
export const CLOUD_RATE_MIN = 'El límite tiene que ser de al menos 10 KB por segundo.';
export const CLOUD_RATE_MAX = 'El límite admite hasta 10000 KB por segundo.';
export const CLOUD_NO_PROTECTION = 'Esta computadora no puede cifrar el permiso de la cuenta, así que no se guardó nada.';
export const CLOUD_AUTH_FAILED = 'Google no dio el permiso. Revisar el ID y el secreto del cliente, y aceptar el permiso en el navegador.';
export const CLOUD_AUTH_OFFLINE = 'No hay conexión con Google. Revisar el internet de esta computadora y volver a conectar.';
export const CLOUD_CONNECT_CANCELLED = 'Se dejó de esperar el permiso. La cuenta guardada sigue igual.';
export const CLOUD_CONNECTED_BASE = 'Cuenta conectada. Lo siguiente que se sube es una copia base completa.';
export const CLOUD_CONNECTED_QUEUE = 'Cuenta conectada. La subida sigue con los archivos pendientes.';

// Qué pasó y qué hacer, por tipo de problema. El detalle técnico queda solo en el log.
export const CLOUD_PROBLEMS = {
  network: 'No hubo conexión con Google Drive. Se vuelve a intentar solo; si sigue igual, revisar el internet de la sucursal.',
  server: 'Google Drive no respondió bien. Se vuelve a intentar solo en unos minutos.',
  auth: 'Google Drive ya no acepta el permiso de esta computadora. Hacer clic en Cambiar la cuenta y conectar otra vez.',
  quota: 'La cuenta de Google Drive está llena. Liberar espacio o vaciar la papelera de Drive; se vuelve a intentar cada 6 horas.',
  'missing-folder':
    'La carpeta de la sucursal ya no estaba en Google Drive. Se crea otra y se sube una copia base nueva; no hace falta hacer nada.',
  'session-expired': 'Google Drive no dejó retomar una subida cortada. El archivo se vuelve a subir desde el principio.',
  account: 'La cuenta guardada en esta computadora no se pudo leer. Hacer clic en Conectar la cuenta y conectar otra vez.',
  unexpected:
    'Falló algo inesperado al armar o subir los archivos. Se vuelve a intentar solo; si se repite, el detalle está en el log interno, en las líneas de respaldo nube.',
};

export function cloudProblemText(kind) {
  return CLOUD_PROBLEMS[kind] ?? CLOUD_PROBLEMS.unexpected;
}

export const CLOUD_RATE_MIN_KBPS = 10;
export const CLOUD_RATE_MAX_KBPS = 10000;

// Aviso del campo del límite de velocidad, o '' si está bien. "1,000" no pasa como decimal: dice que va sin separador.
export function cloudRateProblem(text) {
  if (/^\s*\d{1,3}([,.]\d{3})+\s*$/.test(String(text ?? ''))) return CLOUD_RATE_SEPARATOR;
  const value = wholeNumber(text);
  if (Number.isNaN(value)) return CLOUD_RATE_INVALID;
  if (value < CLOUD_RATE_MIN_KBPS) return CLOUD_RATE_MIN;
  if (value > CLOUD_RATE_MAX_KBPS) return CLOUD_RATE_MAX;
  return '';
}
