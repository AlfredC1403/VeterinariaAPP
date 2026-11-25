import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/auto-update.sh', import.meta.url));

// Comandos falsos: anotan cada llamada en calls.log. sudo ejecuta el comando sin cambiar de usuario,
// curl devuelve el código de HEALTH_CODE y systemctl falla en el respaldo si BACKUP_FAILS=1.
const STUBS = {
  sudo: `#!/usr/bin/env bash
while [ "$1" != "--" ]; do shift; done; shift; exec "$@"`,
  systemctl: `#!/usr/bin/env bash
echo "systemctl $*" >> "$CALLS"
if [ "$1 $2" = "start inventario-backup" ] && [ "\${BACKUP_FAILS:-0}" = 1 ]; then exit 1; fi`,
  npm: `#!/usr/bin/env bash
echo "npm $*" >> "$CALLS"`,
  curl: `#!/usr/bin/env bash
echo "curl" >> "$CALLS"; printf '%s' "\${HEALTH_CODE:-401}"`,
  sleep: '#!/usr/bin/env bash\ntrue',
};

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'auto-update-'));
  const bin = join(root, 'bin');
  await mkdir(bin);
  for (const [name, body] of Object.entries(STUBS)) {
    await writeFile(join(bin, name), body);
    await chmod(join(bin, name), 0o755);
  }
  const work = join(root, 'work');
  await mkdir(join(work, 'inventario-temporal', 'deploy'), { recursive: true });
  git(root, 'init', '--quiet', '--bare', '--initial-branch=main', join(root, 'remote.git'));
  git(root, 'init', '--quiet', '--initial-branch=main', work);
  git(work, 'config', 'user.email', 'prueba@example.com');
  git(work, 'config', 'user.name', 'Prueba');
  await writeFile(join(work, 'inventario-temporal', 'app.js'), 'v1\n');
  await writeFile(join(work, 'inventario-temporal', 'package-lock.json'), '{}\n');
  await writeFile(join(work, 'inventario-temporal', 'deploy', 'inventario.service'), 'v1\n');
  await writeFile(join(work, 'inventario-temporal', 'deploy', 'inventario-update.timer'), 'v1\n');
  git(work, 'add', '.');
  git(work, 'commit', '--quiet', '-m', 'v1');
  git(work, 'remote', 'add', 'origin', join(root, 'remote.git'));
  git(work, 'push', '--quiet', 'origin', 'main');
  const app = join(root, 'app');
  git(root, 'clone', '--quiet', join(root, 'remote.git'), app);
  await mkdir(join(root, 'systemd'));
  return { root, work, app, systemd: join(root, 'systemd'), calls: join(root, 'calls.log') };
}

async function publish(ctx, files) {
  for (const [path, content] of Object.entries(files)) await writeFile(join(ctx.work, 'inventario-temporal', path), content);
  git(ctx.work, 'add', '.');
  git(ctx.work, 'commit', '--quiet', '-m', 'nueva versión');
  git(ctx.work, 'push', '--quiet', 'origin', 'main');
  return git(ctx.work, 'rev-parse', 'HEAD');
}

function run(ctx, env = {}) {
  const result = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${join(ctx.root, 'bin')}:${process.env.PATH}`,
      CALLS: ctx.calls,
      APP_DIR: ctx.app,
      APP_USER: 'inventario',
      SYSTEMD_DIR: ctx.systemd,
      LOCK_FILE: join(ctx.root, 'update.lock'),
      HEALTH_TRIES: '2',
      ...env,
    },
  });
  return result;
}

async function calls(ctx) {
  try {
    return (await readFile(ctx.calls, 'utf8')).trim().split('\n');
  } catch {
    return [];
  }
}

async function withRepo(work) {
  const ctx = await setup();
  try {
    await work(ctx);
  } finally {
    await rm(ctx.root, { recursive: true, force: true });
  }
}

test('sin versión nueva no hace nada', () =>
  withRepo(async (ctx) => {
    const result = run(ctx);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await calls(ctx), []);
  }));

test('con versión nueva respalda, descarga, reinicia y comprueba; sin tocar dependencias ni servicios si no cambiaron', () =>
  withRepo(async (ctx) => {
    const target = await publish(ctx, { 'app.js': 'v2\n' });
    const result = run(ctx);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(git(ctx.app, 'rev-parse', 'HEAD'), target);
    assert.deepEqual(await calls(ctx), ['systemctl start inventario-backup', 'systemctl restart inventario', 'curl']);
    assert.match(result.stdout, /Actualizado a/);
  }));

test('si cambian las dependencias o los servicios, los instala', () =>
  withRepo(async (ctx) => {
    await publish(ctx, { 'package-lock.json': '{"v":2}\n', 'deploy/inventario.service': 'v2\n' });
    const result = run(ctx);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await calls(ctx), [
      'systemctl start inventario-backup',
      'npm ci --omit=dev --no-audit --no-fund',
      'systemctl daemon-reload',
      'systemctl restart inventario',
      'curl',
    ]);
    assert.deepEqual((await readdir(ctx.systemd)).sort(), ['inventario-update.timer', 'inventario.service']);
    assert.equal(await readFile(join(ctx.systemd, 'inventario.service'), 'utf8'), 'v2\n');
  }));

test('si la versión nueva no responde, vuelve a la anterior', () =>
  withRepo(async (ctx) => {
    const before = git(ctx.app, 'rev-parse', 'HEAD');
    await publish(ctx, { 'app.js': 'v2\n' });
    const result = run(ctx, { HEALTH_CODE: '000' });
    assert.equal(result.status, 1);
    assert.equal(git(ctx.app, 'rev-parse', 'HEAD'), before);
    assert.match(result.stderr, /no respondió/);
    assert.deepEqual(
      (await calls(ctx)).filter((c) => c.startsWith('systemctl')),
      ['systemctl start inventario-backup', 'systemctl restart inventario', 'systemctl restart inventario'],
    );
  }));

test('un error 500 también cuenta como que no responde', () =>
  withRepo(async (ctx) => {
    const before = git(ctx.app, 'rev-parse', 'HEAD');
    await publish(ctx, { 'app.js': 'v2\n' });
    assert.equal(run(ctx, { HEALTH_CODE: '502' }).status, 1);
    assert.equal(git(ctx.app, 'rev-parse', 'HEAD'), before);
  }));

test('si el respaldo falla no actualiza', () =>
  withRepo(async (ctx) => {
    const before = git(ctx.app, 'rev-parse', 'HEAD');
    await publish(ctx, { 'app.js': 'v2\n' });
    assert.notEqual(run(ctx, { BACKUP_FAILS: '1' }).status, 0);
    assert.equal(git(ctx.app, 'rev-parse', 'HEAD'), before);
    assert.deepEqual(await calls(ctx), ['systemctl start inventario-backup']);
  }));

test('no pisa cambios hechos a mano en el servidor', () =>
  withRepo(async (ctx) => {
    await publish(ctx, { 'app.js': 'v2\n' });
    await writeFile(join(ctx.app, 'inventario-temporal', 'app.js'), 'cambio a mano\n');
    const edited = run(ctx);
    assert.equal(edited.status, 1);
    assert.match(edited.stderr, /archivos modificados/);
    assert.deepEqual(await calls(ctx), []);

    git(ctx.app, 'config', 'user.email', 'prueba@example.com');
    git(ctx.app, 'config', 'user.name', 'Prueba');
    git(ctx.app, 'commit', '--quiet', '-am', 'commit local');
    const diverged = run(ctx);
    assert.equal(diverged.status, 1);
    assert.match(diverged.stderr, /commits que no están en main/);
    assert.deepEqual(await calls(ctx), []);
  }));
