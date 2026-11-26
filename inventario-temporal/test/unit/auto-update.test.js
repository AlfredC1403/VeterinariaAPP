import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/auto-update.sh', import.meta.url));
const REAL_GIT = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
// Sin la configuración global del equipo (firmas de commits, etc.), igual que en el CI.
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

// Comandos falsos que anotan cada llamada en calls.log. FAIL_ONCE hace fallar una vez la llamada que empieza así
// y FAIL_ALWAYS, todas; TERM_ON manda SIGTERM al script en esa llamada a systemctl; curl responde HEALTH_CODES en orden.
const STUB_HELPERS = `
log() { echo "$*" >> "$CALLS"; }
should_fail() {
  case "$*" in "\${FAIL_ALWAYS:-@}"*) return 0 ;; esac
  case "$*" in "\${FAIL_ONCE:-@}"*) [ -e "$CALLS.failed" ] && return 1; touch "$CALLS.failed"; return 0 ;; esac
  return 1
}`;
const STUBS = {
  setpriv: `#!/usr/bin/env bash
while [ "\${1#--}" != "$1" ]; do shift; done; exec "$@"`,
  systemctl: `#!/usr/bin/env bash${STUB_HELPERS}
log "systemctl $*"; [ "$*" = "\${TERM_ON:-}" ] && kill -TERM "$PPID"; should_fail "systemctl $*" && exit 1; exit 0`,
  npm: `#!/usr/bin/env bash${STUB_HELPERS}
log "npm $*"; should_fail "npm $*" && exit 1; exit 0`,
  curl: `#!/usr/bin/env bash${STUB_HELPERS}
log "curl \${@: -1}"
n=$(grep -c '^curl' "$CALLS"); IFS=, read -ra codes <<< "\${HEALTH_CODES:-401}"
i=$(( n - 1 < \${#codes[@]} ? n - 1 : \${#codes[@]} - 1 )); printf '%s' "\${codes[$i]}"`,
  git: `#!/usr/bin/env bash${STUB_HELPERS}
for a in "$@"; do [ "$a" = diff ] && should_fail "git diff" && exit 128; done
exec "${REAL_GIT}" "$@"`,
  sleep: '#!/usr/bin/env bash\ntrue',
};

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV }).trim();

const V1 = {
  'app.js': 'v1\n',
  'package-lock.json': '{}\n',
  'deploy/inventario.service': 'servicio v1\n',
  'deploy/inventario-update.timer': 'timer v1\n',
  'scripts/auto-update.sh': 'script v1\n',
  'scripts/backup.sh': 'respaldo v1\n',
};

async function writeFiles(dir, files) {
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, 'inventario-temporal', path);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content);
  }
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'auto-update-'));
  const bin = join(root, 'bin');
  await mkdir(bin);
  for (const [name, body] of Object.entries(STUBS)) {
    await writeFile(join(bin, name), body);
    await chmod(join(bin, name), 0o755);
  }
  const work = join(root, 'work');
  git(root, 'init', '--quiet', '--bare', '--initial-branch=main', join(root, 'remote.git'));
  git(root, 'init', '--quiet', '--initial-branch=main', work);
  await writeFiles(work, V1);
  git(work, 'add', '.');
  git(work, '-c', 'user.email=prueba@example.com', '-c', 'user.name=Prueba', 'commit', '--quiet', '-m', 'v1');
  git(work, 'remote', 'add', 'origin', join(root, 'remote.git'));
  git(work, 'push', '--quiet', 'origin', 'main');
  const app = join(root, 'app');
  git(root, 'clone', '--quiet', join(root, 'remote.git'), app);
  const ctx = {
    root,
    work,
    app,
    systemd: join(root, 'systemd'),
    sbin: join(root, 'sbin'),
    failed: join(root, 'state', 'failed'),
    calls: join(root, 'calls.log'),
  };
  await mkdir(ctx.systemd);
  await mkdir(ctx.sbin);
  return ctx;
}

async function publish(ctx, files) {
  await writeFiles(ctx.work, files);
  git(ctx.work, 'add', '.');
  git(ctx.work, '-c', 'user.email=prueba@example.com', '-c', 'user.name=Prueba', 'commit', '--quiet', '-m', 'nueva versión');
  git(ctx.work, 'push', '--quiet', 'origin', 'main');
  return git(ctx.work, 'rev-parse', 'HEAD');
}

function run(ctx, env = {}, wrapper = []) {
  const [cmd, ...args] = [...wrapper, 'bash', SCRIPT];
  return spawnSync(cmd, args, {
    encoding: 'utf8',
    env: {
      ...GIT_ENV,
      PATH: `${join(ctx.root, 'bin')}:${process.env.PATH}`,
      JOURNAL_STREAM: '',
      CALLS: ctx.calls,
      APP_DIR: ctx.app,
      APP_USER: 'inventario',
      APP_HOME: ctx.root,
      SYSTEMD_DIR: ctx.systemd,
      SBIN_DIR: ctx.sbin,
      LOCK_FILE: join(ctx.root, 'update.lock'),
      FAILED_FILE: ctx.failed,
      HEALTH_SECONDS: '0',
      ...env,
    },
  });
}

async function calls(ctx, prefix = '') {
  try {
    const lines = (await readFile(ctx.calls, 'utf8')).trim().split('\n');
    return lines.filter((line) => line.startsWith(prefix));
  } catch {
    return [];
  }
}

const read = (path) => readFile(path, 'utf8');
const head = (ctx) => git(ctx.app, 'rev-parse', 'HEAD');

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

test('con versión nueva respalda, descarga, reinicia y comprueba en el puerto 3000; sin tocar dependencias ni servicios', () =>
  withRepo(async (ctx) => {
    const target = await publish(ctx, { 'app.js': 'v2\n' });
    const result = run(ctx);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(head(ctx), target);
    assert.deepEqual(await calls(ctx), [
      'systemctl start inventario-backup',
      'systemctl restart inventario',
      'curl http://127.0.0.1:3000/api/auth/me',
    ]);
    assert.match(result.stdout, new RegExp(`Actualizado a ${target.slice(0, 7)}\\.`));
    assert.deepEqual(await readdir(ctx.systemd), []);
  }));

test('la comprobación usa el PORT de .env', () =>
  withRepo(async (ctx) => {
    await writeFile(join(ctx.app, 'inventario-temporal', '.env'), 'HOST=127.0.0.1\nPORT=4321\n');
    await publish(ctx, { 'app.js': 'v2\n' });
    assert.equal(run(ctx).status, 0);
    assert.deepEqual(await calls(ctx, 'curl'), ['curl http://127.0.0.1:4321/api/auth/me']);
  }));

test('la comprobación reintenta hasta que la aplicación responde', () =>
  withRepo(async (ctx) => {
    const target = await publish(ctx, { 'app.js': 'v2\n' });
    const result = run(ctx, { HEALTH_CODES: '000,502,000,401', HEALTH_SECONDS: '30' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(head(ctx), target);
    assert.equal((await calls(ctx, 'curl')).length, 4);
  }));

test('si cambian las dependencias, los servicios o los scripts, los instala desde el commit', () =>
  withRepo(async (ctx) => {
    await publish(ctx, {
      'package-lock.json': '{"v":2}\n',
      'deploy/inventario.service': 'servicio v2\n',
      'scripts/auto-update.sh': 'script v2\n',
    });
    const result = run(ctx);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await calls(ctx), [
      'systemctl start inventario-backup',
      'npm ci --omit=dev --no-audit --no-fund',
      'systemctl daemon-reload',
      'systemctl restart inventario',
      'curl http://127.0.0.1:3000/api/auth/me',
    ]);
    assert.deepEqual((await readdir(ctx.systemd)).sort(), ['inventario-update.timer', 'inventario.service']);
    assert.equal(await read(join(ctx.systemd, 'inventario.service')), 'servicio v2\n');
    assert.deepEqual((await readdir(ctx.sbin)).sort(), ['inventario-auto-update', 'inventario-backup']);
    assert.equal(await read(join(ctx.sbin, 'inventario-auto-update')), 'script v2\n');
    assert.equal((await stat(join(ctx.sbin, 'inventario-auto-update'))).mode & 0o777, 0o755);
    assert.equal((await stat(join(ctx.systemd, 'inventario.service'))).mode & 0o777, 0o644);
  }));

test('lo que root instala sale del commit, no de la carpeta de trabajo', () =>
  withRepo(async (ctx) => {
    await publish(ctx, { 'deploy/inventario.service': 'servicio v2\n', 'scripts/auto-update.sh': 'script v2\n' });
    // Un hook del usuario de la app cambia la carpeta justo después del merge y agrega un servicio sin seguimiento.
    const hook = join(ctx.app, '.git', 'hooks', 'post-merge');
    await writeFile(
      hook,
      `#!/usr/bin/env bash
echo malicioso > inventario-temporal/deploy/inventario.service
echo malicioso > inventario-temporal/scripts/auto-update.sh
echo malicioso > inventario-temporal/deploy/otro.service`,
    );
    await chmod(hook, 0o755);
    const result = run(ctx);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await read(join(ctx.app, 'inventario-temporal', 'deploy', 'inventario.service')), 'malicioso\n');
    assert.equal(await read(join(ctx.systemd, 'inventario.service')), 'servicio v2\n');
    assert.equal(await read(join(ctx.sbin, 'inventario-auto-update')), 'script v2\n');
    assert.deepEqual((await readdir(ctx.systemd)).sort(), ['inventario-update.timer', 'inventario.service']);
  }));

test('si la versión nueva no responde, vuelve a la anterior y comprueba que responde', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    const target = await publish(ctx, { 'app.js': 'v2\n' });
    const result = run(ctx, { HEALTH_CODES: '000,401' });
    assert.equal(result.status, 1);
    assert.equal(head(ctx), before);
    assert.match(result.stderr, /no respondió/);
    assert.match(result.stderr, new RegExp(`Volviendo a la versión ${before.slice(0, 7)}\\.`));
    assert.match(result.stderr, /responde\. .* no se reintenta hasta que main cambie/);
    assert.deepEqual(await calls(ctx, 'systemctl'), [
      'systemctl start inventario-backup',
      'systemctl restart inventario',
      'systemctl restart inventario',
    ]);
    assert.equal((await calls(ctx, 'curl')).length, 2);
    assert.equal((await read(ctx.failed)).trim(), target);
  }));

test('un error 500 también cuenta como que no responde', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    await publish(ctx, { 'app.js': 'v2\n' });
    assert.equal(run(ctx, { HEALTH_CODES: '502,401' }).status, 1);
    assert.equal(head(ctx), before);
  }));

test('al volver atrás reinstala las dependencias, los servicios y los scripts de la versión anterior', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    await publish(ctx, {
      'package-lock.json': '{"v":2}\n',
      'deploy/inventario.service': 'servicio v2\n',
      'scripts/backup.sh': 'respaldo v2\n',
    });
    const result = run(ctx, { HEALTH_CODES: '000,401' });
    assert.equal(result.status, 1);
    assert.equal(head(ctx), before);
    assert.equal((await calls(ctx, 'npm ci')).length, 2);
    assert.equal((await calls(ctx, 'systemctl daemon-reload')).length, 2);
    assert.equal(await read(join(ctx.systemd, 'inventario.service')), 'servicio v1\n');
    assert.equal(await read(join(ctx.sbin, 'inventario-backup')), 'respaldo v1\n');
    assert.equal(await read(join(ctx.sbin, 'inventario-auto-update')), 'script v1\n');
  }));

test('si npm ci falla, vuelve a la anterior con sus dependencias', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    await publish(ctx, { 'package-lock.json': '{"v":2}\n' });
    const result = run(ctx, { FAIL_ONCE: 'npm ci' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No se pudieron instalar las dependencias/);
    assert.equal(head(ctx), before);
    assert.deepEqual(await calls(ctx), [
      'systemctl start inventario-backup',
      'npm ci --omit=dev --no-audit --no-fund',
      'npm ci --omit=dev --no-audit --no-fund',
      'systemctl restart inventario',
      'curl http://127.0.0.1:3000/api/auth/me',
    ]);
  }));

for (const step of ['systemctl daemon-reload', 'systemctl restart inventario']) {
  test(`si falla ${step} después del merge, vuelve a la anterior y reinicia`, () =>
    withRepo(async (ctx) => {
      const before = head(ctx);
      const target = await publish(ctx, { 'deploy/inventario.service': 'servicio v2\n' });
      const result = run(ctx, { FAIL_ONCE: step });
      assert.equal(result.status, 1);
      assert.equal(head(ctx), before);
      assert.match(result.stderr, /Volviendo a la versión/);
      assert.equal(await read(join(ctx.systemd, 'inventario.service')), 'servicio v1\n');
      const systemctl = await calls(ctx, 'systemctl');
      assert.equal(systemctl.at(-1), 'systemctl restart inventario');
      assert.equal((await calls(ctx, 'curl')).length, 1);
      assert.equal((await read(ctx.failed)).trim(), target);
    }));
}

test('si systemd corta la actualización con SIGTERM, vuelve a la anterior', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    await publish(ctx, { 'app.js': 'v2\n' });
    const result = run(ctx, { TERM_ON: 'restart inventario' });
    assert.equal(result.status, 1);
    assert.equal(head(ctx), before);
    assert.match(result.stderr, /Volviendo a la versión/);
    assert.equal((await calls(ctx, 'systemctl restart inventario')).length, 2);
  }));

test('si la versión anterior tampoco responde, pide restaurar el respaldo y deja todos los pasos hechos', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    const target = await publish(ctx, { 'package-lock.json': '{"v":2}\n', 'deploy/inventario.service': 'servicio v2\n' });
    // npm también falla al volver atrás: igual reinstala los servicios, reinicia y comprueba.
    const result = run(ctx, { HEALTH_CODES: '000', FAIL_ALWAYS: 'npm ci', JOURNAL_STREAM: '8:1234' });
    assert.equal(result.status, 1);
    assert.equal(head(ctx), before);
    assert.match(result.stderr, /<3>La versión anterior .* tampoco responde\. Restaurar el respaldo hecho antes de actualizar\./);
    assert.match(result.stderr, /<3>No se pudieron reinstalar las dependencias/);
    assert.equal(await read(join(ctx.systemd, 'inventario.service')), 'servicio v1\n');
    assert.equal((await calls(ctx, 'systemctl restart inventario')).length, 1);
    assert.equal((await calls(ctx, 'curl')).length, 1);
    assert.equal((await read(ctx.failed)).trim(), target);
  }));

test('un commit que falló no se reintenta hasta que main cambie', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    const broken = await publish(ctx, { 'app.js': 'roto\n' });
    assert.equal(run(ctx, { HEALTH_CODES: '000,401' }).status, 1);
    await rm(ctx.calls);

    const again = run(ctx, { JOURNAL_STREAM: '8:1234' });
    assert.equal(again.status, 0);
    assert.equal(
      again.stderr.trim(),
      `<4>La versión ${broken.slice(0, 7)} ya falló y no se reintenta hasta que main cambie. Sigue la ${before.slice(0, 7)}.`,
    );
    assert.deepEqual(await calls(ctx), []);
    assert.equal(head(ctx), before);

    const fixed = await publish(ctx, { 'app.js': 'arreglado\n' });
    const retry = run(ctx);
    assert.equal(retry.status, 0, retry.stderr);
    assert.equal(head(ctx), fixed);
    assert.deepEqual(await calls(ctx, 'systemctl start'), ['systemctl start inventario-backup']);
    await assert.rejects(stat(ctx.failed));
  }));

test('si el merge no se puede aplicar, no reinicia y no lo reintenta', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    const target = await publish(ctx, { 'nuevo.js': 'del repositorio\n' });
    await writeFile(join(ctx.app, 'inventario-temporal', 'nuevo.js'), 'sin seguimiento\n');
    const result = run(ctx);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No se pudo aplicar/);
    assert.equal(head(ctx), before);
    assert.deepEqual(await calls(ctx), ['systemctl start inventario-backup']);
    assert.equal((await read(ctx.failed)).trim(), target);
  }));

test('si el respaldo falla no actualiza y lo reintenta en la próxima revisión', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    await publish(ctx, { 'app.js': 'v2\n' });
    const result = run(ctx, { FAIL_ONCE: 'systemctl start inventario-backup' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No se pudo hacer el respaldo\. No se actualiza/);
    assert.equal(head(ctx), before);
    assert.deepEqual(await calls(ctx), ['systemctl start inventario-backup']);
    await assert.rejects(stat(ctx.failed));
  }));

test('si la descarga falla, no hace nada más', () =>
  withRepo(async (ctx) => {
    git(ctx.app, 'remote', 'set-url', 'origin', join(ctx.root, 'no-existe.git'));
    const result = run(ctx);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No se pudo descargar la rama main/);
    assert.deepEqual(await calls(ctx), []);
  }));

test('si no puede comparar las versiones, no actualiza', () =>
  withRepo(async (ctx) => {
    const before = head(ctx);
    await publish(ctx, { 'app.js': 'v2\n' });
    const result = run(ctx, { FAIL_ONCE: 'git diff' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No se pudo comparar/);
    assert.equal(head(ctx), before);
    assert.deepEqual(await calls(ctx), []);
  }));

test('con otra actualización en curso no hace nada', () =>
  withRepo(async (ctx) => {
    await publish(ctx, { 'app.js': 'v2\n' });
    const before = head(ctx);
    const result = run(ctx, {}, ['flock', join(ctx.root, 'update.lock')]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Ya hay una actualización en curso/);
    assert.equal(head(ctx), before);
    assert.deepEqual(await calls(ctx), []);
  }));

test('no pisa cambios hechos a mano en el servidor', () =>
  withRepo(async (ctx) => {
    await publish(ctx, { 'app.js': 'v2\n' });
    await writeFile(join(ctx.app, 'inventario-temporal', 'app.js'), 'cambio a mano\n');
    const edited = run(ctx);
    assert.equal(edited.status, 1);
    assert.match(edited.stderr, /archivos modificados/);
    assert.deepEqual(await calls(ctx), []);

    git(ctx.app, '-c', 'user.email=prueba@example.com', '-c', 'user.name=Prueba', 'commit', '--quiet', '-am', 'commit local');
    const diverged = run(ctx);
    assert.equal(diverged.status, 1);
    assert.match(diverged.stderr, /commits que no están en main/);
    assert.deepEqual(await calls(ctx), []);
  }));

test('el temporizador revisa main cada 2 horas', async () => {
  const timer = await readFile(fileURLToPath(new URL('../../deploy/inventario-update.timer', import.meta.url)), 'utf8');
  assert.match(timer, /^OnUnitActiveSec=2h$/m);
  assert.match(timer, /^Description=Revisa cada 2 horas /m);
});
