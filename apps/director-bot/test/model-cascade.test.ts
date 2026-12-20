import test from 'node:test';
import assert from 'node:assert/strict';
import {
  callDeepSeekWithCascade,
  callLocalModelsWithFallback,
  resetDeepSeekProviderCooldowns,
} from '../dist/deepseek-provider.js';

test('cascata de modelos faz fallback em 401/404/JSON inválido, aplica cooldown e cai para próximo modelo local', async () => {
  resetDeepSeekProviderCooldowns();
  const attemptedCloud: string[] = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body ? (JSON.parse(String(init.body)) as { model?: string }) : {};
    const model = body.model ?? '';
    attemptedCloud.push(`${u.includes('nvidia') ? 'nvidia' : 'openrouter'}:${model}`);
    if (u.includes('nvidia')) {
      return new Response('unauthorized', { status: 401 });
    }
    if (model === 'bad-404') {
      return new Response('model not found', { status: 404 });
    }
    if (model === 'bad-json') {
      return new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
  }) as typeof fetch;

  const cloudProviders = [
    { id: 'nvidia' as const, label: 'NVIDIA', baseUrl: 'https://nvidia.test/v1', apiKey: 'k1', models: ['nv-1', 'nv-2'] },
    { id: 'openrouter' as const, label: 'OR', baseUrl: 'https://or.test/v1', apiKey: 'k2', models: ['bad-404', 'bad-json', 'good-model'] },
  ];

  const first = await callDeepSeekWithCascade({
    cloudProviders,
    messages: [{ role: 'user', content: 'oi' }],
    fetchFn: fakeFetch,
    validateResponse: (res) => { JSON.parse(res.message.content); },
    localCall: async () => ({ message: { role: 'assistant', content: '{"local":true}' }, model: 'local-1' }),
  });
  assert.equal(first.model, 'openrouter:good-model');
  // 401 skips nv-2; 404 and bad JSON fall through cleanly to good-model
  assert.deepEqual(attemptedCloud, ['nvidia:nv-1', 'openrouter:bad-404', 'openrouter:bad-json', 'openrouter:good-model']);

  // Second call skips nvidia and cooled-down openrouter models directly
  attemptedCloud.length = 0;
  const second = await callDeepSeekWithCascade({
    cloudProviders,
    messages: [{ role: 'user', content: 'oi novamente' }],
    fetchFn: fakeFetch,
    validateResponse: (res) => { JSON.parse(res.message.content); },
    localCall: async () => ({ message: { role: 'assistant', content: '{"local":true}' }, model: 'local-1' }),
  });
  assert.equal(second.model, 'openrouter:good-model');
  assert.deepEqual(attemptedCloud, ['openrouter:good-model']);
  resetDeepSeekProviderCooldowns();

  // Local fallback tries next installed model when primary fails
  const localTried: string[] = [];
  const localRes = await callLocalModelsWithFallback(
    'qwen2.5-coder:7b',
    'http://127.0.0.1:11434',
    async (model) => {
      localTried.push(model);
      if (model === 'qwen2.5-coder:7b') throw new Error('Ollama HTTP 500');
      return { ok: true, model };
    },
    { installedModels: ['qwen2.5-coder:7b', 'deepseek-r1:8b'] },
  );
  assert.deepEqual(localTried, ['qwen2.5-coder:7b', 'deepseek-r1:8b']);
  assert.equal(localRes.model, 'deepseek-r1:8b');

  // Stops immediately when Ollama itself is down
  const downTried: string[] = [];
  await assert.rejects(
    () =>
      callLocalModelsWithFallback(
        'qwen2.5-coder:7b',
        'http://127.0.0.1:11434',
        async (model) => {
          downTried.push(model);
          throw new Error('Ollama indisponível. ECONNREFUSED');
        },
        { installedModels: ['qwen2.5-coder:7b', 'deepseek-r1:8b'] },
      ),
    /ECONNREFUSED/,
  );
  assert.deepEqual(downTried, ['qwen2.5-coder:7b']);
});
