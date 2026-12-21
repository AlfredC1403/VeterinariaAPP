import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow } from 'electron';
import { APP_ORIGIN, START_URL } from './security.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createMainWindow({ title }) {
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    // El mínimo cabe en una pantalla de 1366x768 con la escala de Windows al 150 %, con la barra de tareas a la vista.
    minWidth: 900,
    minHeight: 460,
    title,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, '..', 'preload', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  // La ventana nunca sale de la app ni abre otras ventanas.
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${APP_ORIGIN}/`)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadURL(START_URL);
  return win;
}
