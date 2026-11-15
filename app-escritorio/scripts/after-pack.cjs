const fs = require('node:fs');
const path = require('node:path');

// electronDist copia también la app de ejemplo de Electron, que el programa no usa.
exports.default = async function afterPack(context) {
  fs.rmSync(path.join(context.appOutDir, 'resources', 'default_app.asar'), { force: true });
};
