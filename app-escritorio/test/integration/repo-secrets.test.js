import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// RD-37: ninguna clave dentro del repositorio. Los patrones no se encuentran a sí mismos en este archivo.
const SECRET_PATTERNS = {
  'clave privada PEM': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  'token de GitHub': /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  'token de GitHub de grano fino': /\bgithub_pat_[A-Za-z0-9_]{60,}\b/,
  'clave de acceso de AWS': /\b(AKIA|ASIA)[0-9A-Z]{16}\b/,
  'secreto de cliente OAuth de Google': /\bGOCSPX-[A-Za-z0-9_-]{20,}/,
  'client_secret con valor': /client_?secret["']?\s*[:=]\s*["'][A-Za-z0-9_\-./+]{16,}["']/i,
};
// Un .env de verdad no se versiona; la plantilla .env.example sí.
const ENV_FILE = /^\.env(\..+)?$/;
const ENV_TEMPLATE = /^\.env\.(example|sample|template)$/;

const repoRoot = () =>
  execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: path.dirname(fileURLToPath(import.meta.url)), encoding: 'utf8' }).trim();

function findSecrets(name, text) {
  return Object.entries(SECRET_PATTERNS)
    .filter(([, pattern]) => pattern.test(text))
    .map(([kind]) => `${name}: ${kind}`);
}

test('los patrones reconocen cada clase de secreto', () => {
  const samples = {
    'clave privada PEM': `-----BEGIN ${'RSA '}PRIVATE KEY-----\nMIIE`,
    'token de GitHub': `${'ghp'}_${'a1B2'.repeat(9)}`,
    'token de GitHub de grano fino': `${'github'}_pat_${'a1B2c3'.repeat(11)}`,
    'clave de acceso de AWS': `${'AKIA'}${'ABCD2345'.repeat(2)}`,
    'secreto de cliente OAuth de Google': `${'GOCSPX'}-${'aB3'.repeat(10)}`,
    'client_secret con valor': `{ "client${'_'}secret": "${'x7Kq'.repeat(6)}" }`,
  };
  for (const [kind, text] of Object.entries(samples)) assert.deepEqual(findSecrets('muestra', text), [`muestra: ${kind}`]);
  // Los valores de prueba cortos y los nombres de variables no son secretos.
  assert.deepEqual(findSecrets('muestra', "clientSecret: 'secreto', client_secret: account.clientSecret"), []);
  assert.ok(ENV_FILE.test('.env') && ENV_FILE.test('.env.production') && ENV_TEMPLATE.test('.env.example'));
});

test('ningún archivo versionado tiene una clave, un token o un .env', () => {
  const root = repoRoot();
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  assert.ok(files.length > 100, `solo ${files.length} archivos versionados`);
  const found = [];
  for (const file of files) {
    const base = path.posix.basename(file);
    if (ENV_FILE.test(base) && !ENV_TEMPLATE.test(base)) found.push(`${file}: archivo .env`);
    const full = path.join(root, file);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const bytes = fs.readFileSync(full);
    // Imágenes, fuentes y demás binarios no son texto.
    if (bytes.includes(0)) continue;
    found.push(...findSecrets(file, bytes.toString('utf8')));
  }
  assert.deepEqual(found, []);
});
