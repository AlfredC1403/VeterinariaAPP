const { contextBridge, ipcRenderer } = require('electron');

// La pantalla no tiene acceso a Node: solo puede pedir funciones con nombre al proceso principal.
contextBridge.exposeInMainWorld('api', {
  call: (name, args) => ipcRenderer.invoke('api', name, args),
});
