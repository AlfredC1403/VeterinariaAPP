import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_PROBLEMS,
  CLOUD_RATE_INVALID,
  CLOUD_RATE_MAX,
  CLOUD_RATE_MIN,
  CLOUD_RATE_SEPARATOR,
  cloudProblemText,
  cloudRateProblem,
} from '../../src/renderer/js/shared/cloud.js';
import { problemEntry } from '../../src/main/cloud-backup/service.js';
import { CloudError } from '../../src/main/cloud-backup/drive.js';

test('cada tipo de problema tiene un texto que dice qué pasó y qué hacer, sin detalle técnico', () => {
  for (const kind of ['network', 'server', 'auth', 'quota', 'missing-folder', 'session-expired', 'account', 'unexpected']) {
    const text = cloudProblemText(kind);
    assert.equal(text, CLOUD_PROBLEMS[kind]);
    assert.doesNotMatch(text, /HTTP|UND_ERR|fetch|invalid_grant|\b\d{3}\b/);
  }
  assert.equal(cloudProblemText('otro'), CLOUD_PROBLEMS.unexpected);
});

test('la línea del log lleva el tipo al inicio y conserva el detalle técnico', () => {
  const entry = problemEntry(new CloudError('network', 'subir un bloque: UND_ERR_SOCKET'));
  assert.equal(entry.screen, 'respaldo nube');
  assert.equal(entry.error.kind, 'network');
  assert.equal(entry.error.message, '[network] subir un bloque: UND_ERR_SOCKET');
  assert.equal(problemEntry(entry.error).error.message, '[network] subir un bloque: UND_ERR_SOCKET');
  assert.equal(problemEntry(new Error('raro')).error.message, '[unexpected] raro');
});

test('el límite de velocidad avisa del separador de miles, de los decimales y del rango', () => {
  assert.equal(cloudRateProblem('1,000'), CLOUD_RATE_SEPARATOR);
  assert.equal(cloudRateProblem('1.000'), CLOUD_RATE_SEPARATOR);
  assert.equal(cloudRateProblem('12.5'), CLOUD_RATE_INVALID);
  assert.equal(cloudRateProblem(''), CLOUD_RATE_INVALID);
  assert.equal(cloudRateProblem('-5'), CLOUD_RATE_INVALID);
  assert.equal(cloudRateProblem('9'), CLOUD_RATE_MIN);
  assert.equal(cloudRateProblem('10001'), CLOUD_RATE_MAX);
  assert.equal(cloudRateProblem(' 1000 '), '');
});
