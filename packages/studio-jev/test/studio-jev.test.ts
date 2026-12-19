import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JevClient,
  classifyDirectorMessage,
  detectAgentStall,
  evaluateTrafficLight,
  pruneContextBlocks,
  routeTaskModel,
  splitMarkdownBlocks,
} from '../src/index.js';

function createMockFetch(handler: (body: Record<string, unknown>) => unknown): typeof fetch {
  return (async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const payload = handler(parsed);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

test('routeTaskModel calls Jev System One and tracks token/USD telemetry', async () => {
  const client = new JevClient({
    apiKey: 'typesafe_test_key',
    fetchFn: createMockFetch(() => ({
      model: 'jev-1.16.0',
      answers: {
        tier: {
          type: 'choice',
          choice: 'pro',
          confidence: 0.93,
          probabilities: { flash_lite: 0.01, flash: 0.06, pro: 0.93 },
        },
        complexity: {
          type: 'score',
          score: 1.88,
          confidence: 0.91,
        },
      },
      usage: { input_tokens: 500, output_tokens: 0 },
    })),
  });

  const decision = await routeTaskModel(client, {
    id: 'M1-02',
    title: 'Implementar tick loop 20 Hz no game-core',
    departmentId: 'core-engineer',
    priority: 'high',
    description: 'Motor autoritativo puro com InProcessTransport.',
  });

  assert.equal(decision.model, 'pro');
  assert.equal(decision.source, 'jev');
  assert.equal(decision.confidence, 0.93);

  const stats = client.getTelemetry();
  assert.equal(stats.calls, 1);
  assert.equal(stats.inputTokens, 500);
  assert.equal(stats.outputTokens, 0);
  assert.ok(stats.estimatedUsd > 0 && stats.estimatedUsd < 0.001);
});

test('routeTaskModel short-circuits ops-watcher deterministically without spending API call', async () => {
  let called = false;
  const client = new JevClient({
    apiKey: 'typesafe_test_key',
    fetchFn: createMockFetch(() => {
      called = true;
      return {};
    }),
  });

  const decision = await routeTaskModel(client, {
    title: 'Auditar backlog',
    departmentId: 'ops-watcher',
  });

  assert.equal(called, false);
  assert.equal(decision.model, 'flash_lite');
  assert.equal(decision.source, 'deterministic');
});

test('pruneContextBlocks scores in parallel via Jev and trims irrelevant blocks', async () => {
  const blocks = [
    ...splitMarkdownBlocks('IDENTITY.md', '# Lyra\nArtista HD-2D.', { pinned: true }),
    ...splitMarkdownBlocks(
      'docs/04-arte.md',
      '# Arte HD-2D\nUsar NearestFilter e lanternas quentes.\n\n## Sombras\nShadow map suave.',
    ),
    ...splitMarkdownBlocks(
      'docs/05-alquimia.md',
      '# Alquimia\nReceitas de poções de mana e reagentes herbais.',
    ),
  ];

  const client = new JevClient({
    apiKey: 'typesafe_test_key',
    fetchFn: createMockFetch(() => ({
      model: 'jev-1.16.0',
      answers: {
        b0: { type: 'score', score: 2.8, confidence: 0.95 },
        b1: { type: 'score', score: 2.3, confidence: 0.88 },
        b2: { type: 'score', score: 0.2, confidence: 0.96 },
      },
      usage: { input_tokens: 300, output_tokens: 0 },
    })),
  });

  const result = await pruneContextBlocks(client, {
    taskTitle: 'Montar cena HD-2D com lanternas',
    blocks,
    minScore: 1.5,
  });

  assert.equal(result.source, 'jev');
  assert.equal(result.selected.length, 3); // pinned + b0 + b1
  assert.equal(result.dropped.length, 1); // alchemy dropped
  assert.ok(result.savedChars > 0);
});

test('evaluateTrafficLight blocks restricted paths deterministically before calling Jev', async () => {
  let called = false;
  const client = new JevClient({
    apiKey: 'typesafe_test_key',
    fetchFn: createMockFetch(() => {
      called = true;
      return {};
    }),
  });

  const decision = await evaluateTrafficLight(client, {
    departmentId: 'art-tech',
    ownedPaths: ['apps/client/renderer/'],
    restrictedPaths: ['packages/game-core/'],
    touchedPaths: ['packages/game-core/src/index.ts'],
    summary: 'Ajuste no renderer',
  });

  assert.equal(called, false);
  assert.equal(decision.light, 'red');
  assert.equal(decision.source, 'deterministic');
  assert.ok(decision.violations.length >= 1);
});

test('classifyDirectorMessage parses intent, department, red-light flag, and target ID via Jev', async () => {
  const client = new JevClient({
    apiKey: 'typesafe_test_key',
    fetchFn: createMockFetch(() => ({
      model: 'jev-1.16.0',
      answers: {
        intent: {
          type: 'choice',
          choice: 'request_showcase_changes',
          confidence: 0.92,
          probabilities: { request_showcase_changes: 0.92 },
        },
        department: {
          type: 'choice',
          choice: 'game-designer',
          confidence: 0.89,
          probabilities: { 'game-designer': 0.89 },
        },
        red_light: { type: 'noul', noul: 0.08 },
        complex_instruction: { type: 'noul', noul: 0.22 },
      },
      usage: { input_tokens: 210, output_tokens: 0 },
    })),
  });

  const res = await classifyDirectorMessage(client, {
    text: 'No SHW-002 reduz o dano do Elementalista em 10%',
    openInbox: [],
    pendingShowcases: [{ id: 'SHW-002', title: 'Pacote Conteúdo v1', departmentId: 'game-designer' }],
  });

  assert.equal(res.intent, 'request_showcase_changes');
  assert.equal(res.departmentId, 'game-designer');
  assert.equal(res.targetId, 'SHW-002');
  assert.equal(res.isRedLight, false);
  assert.equal(res.source, 'jev');
});

test('offline fallback works gracefully without API key', async () => {
  const client = new JevClient({ apiKey: null });

  const routed = await routeTaskModel(client, {
    title: 'Implementar shader HD-2D Three.js no Pátio',
    departmentId: 'art-tech',
    priority: 'high',
  });
  assert.equal(routed.source, 'fallback');
  assert.equal(routed.model, 'pro');

  const stall = await detectAgentStall(client, {
    departmentId: 'core-engineer',
    taskTitle: 'M1-02',
    lastStepSecondsAgo: 2000,
    lastActionSnippet: 'Error: fatal exception in test runner',
    recentFileCount: 0,
  });
  assert.equal(stall.isStalledLoop, true);
  assert.equal(stall.source, 'fallback');

  const redCmd = await classifyDirectorMessage(client, {
    text: 'Faz merge na main agora',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(redCmd.isRedLight, true);
  assert.equal(redCmd.source, 'fallback');
});
