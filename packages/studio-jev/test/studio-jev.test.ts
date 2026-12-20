import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JevClient,
  classifyDirectorMessage,
  detectAgentStall,
  evaluateProgressWorthReporting,
  evaluateSprintImprovements,
  evaluateTrafficLight,
  inferTechnicalOwner,
  pruneContextBlocks,
  reviewCodeChanges,
  routeTaskModel,
  splitMarkdownBlocks,
  triageDirectorInboxItem,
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

  // Director rule: documentation updates always route to flash_lite deterministically
  const docDecision = await routeTaskModel(client, {
    title: 'Atualizar documentação em docs/08 e README.md',
    departmentId: 'tech-lead',
    priority: 'high',
    description: 'Sincronizar README e docs de operação.',
  });
  assert.equal(called, false);
  assert.equal(docDecision.model, 'flash_lite');
  assert.equal(docDecision.source, 'deterministic');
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

test('evaluateProgressWorthReporting filters noisy micro-updates and reports meaningful deliveries via Jev', async () => {
  const client = new JevClient({
    apiKey: 'typesafe_test_key',
    fetchFn: createMockFetch(() => ({
      model: 'jev-1.16.0',
      answers: {
        worth_reporting: { type: 'noul', noul: 0.88 },
        usefulness: { type: 'score', score: 2.4, confidence: 0.9 },
      },
      usage: { input_tokens: 180, output_tokens: 0 },
    })),
  });

  const decision = await evaluateProgressWorthReporting(client, {
    milestone: 'Milestone 1',
    events: [
      {
        kind: 'task_review',
        departmentId: 'art-tech',
        taskId: 'M1-03',
        title: 'Cena HD-2D Pátio das Lanternas pronta para revisão',
      },
    ],
    minutesSinceLastReport: 12,
    activeDepartmentsCount: 2,
    completedOrReviewTasksCount: 5,
    totalTasksCount: 6,
  });

  assert.equal(decision.shouldReport, true);
  assert.equal(decision.source, 'jev');
  assert.ok(decision.usefulnessScore >= 2.0);

  // Offline minor single task_started within cooldown waits for batching
  const offline = new JevClient({ apiKey: null });
  const quiet = await evaluateProgressWorthReporting(offline, {
    milestone: 'Milestone 1',
    events: [
      {
        kind: 'task_started',
        departmentId: 'ui-designer',
        taskId: 'M1-04',
        title: 'HUD base iniciada',
      },
    ],
    minutesSinceLastReport: 3,
    activeDepartmentsCount: 2,
    completedOrReviewTasksCount: 3,
    totalTasksCount: 6,
  });
  assert.equal(quiet.shouldReport, false);
});

test('reviewCodeChanges blocks DOM leaks in game-core deterministically and scores diffs via Jev', async () => {
  const offline = new JevClient({ apiKey: null });
  const domLeak = await reviewCodeChanges(offline, {
    departmentId: 'core-engineer',
    ownedPaths: ['packages/game-core/'],
    restrictedPaths: ['apps/client/'],
    touchedPaths: ['packages/game-core/src/simulation/engine.ts'],
    summary: 'Accidental window access',
    diffExcerpt: '+ const w = window.innerWidth;',
  });
  assert.equal(domLeak.verdict, 'request_changes');
  assert.ok(domLeak.findings.some((f) => f.includes('DOM')));

  const client = new JevClient({
    apiKey: 'typesafe_test_key',
    fetchFn: createMockFetch((body) => {
      const q = body.questions as Record<string, unknown>;
      if ('dead_code_risk' in q) {
        return {
          model: 'jev-1.16.0',
          answers: {
            dead_code_risk: { type: 'noul', noul: 0.12 },
            architecture_drift: { type: 'noul', noul: 0.08 },
            verdict: { type: 'choice', choice: 'approve', confidence: 0.94, probabilities: { approve: 0.94 } },
          },
          usage: { input_tokens: 220, output_tokens: 0 },
        };
      }
      return {
        model: 'jev-1.16.0',
        answers: {
          pillar_change: { type: 'noul', noul: 0.05 },
          prompt_injection: { type: 'noul', noul: 0.01 },
          needs_director: { type: 'noul', noul: 0.04 },
        },
        usage: { input_tokens: 150, output_tokens: 0 },
      };
    }),
  });

  const clean = await reviewCodeChanges(client, {
    departmentId: 'ui-designer',
    ownedPaths: ['apps/client/src/ui/'],
    restrictedPaths: ['packages/game-core/'],
    touchedPaths: ['apps/client/src/ui/hud.css'],
    summary: 'Increase tooltip z-index above combat log',
    diffExcerpt: '+ .feporag-tooltip { z-index: 60; }',
  });
  assert.equal(clean.verdict, 'approve');
  assert.equal(clean.recommendedReviewer, 'ux-reviewer');
  assert.equal(clean.source, 'jev');
});

test('evaluateSprintImprovements surfaces IDENTITY.md candidates and idle agents', async () => {
  const client = new JevClient({
    apiKey: 'typesafe_test_key',
    fetchFn: createMockFetch(() => ({
      model: 'jev-1.16.0',
      answers: {
        sprint_health: { type: 'score', score: 2.7, confidence: 0.9 },
        promote_0: { type: 'noul', noul: 0.85 },
      },
      usage: { input_tokens: 240, output_tokens: 0 },
    })),
  });

  const report = await evaluateSprintImprovements(client, {
    milestone: 'Milestone 1',
    readyBacklogTaskIds: ['M1-P1'],
    stalledTaskIds: [],
    departments: [
      {
        departmentId: 'ux-reviewer',
        agentName: 'Iris',
        activeTasks: 0,
        reviewTasks: 1,
        doneTasks: 1,
        backlogTasks: 0,
        retrospectiveExcerpt:
          '- **Lição aplicada:** Sempre inspecionar no navegador real com modelo flash antes de declarar UX fechada.',
      },
      {
        departmentId: 'core-engineer',
        agentName: 'Kael',
        activeTasks: 0,
        reviewTasks: 0,
        doneTasks: 0,
        backlogTasks: 0,
        retrospectiveExcerpt: '',
      },
    ],
  });

  assert.equal(report.source, 'jev');
  assert.ok(report.healthScore >= 2.5);
  assert.deepEqual(report.idleDepartments, ['core-engineer']);
  assert.equal(report.identityCandidates.length, 1);
  assert.equal(report.identityCandidates[0]?.departmentId, 'ux-reviewer');
});

test('routeTaskModel routes playtester to flash_lite and classifyDirectorMessage detects Ragnarok playtest prompts', async () => {
  const jev = new JevClient({ apiKey: null });
  const routing = await routeTaskModel(jev, {
    id: 'PT-01',
    title: 'Playtest ativo de hitbox e jogabilidade',
    departmentId: 'playtester',
    priority: 'medium',
  });
  assert.equal(routing.model, 'flash_lite');
  assert.equal(routing.source, 'deterministic');

  const msg = await classifyDirectorMessage(jev, {
    text: 'Ronan, rode um playtest de hitbox e jogabilidade estilo Ragnarok',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(msg.departmentId, 'playtester');
});

test('routeTaskModel routes item-designer to flash_lite and classifyDirectorMessage detects item design prompts', async () => {
  const offline = new JevClient({ apiKey: null });
  const routed = await routeTaskModel(offline, {
    title: 'Criar ícones pixel-art das varinhas iniciais',
    departmentId: 'item-designer',
  });
  assert.equal(routed.model, 'flash_lite');

  const msg = await classifyDirectorMessage(offline, {
    text: 'pede para a Kira criar imagem de item e lore das relíquias',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(msg.departmentId, 'item-designer');
});

test('triageDirectorInboxItem routes operational errors to technical owners and preserves director decisions', async () => {
  const offline = new JevClient({ apiKey: null });

  const npmErr = await triageDirectorInboxItem(offline, {
    id: 'INB-023',
    type: 'question',
    departmentId: 'qa-engineer',
    title: '[Executor] codex interrompido: DSP-055',
    summary: "Falha ao preparar dependências offline. npm error code ENOTCACHED request to https://registry.npmjs.org/zod failed. Worktree preservada em C:\\Temp\\feporag-task-DIGKFJ\\checkout.",
  });
  assert.equal(npmErr.route, 'agent_remediation');
  assert.equal(npmErr.ownerDepartmentId, 'tech-lead');
  assert.equal(npmErr.shouldCreateTask, true);

  const hudErr = await triageDirectorInboxItem(offline, {
    id: 'INB-012',
    type: 'question',
    departmentId: 'qa-engineer',
    title: '[Executor] ollama interrompido: DSP-020',
    summary: 'O typecheck falhou devido a erros de tipo em src/ui/HudOverlay.tsx.',
  });
  assert.equal(hudErr.route, 'agent_remediation');
  assert.equal(hudErr.ownerDepartmentId, 'ui-designer');
  assert.equal(hudErr.shouldCreateTask, true);

  const busyErr = await triageDirectorInboxItem(offline, {
    id: 'INB-019',
    type: 'question',
    departmentId: 'tech-lead',
    title: '[Executor] ollama interrompido: DSP-051',
    summary: 'Qwen local ocupado. Worktree preservada.',
  });
  assert.equal(busyErr.route, 'agent_remediation');
  assert.equal(busyErr.shouldCreateTask, false);

  const reviewCfg = await triageDirectorInboxItem(offline, {
    id: 'INB-018',
    type: 'question',
    departmentId: 'ux-reviewer',
    title: '[Revisão] TSK-010 precisa de decisão',
    summary: 'Faltam política técnica, critérios ou verificações aplicáveis para aceite automático.',
  });
  assert.equal(reviewCfg.route, 'agent_remediation');
  assert.equal(reviewCfg.ownerDepartmentId, 'tech-lead');
  assert.equal(reviewCfg.category, 'review_config');
  assert.equal(reviewCfg.shouldCreateTask, true);

  const approval = await triageDirectorInboxItem(offline, {
    id: 'INB-002',
    type: 'approval',
    departmentId: 'tech-lead',
    title: 'Sinal verde para Milestone 1',
    summary: 'Podemos abrir a Milestone 1?',
  });
  assert.equal(approval.route, 'director');

  const selfImp = await triageDirectorInboxItem(offline, {
    id: 'INB-099',
    type: 'self-improvement',
    departmentId: 'art-tech',
    title: 'Regra de contraste',
    summary: 'Validar lanternas à noite.',
  });
  assert.equal(selfImp.route, 'director');

  const loreQ = await triageDirectorInboxItem(offline, {
    id: 'INB-001',
    type: 'question',
    departmentId: 'game-designer',
    title: 'Validação dos nomes oficiais de Lore e Classes',
    summary: 'Você aprova os nomes das 4 Casas e 5 Classes propostas?',
  });
  assert.equal(loreQ.route, 'director');

  const strategicAutonomy = await triageDirectorInboxItem(offline, {
    type: 'question',
    departmentId: 'tech-lead',
    title: '[Autonomia] Decisão do Diretor',
    summary: 'Devemos priorizar o Anel 2 ou o sistema de Alquimia nesta Milestone?',
  });
  assert.equal(strategicAutonomy.route, 'director');

  assert.equal(inferTechnicalOwner('Erro em packages/game-core/src/simulation/engine.ts'), 'core-engineer');
  assert.equal(inferTechnicalOwner('Erro em apps/client/src/sprites/hero.png'), 'pixel-artist');
  assert.equal(inferTechnicalOwner('Erro em apps/client/src/audio/sfx.ts'), 'audio-designer');
  assert.equal(inferTechnicalOwner('Erro em packages/content/maps.json'), 'world-builder');
  assert.equal(inferTechnicalOwner('Erro em packages/content/items.json'), 'item-designer');
  assert.equal(inferTechnicalOwner('Erro em apps/client/src/sprites/items/wand.ts'), 'item-designer');
  assert.equal(inferTechnicalOwner('Erro em packages/content/spells.json'), 'game-designer');
  assert.equal(inferTechnicalOwner('Nenhuma atividade encontrada em docs/reviews/ sobre contraste visual'), 'ux-reviewer');
  assert.equal(inferTechnicalOwner('Nenhuma atividade encontrada em docs/reviews/'), 'repo-auditor');
  assert.equal(inferTechnicalOwner('Conflito na integração de tests/qa-checks.js'), 'qa-engineer');
});

test('classifyDirectorMessage treats "quero saber da agencia" as status_report instead of create_task', async () => {
  const offline = new JevClient({ apiKey: null });
  const msg = await classifyDirectorMessage(offline, {
    text: 'quero saber da agencia',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(msg.intent, 'status_report');
});

test('classifyDirectorMessage handles DeepSeek mode, Cronos, planning, unblock, approve task, and avoids bogus create_task', async () => {
  const offline = new JevClient({ apiKey: null });

  const question = await classifyDirectorMessage(offline, {
    text: 'Não quero ninguém parado, estão todos usando modelo deepseek?',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.notEqual(question.intent, 'create_task');
  assert.notEqual(question.intent, 'switch_deepseek_mode');

  const switchDs = await classifyDirectorMessage(offline, {
    text: 'Ativa o modo deepseek gratuito agora',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(switchDs.intent, 'switch_deepseek_mode');

  const switchAuto = await classifyDirectorMessage(offline, {
    text: 'Volta pro modo auto gemini',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(switchAuto.intent, 'switch_auto_mode');

  const runCronos = await classifyDirectorMessage(offline, {
    text: 'Roda o ciclo do cronos agora',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(runCronos.intent, 'run_cronos');

  const planSprint = await classifyDirectorMessage(offline, {
    text: 'Planeja novas tarefas da sprint',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(planSprint.intent, 'plan_sprint');

  const unblock = await classifyDirectorMessage(offline, {
    text: 'Destrava a lyra',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(unblock.intent, 'unblock_department');
  assert.equal(unblock.departmentId, 'art-tech');

  const approveTask = await classifyDirectorMessage(offline, {
    text: 'Aprova a tarefa AUT-123-1',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(approveTask.intent, 'approve_task');
  assert.equal(approveTask.targetId, 'AUT-123-1');

  const menu = await classifyDirectorMessage(offline, {
    text: 'menu',
    openInbox: [],
    pendingShowcases: [],
  });
  assert.equal(menu.intent, 'show_menu');
});
