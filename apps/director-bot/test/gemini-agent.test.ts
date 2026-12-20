import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGeminiOutput } from '../dist/gemini-agent.js';

test('parseGeminiOutput reads JSON response payload', () => {
  const out = parseGeminiOutput('noise before\n{"response":"ok: M2-02 pronto"}');
  assert.equal(out, 'ok: M2-02 pronto');
});

test('parseGeminiOutput throws on JSON error payload', () => {
  assert.throws(
    () => parseGeminiOutput('{"error":{"message":"429 resource_exhausted"}}'),
    /429 resource_exhausted/,
  );
});

test('parseGeminiOutput falls back to plain text', () => {
  assert.equal(parseGeminiOutput('plain reply'), 'plain reply');
});

test('parseGeminiOutput throws on empty output', () => {
  assert.throws(() => parseGeminiOutput('   '), /sem resposta/);
});
