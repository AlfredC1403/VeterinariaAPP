import { idleMinutesFrom } from '../../src/main/auth/sessions.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { backupDir, cloudDir, databasePath, hasDataDirOverride, resolveDataDir } from '../../src/main/paths.js';

test('la carpeta de datos va dentro de la carpeta del usuario, no junto al programa', () => {
  assert.equal(resolveDataDir({ env: {}, userDataDir: '/u/app' }), path.join('/u/app', 'datos'));
});

test('VETCASTRO_DATA_DIR cambia la carpeta de datos y se ignora si está en blanco', () => {
  assert.equal(resolveDataDir({ env: { VETCASTRO_DATA_DIR: '/tmp/x' }, userDataDir: '/u' }), path.resolve('/tmp/x'));
  assert.equal(resolveDataDir({ env: { VETCASTRO_DATA_DIR: '  ' }, userDataDir: '/u' }), path.join('/u', 'datos'));
});

test('sin carpeta del usuario no adivina una ruta', () => {
  assert.throws(() => resolveDataDir({ env: {} }));
});

test('la base es un solo archivo en la carpeta de datos', () => {
  assert.equal(databasePath('/d'), path.join('/d', 'veterinaria.db'));
});

test('solo una VETCASTRO_DATA_DIR con texto cuenta como carpeta propia', () => {
  assert.equal(hasDataDirOverride({ VETCASTRO_DATA_DIR: '/x' }), true);
  assert.equal(hasDataDirOverride({ VETCASTRO_DATA_DIR: ' ' }), false);
  assert.equal(hasDataDirOverride({}), false);
});

test('las copias van en una carpeta junto a la de datos, no dentro', () => {
  assert.equal(backupDir(path.join('/u', 'app', 'datos'), {}), path.join('/u', 'app', 'copias'));
});

test('con VETCASTRO_DATA_DIR las copias van en una carpeta propia y no tocan las de la base real', () => {
  const env = { VETCASTRO_DATA_DIR: '/u/app/prueba' };
  assert.equal(backupDir(path.join('/u', 'app', 'prueba'), env), path.join('/u', 'app', 'copias-prueba'));
  // Aunque la carpeta de datos de prueba se llame igual que la real, sus copias no caen en copias.
  assert.equal(backupDir(path.join('/u', 'app', 'datos'), env), path.join('/u', 'app', 'copias-datos'));
});

test('la inactividad es de 15 minutos salvo que las pruebas pidan otra válida', () => {
  assert.equal(idleMinutesFrom({}), 15);
  assert.equal(idleMinutesFrom({ VETCASTRO_IDLE_MINUTES: '0.1' }), 0.1);
  for (const bad of ['', '0', '-3', 'abc', 'Infinity']) assert.equal(idleMinutesFrom({ VETCASTRO_IDLE_MINUTES: bad }), 15, bad);
});

test('la cola del respaldo externo va junto a la carpeta de datos, aparte con VETCASTRO_DATA_DIR', () => {
  assert.equal(cloudDir(path.join('/u', 'app', 'datos'), {}), path.join('/u', 'app', 'respaldo-externo'));
  const env = { VETCASTRO_DATA_DIR: '/u/app/prueba' };
  assert.equal(cloudDir(path.join('/u', 'app', 'prueba'), env), path.join('/u', 'app', 'respaldo-externo-prueba'));
});
