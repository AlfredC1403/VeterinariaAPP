// Proceso que corre una operación y se congela en el punto pedido, para que la prueba lo mate como un corte de luz.
// Los puntos son cada sentencia SQL, el final de cada escritura ("escrito:"), el fin de cada transacción, el cierre de
// la base y los pasos con archivos ("archivo:"). Con el punto 0 la operación termina y escribe la lista de puntos.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runOperation } from './power-cut-ops.js';

const [dir, operationFile, stopArg] = process.argv.slice(2);
const stopAt = Number(stopArg);
const points = [];

function point(label) {
  points.push(label);
  if (points.length !== stopAt) return;
  fs.writeSync(1, 'congelado\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}

const sqlLabel = (sql) => sql.replace(/\s+/g, ' ').trim().slice(0, 60);

const { prepare, exec, transaction, backup, close } = Database.prototype;
Database.prototype.prepare = function (sql, ...rest) {
  const statement = prepare.call(this, sql, ...rest);
  for (const name of ['run', 'get', 'all', 'iterate']) {
    const method = statement[name];
    statement[name] = (...args) => {
      point(sqlLabel(sql));
      const result = method.apply(statement, args);
      if (name === 'run') point(`escrito: ${sqlLabel(sql)}`);
      return result;
    };
  }
  return statement;
};
Database.prototype.exec = function (sql) {
  point(sqlLabel(sql));
  const result = exec.call(this, sql);
  point(`escrito: ${sqlLabel(sql)}`);
  return result;
};
Database.prototype.close = function () {
  point('antes de cerrar la base');
  return close.call(this);
};
// Cada variante conserva .deferred, .immediate y .exclusive, como en better-sqlite3: openDatabase usa .immediate.
Database.prototype.transaction = function (fn) {
  const run = transaction.call(this, function (...args) {
    const result = fn.apply(this, args);
    point('fin de la transacción');
    return result;
  });
  const after =
    (variant) =>
    (...args) => {
      const result = variant(...args);
      point('después de la transacción');
      return result;
    };
  const variants = { default: after(run), deferred: after(run.deferred), immediate: after(run.immediate), exclusive: after(run.exclusive) };
  for (const variant of Object.values(variants)) Object.assign(variant, variants);
  return variants.default;
};
// De a 20 páginas, para poder cortar con la copia a medias.
Database.prototype.backup = async function (file, options = {}) {
  point('archivo: antes de copiar la base');
  const result = await backup.call(this, file, {
    ...options,
    progress: () => {
      point('archivo: copiando la base');
      return 20;
    },
  });
  point('archivo: base copiada');
  return result;
};

for (const name of ['renameSync', 'utimesSync', 'fsyncSync']) {
  const original = fs[name];
  fs[name] = (...args) => {
    point(`archivo: fs.${name} ${typeof args[0] === 'string' ? path.basename(args[0]) : ''}`);
    return original(...args);
  };
}
const { rmSync } = fs;
fs.rmSync = (target, ...rest) => {
  if (fs.existsSync(target)) point(`archivo: fs.rmSync ${path.basename(target)}`);
  return rmSync(target, ...rest);
};
for (const name of ['writeFile', 'appendFile']) {
  const original = fs.promises[name];
  fs.promises[name] = (target, ...rest) => {
    point(`archivo: fs.promises.${name} ${path.basename(target)}`);
    return original(target, ...rest);
  };
}

await runOperation(dir, JSON.parse(fs.readFileSync(operationFile, 'utf8')));
fs.writeSync(1, `${JSON.stringify(points)}\n`);
