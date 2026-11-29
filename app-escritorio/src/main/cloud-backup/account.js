import fs from 'node:fs';
import path from 'node:path';

const FILE = 'cuenta.bin';

// Datos de la cuenta de nube de esta computadora: cliente OAuth, permiso (refresh token), clave pública y carpetas.
// Se guardan cifrados con la protección de Windows (safeStorage de Electron); fuera de esta computadora no se abren.
// Sin esa protección no se guarda nada: nunca queda el permiso en claro en el disco (RD-37).
export function createAccountStore({ dir, protect, unprotect }) {
  const file = path.join(dir, FILE);
  return {
    load() {
      let bytes;
      try {
        bytes = fs.readFileSync(file);
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      return JSON.parse(unprotect(bytes));
    },
    save(account) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, protect(JSON.stringify(account)));
      fs.renameSync(`${file}.tmp`, file);
      return account;
    },
    update(changes) {
      const current = this.load();
      if (!current) throw new Error('No hay cuenta configurada');
      return this.save({ ...current, ...changes });
    },
  };
}

// safeStorage de Electron como protect/unprotect. En Linux sin llavero, Electron cifra con una clave fija: no sirve.
export function electronProtection(safeStorage) {
  if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text') return null;
  return {
    protect: (text) => safeStorage.encryptString(text),
    unprotect: (bytes) => safeStorage.decryptString(bytes),
  };
}
