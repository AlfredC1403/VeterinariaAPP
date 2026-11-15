import { UserError } from '../errors.js';

export const USERNAME_PATTERN = /^[a-z0-9._-]{3,40}$/;
export const FULL_NAME_MAX = 80;
export const VISIBLE_ROLES = ['cajero', 'administrador'];

export function userFromRow(row) {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    active: row.active === 1,
    mustChangePassword: row.must_change_password === 1,
  };
}

export function normalizeUsername(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function checkUsername(value) {
  const username = normalizeUsername(value);
  if (!username) throw new UserError('Ingresar el usuario.', { field: 'username' });
  if (!USERNAME_PATTERN.test(username)) {
    throw new UserError('El usuario tiene que tener de 3 a 40 letras sin tilde, números, puntos o guiones, sin espacios.', {
      field: 'username',
    });
  }
  return username;
}

export function checkFullName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new UserError('Ingresar el nombre de la persona.', { field: 'fullName' });
  if (name.length > FULL_NAME_MAX) throw new UserError(`El nombre admite hasta ${FULL_NAME_MAX} caracteres.`, { field: 'fullName' });
  return name;
}
