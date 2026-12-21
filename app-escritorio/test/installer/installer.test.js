import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { _electron as electron } from 'playwright';
import { APP_DIR, electronEnv as envFor, heading, PASSWORDS } from '../e2e/helpers.js';
import { PRE_UPDATE_FILE } from '../../src/main/backup.js';

// Corre solo en el CI de Windows, después de `npm run dist` (ver .github/workflows/app-escritorio.yml). Instala de
// verdad en la cuenta del usuario del CI: la versión anterior entregada (0.11.0, 13 migraciones), la actualiza con el
// instalador nuevo, prueba que no deja volver a una versión vieja, desinstala, y fuerza una migración que falla para
// ver que vuelve a dejar la versión anterior funcionando.
const PREVIOUS_COMMIT = 'f2b18d9b219ca1cd7a483e20e7f09e1d04b3c050';
const PREVIOUS_VERSION = '0.11.0';
const PREVIOUS_MIGRATIONS = 13;
const VERSION = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version;
const NEW_INSTALLER = path.join(APP_DIR, 'dist', `veterinaria-castro-${VERSION}-instalador.exe`);
const EXIT = { downgrade: 5, rolledBack: 7 };

function powershell(command) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' }).trim();
}

// Lo que Windows tiene anotado de la instalación, en Agregar o quitar programas.
function installed() {
  const out = powershell(
    // En una computadora limpia la clave Uninstall no existe: PowerShell terminaría con error aunque no haya nada.
    "$e = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | " +
      "Where-Object { $_.DisplayName -like 'Veterinaria Castro*' }; " +
      'if ($e) { $e | Select-Object DisplayVersion, UninstallString | ConvertTo-Json }; exit 0',
  );
  if (!out) return null;
  const entry = JSON.parse(out);
  const uninstaller = /"([^"]+)"/.exec(entry.UninstallString)[1];
  return { version: entry.DisplayVersion, uninstaller, dir: path.dirname(uninstaller) };
}

const exeOf = (info) => path.join(info.dir, 'Veterinaria Castro.exe');

function run(file, args, env) {
  const result = spawnSync(file, args, { env, timeout: 10 * 60_000 });
  if (result.error) throw result.error;
  return result.status;
}

function migrationCount(file) {
  const db = new Database(file, { readonly: true });
  try {
    return db.prepare('SELECT count(*) FROM schema_migrations').pluck().get();
  } finally {
    db.close();
  }
}

// Arma el instalador de la versión anterior desde su commit, con los mismos node_modules (mismas dependencias).
function previousBuild(root) {
  const worktree = path.join(root, 'anterior');
  const appDir = path.join(worktree, 'app-escritorio');
  const modules = path.join(appDir, 'node_modules');
  return {
    installer: path.join(appDir, 'dist', `veterinaria-castro-${PREVIOUS_VERSION}-instalador.exe`),
    build() {
      execFileSync('git', ['worktree', 'add', '--detach', worktree, PREVIOUS_COMMIT], { cwd: APP_DIR, stdio: 'inherit' });
      fs.symlinkSync(path.join(APP_DIR, 'node_modules'), modules, 'junction');
      execFileSync('npx', ['electron-builder', '--win', '--x64', '--publish', 'never'], { cwd: appDir, stdio: 'inherit', shell: true });
    },
    // La junction se quita antes: si no, borrar el worktree borraría también los node_modules del proyecto.
    remove() {
      if (fs.lstatSync(modules, { throwIfNoEntry: false })) fs.unlinkSync(modules);
      if (fs.existsSync(worktree)) execFileSync('git', ['worktree', 'remove', '--force', worktree], { cwd: APP_DIR });
    },
  };
}

// Desinstala sin copiarse a otra carpeta (_?=), para que el código de salida sea el del desinstalador.
const uninstall = (info, dataDir) => run(info.uninstaller, ['/S', `_?=${info.dir}`], envFor(dataDir));

// El mismo programa con una versión más vieja que la instalada, para probar que el instalador no la deja pasar.
function buildOlderInstaller() {
  const out = path.join(APP_DIR, 'dist-version-vieja');
  execFileSync(
    'npx',
    ['electron-builder', '--win', '--x64', '--publish', 'never', '-c.extraMetadata.version=0.99.0', `-c.directories.output=${out}`],
    { cwd: APP_DIR, stdio: 'inherit', shell: true },
  );
  return path.join(out, 'veterinaria-castro-0.99.0-instalador.exe');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function runAsync(file, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill(), 10 * 60_000);
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

// Mientras el instalador actualiza, deja ocupada la carpeta del programa nuevo con un proceso sin fin, como un hijo de
// Electron que sigue vivo después de --actualizar. Solo arranca con todos los archivos nuevos copiados.
async function holdNewProgram(dir, installing) {
  const unpacked = path.join(APP_DIR, 'dist', 'win-unpacked');
  const files = fs.readdirSync(unpacked).filter((name) => fs.statSync(path.join(unpacked, name)).isFile());
  // app.asar cambia de tamaño entre versiones: no arranca en la 0.11.0 restaurada, que tiene los mismos .exe y .dll.
  files.push(path.join('resources', 'app.asar'));
  const sizeOf = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size;
  const exe = path.join(dir, 'Veterinaria Castro.exe');
  while (sizeOf(exe) !== undefined) {
    if (installing.done) return null;
    await sleep(20);
  }
  for (let attempts = 0; attempts < 20 && !installing.done; ) {
    await sleep(20);
    if (installing.done) break;
    if (!files.every((name) => sizeOf(path.join(dir, name)) === sizeOf(path.join(unpacked, name)))) continue;
    attempts += 1;
    const holder = spawn(exe, ['-e', 'setInterval(() => {}, 60_000)'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'ignore',
    });
    const exited = new Promise((resolve) => {
      holder.on('error', () => resolve(true));
      holder.on('exit', () => resolve(true));
    });
    if (!(await Promise.race([exited, sleep(500).then(() => false)]))) return { holder, exited };
  }
  return null;
}

async function openApp(exe, dataDir) {
  const app = await electron.launch({ executablePath: exe, args: [], env: envFor(dataDir) });
  const page = await app.firstWindow();
  await page.waitForSelector('main h1');
  return { app, page };
}

test(
  'instalar la versión anterior, actualizar con el programa abierto, no volver atrás, desinstalar y volver a la anterior si la base no se actualiza',
  { timeout: 40 * 60_000 },
  async (t) => {
    assert.equal(process.platform, 'win32', 'esta prueba instala de verdad y solo corre en Windows');
    assert.ok(fs.existsSync(NEW_INSTALLER), `Falta ${NEW_INSTALLER}: correr antes npm run dist`);
    assert.equal(installed(), null, 'la computadora de la prueba no debe tener el programa instalado');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-instalador-'));
    const dataDir = path.join(root, 'datos');
    const copies = path.join(root, 'copias-datos');
    const previous = previousBuild(root);
    let held = null;
    t.after(() => {
      held?.holder.kill();
      const info = installed();
      if (info) uninstall(info, dataDir);
      previous.remove();
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    });
    previous.build();

    // 1. La versión anterior, instalada y preparada como en una sucursal.
    assert.equal(run(previous.installer, ['/S'], envFor(dataDir)), 0);
    let info = installed();
    assert.equal(info.version, PREVIOUS_VERSION);
    let { app, page } = await openApp(exeOf(info), dataDir);
    await heading(page, 'Preparar esta computadora');
    await page.getByLabel('Nombre de la sucursal').fill('Principal');
    await page.getByLabel('Usuario del superadmin').fill('moises');
    await page.getByLabel('Clave del superadmin', { exact: true }).fill(PASSWORDS.moises);
    await page.getByLabel('Repetir la clave del superadmin').fill(PASSWORDS.moises);
    await page.getByLabel('Clave inicial del administrador').fill(PASSWORDS.administrador);
    await page.getByLabel('Clave inicial del cajero').fill(PASSWORDS.cajero);
    await page.getByRole('button', { name: 'Preparar' }).click();
    await heading(page, 'Iniciar sesión');
    const database = path.join(dataDir, 'veterinaria.db');
    assert.equal(migrationCount(database), PREVIOUS_MIGRATIONS);

    // 2. Actualizar con el programa abierto: el instalador lo cierra, copia la base y aplica las migraciones nuevas.
    assert.equal(run(NEW_INSTALLER, ['/S'], envFor(dataDir)), 0);
    await app.close().catch(() => {});
    info = installed();
    assert.equal(info.version, VERSION);
    const latest = fs.readdirSync(path.join(APP_DIR, 'src', 'main', 'db', 'migrations')).filter((f) => f.endsWith('.sql')).length;
    assert.equal(migrationCount(database), latest);
    assert.equal(migrationCount(path.join(copies, PRE_UPDATE_FILE)), PREVIOUS_MIGRATIONS);
    const desktop = powershell("[Environment]::GetFolderPath('Desktop')");
    assert.ok(fs.existsSync(path.join(desktop, 'Veterinaria Castro.lnk')), 'acceso directo en el escritorio');
    ({ app, page } = await openApp(exeOf(info), dataDir));
    await page.locator('.login-version', { hasText: `Versión ${VERSION}` }).waitFor();
    await page.getByLabel('Usuario', { exact: true }).fill('moises');
    await page.getByLabel('Clave', { exact: true }).fill(PASSWORDS.moises);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.waitForFunction(() => !document.querySelector('.login'));
    await app.close();

    // 3. Un instalador más viejo que lo instalado no cambia nada (el bloqueo empieza con esta versión).
    assert.equal(run(buildOlderInstaller(), ['/S'], envFor(dataDir)), EXIT.downgrade);
    assert.equal(installed().version, VERSION);
    assert.equal(migrationCount(database), latest);

    // 4. Desinstalar quita el programa y deja los datos.
    assert.equal(uninstall(info, dataDir), 0);
    assert.equal(installed(), null);
    assert.equal(fs.existsSync(exeOf(info)), false);
    assert.equal(migrationCount(database), latest);

    // 5. Una migración que falla: la base de otra sucursal ya tiene la columna que agrega la 014. El instalador nuevo
    // vuelve a dejar la 0.11.0, que abre con la base como estaba.
    const otherData = path.join(root, 'datos2');
    assert.equal(run(previous.installer, ['/S'], envFor(otherData)), 0);
    info = installed();
    ({ app, page } = await openApp(exeOf(info), otherData));
    await heading(page, 'Preparar esta computadora');
    await app.close();
    const other = path.join(otherData, 'veterinaria.db');
    const db = new Database(other);
    db.exec('ALTER TABLE branch_settings ADD COLUMN test_mode INTEGER');
    db.close();
    // Con un proceso vivo en la carpeta del programa nuevo, el instalador lo cierra para poder volver a la anterior.
    const installing = { done: false };
    const holding = holdNewProgram(info.dir, installing);
    let installerExit;
    try {
      installerExit = await runAsync(NEW_INSTALLER, ['/S'], envFor(otherData));
    } finally {
      installing.done = true;
      held = await holding;
    }
    assert.ok(held, 'el proceso que ocupa la carpeta del programa alcanzó a arrancar');
    const closed = await Promise.race([held.exited, sleep(1000).then(() => false)]);
    held.holder.kill();
    assert.equal(closed, true, 'el instalador cerró ese proceso');
    assert.equal(installerExit, EXIT.rolledBack);
    info = installed();
    assert.equal(info.version, PREVIOUS_VERSION);
    assert.ok(fs.existsSync(info.uninstaller), 'el desinstalador de la versión anterior volvió con ella');
    assert.equal(migrationCount(other), PREVIOUS_MIGRATIONS);
    assert.ok(fs.existsSync(path.join(root, 'copias-datos2', PRE_UPDATE_FILE)));
    ({ app, page } = await openApp(exeOf(info), otherData));
    await heading(page, 'Preparar esta computadora');
    await app.close();
    assert.equal(uninstall(info, otherData), 0);
    assert.equal(installed(), null);
  },
);
