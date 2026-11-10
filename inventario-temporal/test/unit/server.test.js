import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRouter, pageResult, parseCookies, parsePage, serializeCookie } from '../../src/http/http.js';
import { hashPassword, verifyPassword } from '../../src/auth/password.js';
import { hashToken, newToken } from '../../src/auth/tokens.js';
import { toCsv } from '../../src/services/export.js';
import { loadConfig } from '../../src/config.js';
import { likePattern } from '../../src/domain/validation.js';
import { serviceWorkerSource, shellManifest } from '../../src/http/shell.js';
import { lockAddress } from '../../src/services/sessions.js';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('parsePage solo admite 10, 25 y 50 por página', () => {
  assert.deepEqual(parsePage(new URLSearchParams('page=3&pageSize=10')), { page: 3, pageSize: 10, offset: 20 });
  assert.deepEqual(parsePage(new URLSearchParams('pageSize=1000')), { page: 1, pageSize: 25, offset: 0 });
  assert.deepEqual(parsePage(new URLSearchParams('page=-4')), { page: 1, pageSize: 25, offset: 0 });
  assert.deepEqual(parsePage(new URLSearchParams('page=abc&pageSize=50')), { page: 1, pageSize: 50, offset: 0 });
  assert.deepEqual(pageResult([1], 51, { page: 1, pageSize: 25 }), { items: [1], total: 51, page: 1, pageSize: 25, pages: 3 });
  assert.equal(pageResult([], 0, { page: 1, pageSize: 25 }).pages, 1);
});

test('cookies de sesión: HttpOnly, SameSite=Strict y Secure si se pide', () => {
  assert.deepEqual(parseCookies('sid=abc; otra=x%20y'), { sid: 'abc', otra: 'x y' });
  assert.deepEqual(parseCookies(''), {});
  const cookie = serializeCookie('sid', 'tok', { secure: true, maxAge: 0 });
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /Max-Age=0/);
  assert.doesNotMatch(serializeCookie('sid', 'tok', { secure: false }), /Secure/);
});

test('router con parámetros y método', () => {
  const r = createRouter();
  const handler = () => 'ok';
  r.get('/api/products/:id', handler);
  assert.deepEqual(r.match('GET', '/api/products/abc'), { handler, params: { id: 'abc' } });
  assert.equal(r.match('PUT', '/api/products/abc').pathMatched, true);
  assert.equal(r.match('GET', '/api/nada').pathMatched, false);
});

test('contraseñas con hash scrypt y sal distinta cada vez', async () => {
  const a = await hashPassword('secreta123');
  const b = await hashPassword('secreta123');
  assert.notEqual(a, b);
  assert.equal(await verifyPassword('secreta123', a), true);
  assert.equal(await verifyPassword('otra', a), false);
  assert.equal(await verifyPassword('secreta123', 'basura'), false);
});

test('tokens de sesión aleatorios y guardados como hash', () => {
  const token = newToken();
  assert.notEqual(token, newToken());
  assert.equal(hashToken(token).length, 64);
  assert.equal(hashToken(token), hashToken(token));
});

test('CSV antepone comilla a todo texto que Excel tomaría como fórmula, salvo números completos', () => {
  const csv = toCsv(['A'], [["-2+3+cmd|' /C calc'!A0"], ['+1'], ['@SUMA(A1)'], ['-12.5'], ['-7'], ['-1e5'], ['\tx']]);
  assert.equal(csv, "A\r\n'-2+3+cmd|' /C calc'!A0\r\n'+1\r\n'@SUMA(A1)\r\n-12.5\r\n-7\r\n'-1e5\r\n'\tx\r\n");
});

test('cookies y parámetros mal codificados no rompen la petición', () => {
  assert.deepEqual(parseCookies('sid=%E0%A4%A; otra=ok'), { otra: 'ok' });
  const r = createRouter();
  r.get('/api/products/:id', () => 'ok');
  assert.equal(r.match('GET', '/api/products/%E0%A4%A').handler, null);
});

test('likePattern escapa los comodines de LIKE', () => {
  assert.equal(likePattern('100%'), '100\\%');
  assert.equal(likePattern('a_b\\c'), 'a\\_b\\\\c');
  assert.equal(likePattern('gasa'), 'gasa');
});

test('CSV escapa comas, comillas y fórmulas', () => {
  const csv = toCsv(
    ['A', 'B'],
    [
      ['uno, dos', 'dice "hola"'],
      ['=SUMA(A1)', -5],
      [null, '-3.5'],
    ],
  );
  assert.equal(csv, 'A,B\r\n"uno, dos","dice ""hola"""\r\n\'=SUMA(A1),-5\r\n,-3.5\r\n');
});

test('configuración con valores por defecto y DATABASE_URL obligatoria', () => {
  assert.throws(() => loadConfig({}), /DATABASE_URL/);
  const config = loadConfig({ DATABASE_URL: 'postgres://x' });
  assert.equal(config.port, 3000);
  assert.equal(config.secureCookies, true);
  assert.equal(config.sessionIdleMinutes, 30);
  assert.equal(config.timeZone, 'America/Tegucigalpa');
  assert.equal(loadConfig({ DATABASE_URL: 'x', SECURE_COOKIES: 'false' }).secureCookies, false);
});

test('el service worker lleva la lista de archivos de la app y una versión que cambia con el contenido', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'shell-'));
  try {
    await mkdir(join(dir, 'js'));
    await writeFile(join(dir, 'index.html'), '<!doctype html>');
    await writeFile(join(dir, 'js', 'main.js'), 'export {};');
    await mkdir(join(dir, 'fonts'));
    await writeFile(join(dir, 'fonts', 'letra.woff2'), 'woff2');
    await writeFile(join(dir, 'fonts', 'LICENSE.txt'), 'no va');
    await writeFile(join(dir, 'notas.txt'), 'no va');
    await writeFile(join(dir, 'sw.js'), "const VERSION = '__SHELL_VERSION__';\nconst FILES = ['__SHELL_FILES__'];\n");
    const first = await shellManifest(dir);
    assert.deepEqual(first.files, ['/fonts/letra.woff2', '/index.html', '/js/main.js']);
    const source = await serviceWorkerSource(dir);
    assert.equal(source, `const VERSION = "${first.version}";\nconst FILES = ["/fonts/letra.woff2","/index.html","/js/main.js"];\n`);
    assert.equal(await serviceWorkerSource(dir), source);
    await writeFile(join(dir, 'js', 'main.js'), 'export const cambio = 1;');
    const changed = await shellManifest(dir);
    assert.notEqual(changed.version, first.version);
    assert.match(await serviceWorkerSource(dir), new RegExp(changed.version));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('el bloqueo de inicio de sesión agrupa IPv6 por bloque /64 y deja IPv4 como está', () => {
  assert.equal(lockAddress('203.0.113.9'), '203.0.113.9');
  assert.equal(lockAddress('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(lockAddress('2001:db8:aa:1:1234:5678:9abc:def0'), '2001:db8:aa:1::/64');
  assert.equal(lockAddress('2001:0DB8:00aa:0001::1'), '2001:db8:aa:1::/64');
  assert.equal(lockAddress('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(lockAddress('::1'), '0:0:0:0::/64');
  assert.equal(lockAddress(undefined), '');
});
