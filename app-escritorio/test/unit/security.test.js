import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { CONTENT_SECURITY_POLICY, contentType, isAllowedRequest, resolveAppFile } from '../../src/main/security.js';

const root = path.resolve('/app/renderer');

test('sirve los archivos de la carpeta de la pantalla', () => {
  assert.equal(resolveAppFile(root, 'app://local/index.html'), path.join(root, 'index.html'));
  assert.equal(resolveAppFile(root, 'app://local/css/app.css?v=1'), path.join(root, 'css', 'app.css'));
  assert.equal(resolveAppFile(root, 'app://local/fonts/a%20b.woff2'), path.join(root, 'fonts', 'a b.woff2'));
});

test('no sale de la carpeta ni sirve otro host, otro esquema o tipos desconocidos', () => {
  // La URL ya resuelve los .. antes de llegar aquí: la ruta queda dentro de la carpeta.
  assert.equal(resolveAppFile(root, 'app://local/../main/main.js'), path.join(root, 'main', 'main.js'));
  assert.equal(resolveAppFile(root, 'app://local/%2e%2e/%2e%2e/etc/passwd.js'), path.join(root, 'etc', 'passwd.js'));
  assert.equal(resolveAppFile(root, 'app://local/..%2f..%2fsecreto.js'), null);
  assert.equal(resolveAppFile(root, 'app://otro/index.html'), null);
  assert.equal(resolveAppFile(root, 'file:///app/renderer/index.html'), null);
  assert.equal(resolveAppFile(root, 'app://local/veterinaria.db'), null);
  assert.equal(resolveAppFile(root, 'app://local/a%00.js'), null);
  assert.equal(resolveAppFile(root, 'app://local/%E0%A4%A'), null);
  assert.equal(resolveAppFile(root, 'no es una url'), null);
  assert.equal(resolveAppFile(root, 'app://local/'), null);
});

test('tipos de contenido de los archivos que usa la app', () => {
  assert.equal(contentType('a.HTML'), 'text/html; charset=utf-8');
  assert.equal(contentType('a.woff2'), 'font/woff2');
  assert.equal(contentType('a.exe'), null);
});

test('solo se permiten peticiones a la propia app', () => {
  assert.ok(isAllowedRequest('app://local/index.html'));
  assert.ok(isAllowedRequest('data:image/svg+xml,abc'));
  assert.ok(isAllowedRequest('devtools://devtools/bundled/x'));
  assert.ok(!isAllowedRequest('https://fonts.googleapis.com/css'));
  assert.ok(!isAllowedRequest('http://localhost:3000/'));
  assert.ok(!isAllowedRequest('app://localhost.evil.com/x'));
  assert.ok(!isAllowedRequest('file:///C:/Windows/win.ini'));
});

test('la política de contenido no permite nada de afuera', () => {
  assert.match(CONTENT_SECURITY_POLICY, /default-src 'none'/);
  assert.match(CONTENT_SECURITY_POLICY, /connect-src 'none'/);
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /https?:|unsafe/);
});
