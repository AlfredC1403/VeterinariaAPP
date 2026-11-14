import { notifySessionExpired } from '../api.js';
import { h } from '../ui/dom.js';
import { toast } from '../ui/toast.js';
import { session } from '../state.js';

// Baja un CSV de la sucursal actual con los filtros de la pantalla; un filtro vacío no se manda.
export async function downloadCsv(path, filename, query = {}) {
  const params = new URLSearchParams({ branchId: session.branchId });
  for (const [key, value] of Object.entries(query)) if (value !== null && value !== undefined && value !== '') params.set(key, value);
  try {
    const response = await fetch(`${path}?${params}`, { credentials: 'same-origin' });
    if (response.status === 401) return notifySessionExpired();
    if (!response.ok) {
      toast('El servidor no pudo preparar el archivo. Volver a intentar en unos minutos.', { type: 'error' });
      return;
    }
    const blob = await response.blob();
    const link = h('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    toast('Archivo descargado.');
  } catch {
    toast('No se pudo descargar el archivo. Revisar la conexión y volver a intentar.', { type: 'error' });
  }
}
