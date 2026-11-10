import { can } from '../../public/js/shared/permissions.js';

export { PERMISSIONS, can } from '../../public/js/shared/permissions.js';

// Sucursal sobre la que actúa la petición: el cajero siempre la suya; el
// administrador y el superadmin la que pidan.
export function resolveBranch(user, requestedBranchId) {
  if (can(user, 'branches.all')) return requestedBranchId || null;
  return user.branchId;
}
