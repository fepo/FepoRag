import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StudioStore } from '../../../packages/studio-core/dist/src/index.js';
import { JevClient } from '../../../packages/studio-jev/dist/src/index.js';
import { DirectorBotEngine } from '../dist/bot-engine.js';
import {
  countEmptyDeliveryRetries,
  prioritizeDispatchCandidates,
  runCronosDispatchCycle,
  type AntigravityConversationPayload,
} from '../dist/cronos-dispatcher.js';
import { parseAutonomyPlan } from '../dist/autonomy.js';
import type { TelegramInlineButton, TelegramTransport } from '../dist/telegram.js';

interface SentMessage {
  chatId: string | number;
  text: string;
  buttons?: TelegramInlineButton[][];
}

function createFakeTelegram(): {
  transport: TelegramTransport;
  sent: SentMessage[];
  edited: Array<{ messageId: number; text: string }>;
  answers: string[];
} {
  const sent: SentMessage[] = [];
  const edited: Array<{ messageId: number; text: string }> = [];
  const answers: string[] = [];

  const transport: TelegramTransport = {
    async sendMessage(chatId, text, buttons) {
      sent.push({ chatId, text, buttons });
      return { message_id: sent.length };
    },
    async editMessageText(_chatId, messageId, text) {
      edited.push({ messageId, text });
    },
    async answerCallbackQuery(_id, text) {
      answers.push(text ?? '');
    },
  };

  return { transport, sent, edited, answers };
}

async function createTempFixture(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'feporag-director-bot-'));
  await fs.mkdir(path.join(root, 'studio', 'board'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio', 'inbox-director'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio', 'showcases'), { recursive: true });
  await fs.mkdir(path.join(root, 'docs'), { recursive: true });

  const departments = [
    'tech-lead',
    'core-engineer',
    'art-tech',
    'ui-designer',
    'game-designer',
    'qa-engineer',
    'ops-watcher',
  ];

  for (const id of departments) {
    const dir = path.join(root, 'studio', 'departments', id);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'IDENTITY.md'), `# ${id}\nRegras base.\n`, 'utf-8');
    await fs.writeFile(path.join(dir, 'MEMORY.md'), `# Memória ${id}\n## Nota\nDetalhes.\n`, 'utf-8');
    await fs.writeFile(path.join(dir, 'RETROSPECTIVES.md'), `# Retro ${id}\n`, 'utf-8');
  }

  await fs.writeFile(path.join(root, 'studio', 'company-charter.md'), '# Charter\n', 'utf-8');
  await fs.writeFile(
    path.join(root, 'docs', '04-direcao-de-arte.md'),
    '# Direção de Arte\nHD-2D com NearestFilter e lanternas quentes.\n',
    'utf-8',
  );
  await fs.writeFile(
    path.join(root, 'docs', '05-alquimia.md'),
    '# Alquimia\nPoções de mana e receitas herbais.\n',
    'utf-8',
  );

  await fs.writeFile(
    path.join(root, 'studio', 'org-chart.json'),
    JSON.stringify(
      {
        studioName: 'FepoRag Test',
        director: 'Felipe',
        currentMilestone: 'Milestone 1',
        autonomyMode: 'sprints-with-traffic-light',
        selfImprovementMode: 'controlled-director-approval',
        departments: departments.map((id) => ({
          id,
          agentName: id === 'art-tech' ? 'Lyra' : id,
          title: id,
          emoji: '✨',
          color: '#fff',
          status: 'idle',
          mission: `Missão de ${id}`,
          ownedPaths: id === 'art-tech' ? ['apps/client/renderer/'] : [],
          restrictedPaths: [],
        })),
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(root, 'studio', 'board', 'tasks.json'),
    JSON.stringify(
      {
        updatedAt: '2026-12-19T00:00:00.000Z',
        tasks: [
          {
            id: 'M1-01',
            title: 'Contratos base',
            departmentId: 'tech-lead',
            parentAgentId: 'ops-watcher',
            milestone: 'Milestone 1',
            status: 'done',
            priority: 'high',
            acceptedByDirector: true,
            dependsOn: [],
            description: 'Concluído',
            acceptanceCriteria: [],
          },
          {
            id: 'M1-03',
            title: 'Montar cena HD-2D com lanternas',
            departmentId: 'art-tech',
            parentAgentId: 'tech-lead',
            milestone: 'Milestone 1',
            status: 'backlog',
            priority: 'high',
            acceptedByDirector: true,
            dependsOn: ['M1-01'],
            description: 'Cena Three.js HD-2D com NearestFilter e lanternas quentes.',
            acceptanceCriteria: ['60 FPS'],
          },
        ],
      },
      null,
      2,
    ),
    'utf-8',
  );

  await fs.writeFile(
    path.join(root, 'studio', 'inbox-director', 'items.json'),
    JSON.stringify({ updatedAt: '2026-12-19T00:00:00.000Z', items: [] }, null, 2),
    'utf-8',
  );
  await fs.writeFile(
    path.join(root, 'studio', 'showcases', 'items.json'),
    JSON.stringify({ updatedAt: '2026-12-19T00:00:00.000Z', items: [] }, null, 2),
    'utf-8',
  );

  return root;
}

test('FepoBot watcher pushes cards once and inline approval updates IDENTITY.md + dispatch queue', async () => {
  const root = await createTempFixture();
  try {
    const store = new StudioStore(root);
    const jev = new JevClient({ apiKey: null });
    const fakeTg = createFakeTelegram();
    const bot = new DirectorBotEngine({
      store,
      jev,
      telegram: fakeTg.transport,
      directorTelegramId: '999001',
      stateFilePath: path.join(root, '.bot-state.json'),
    });

    const item = await store.postInboxItem({
      type: 'self-improvement',
      departmentId: 'art-tech',
      title: 'Testar contraste noturno',
      summary: 'Sempre testar contraste com lanternas.',
      proposedIdentityRule: 'Validar contraste noturno antes do Showcase.',
    });

    const firstPoll = await bot.pollStudioNotifications();
    assert.equal(firstPoll.inboxSent, 1);
    assert.equal(fakeTg.sent.length, 1);

    // Second poll must not duplicate notification
    const secondPoll = await bot.pollStudioNotifications();
    assert.equal(secondPoll.inboxSent, 0);

    // Unauthorized user tap must be blocked
    await bot.handleCallbackQuery({
      id: 'cb-bad',
      from: { id: 123456 },
      data: `inb:ok:${item.id}`,
    });
    assert.match(fakeTg.answers.at(-1) ?? '', /restrito/i);

    // Authorized Director tap resolves inbox, updates IDENTITY.md, and enqueues dispatch
    await bot.handleCallbackQuery({
      id: 'cb-ok',
      from: { id: 999001 },
      message: { message_id: 1, chat: { id: 999001, type: 'private' } },
      data: `inb:ok:${item.id}`,
    });

    const docs = await store.readDepartmentDocs('art-tech');
    assert.match(docs.identity, /Validar contraste noturno/);

    const queue = await store.readDispatchQueue();
    assert.equal(queue.items.length, 1);
    assert.equal(queue.items[0]?.departmentId, 'art-tech');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('FepoBot enforces Red-Light PIN confirmation on high-risk commands', async () => {
  const root = await createTempFixture();
  try {
    const store = new StudioStore(root);
    const jev = new JevClient({ apiKey: null });
    const fakeTg = createFakeTelegram();
    const bot = new DirectorBotEngine({
      store,
      jev,
      telegram: fakeTg.transport,
      directorTelegramId: '999001',
      stateFilePath: path.join(root, '.bot-state.json'),
    });

    await bot.handleMessage({
      message_id: 10,
      from: { id: 999001 },
      chat: { id: 999001, type: 'private' },
      text: 'Faz merge na main e deleta o antigo',
    });

    const lastMsg = fakeTg.sent.at(-1);
    assert.ok(lastMsg);
    assert.match(lastMsg.text, /SEMÁFORO VERMELHO/);
    const pinMatch = lastMsg.text.match(/CONFIRMAR (\d{4})/);
    assert.ok(pinMatch);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Cronos dispatcher routes model, prunes context, dispatches via ConversationService, and respects pause', async () => {
  const root = await createTempFixture();
  try {
    const store = new StudioStore(root);
    const jev = new JevClient({ apiKey: null });
    const createdConversations: AntigravityConversationPayload[] = [];

    // Dry run first should not mutate state
    const dryReport = await runCronosDispatchCycle({
      store,
      jev,
      dryRun: true,
    });
    assert.equal(dryReport.actions.length, 1);
    assert.equal(dryReport.actions[0]?.departmentId, 'art-tech');
    assert.equal(dryReport.actions[0]?.outcome, 'dry_run');

    // Live dispatch with mocked ConversationService
    const liveReport = await runCronosDispatchCycle({
      store,
      jev,
      projectId: 'proj-feporag',
      conversationClient: {
        async createConversation(payload) {
          createdConversations.push(payload);
          return 'conv-lyra-123';
        },
      },
    });

    assert.equal(liveReport.actions.length, 1);
    assert.equal(liveReport.actions[0]?.outcome, 'dispatched');
    assert.equal(liveReport.actions[0]?.conversationId, 'conv-lyra-123');
    assert.equal(createdConversations.length, 1);
    assert.equal(createdConversations[0]?.model, 'pro'); // HD-2D + Three.js -> pro
    assert.match(createdConversations[0]?.prompt[0]?.text ?? '', /M1-03/);

    const org = await store.readOrgChart();
    const lyra = org.departments.find((d) => d.id === 'art-tech');
    assert.equal(lyra?.status, 'working');
    assert.equal(lyra?.activeConversationId, 'conv-lyra-123');
    assert.equal(lyra?.activeTaskId, 'M1-03');

    const tasks = await store.readTasks();
    assert.equal(tasks.find((t) => t.id === 'M1-03')?.status, 'in_progress');

    // Pause prevents further dispatches
    await store.setStudioPaused(true);
    const pausedReport = await runCronosDispatchCycle({ store, jev });
    assert.equal(pausedReport.paused, true);
    assert.equal(pausedReport.actions.length, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Cronos protects working departments with recent files but does not block idle ones', async () => {
  const root = await createTempFixture();
  try {
    const store = new StudioStore(root);
    const jev = new JevClient({ apiKey: null });

    // Create a fresh file in tech-lead's owned folder while tech-lead is idle/reviewing
    await fs.mkdir(path.join(root, 'packages', 'shared'), { recursive: true });
    await fs.writeFile(path.join(root, 'packages', 'shared', 'index.ts'), 'export {};\n', 'utf-8');

    // Mark tech-lead as reviewing (finished) and core-engineer as working with recent file touch
    await store.updateDepartmentStatus('tech-lead', 'reviewing');
    await store.updateDepartmentStatus('core-engineer', 'working', { activeTaskId: 'M1-02' });

    const report = await runCronosDispatchCycle({
      store,
      jev,
      dryRun: true,
      maxConcurrent: 2,
    });

    // art-tech (M1-03) must still be eligible for dispatch even though tech-lead touched files recently
    const lyraAction = report.actions.find((a) => a.departmentId === 'art-tech');
    assert.ok(lyraAction);
    assert.equal(lyraAction.outcome, 'dry_run');
    assert.equal(lyraAction.taskId, 'M1-03');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('FepoBot CTO seeds silently on boot and proactively sends executive report when a task enters review', async () => {
  const root = await createTempFixture();
  try {
    const store = new StudioStore(root);
    const jev = new JevClient({ apiKey: null });
    const fakeTg = createFakeTelegram();
    const bot = new DirectorBotEngine({
      store,
      jev,
      telegram: fakeTg.transport,
      directorTelegramId: '999001',
      stateFilePath: path.join(root, '.bot-state.json'),
    });

    // Boot poll seeds snapshots without spamming old tasks
    const boot = await bot.pollStudioNotifications();
    assert.equal(boot.ctoReportSent, false);
    assert.equal(fakeTg.sent.length, 0);

    // Lyra finishes M1-03 and moves it to review
    await store.upsertTask({
      id: 'M1-03',
      title: 'Montar cena HD-2D com lanternas',
      departmentId: 'art-tech',
      status: 'review',
    });

    const progressPoll = await bot.pollStudioNotifications();
    assert.equal(progressPoll.ctoReportSent, true);
    const reportMsg = fakeTg.sent.at(-1);
    assert.ok(reportMsg);
    assert.match(reportMsg.text, /RELATÓRIO DO CTO/);
    assert.match(reportMsg.text, /M1-03/);

    // /cto command works on demand
    await bot.handleMessage({
      message_id: 22,
      from: { id: 999001 },
      chat: { id: 999001, type: 'private' },
      text: '/cto',
    });
    assert.match(fakeTg.sent.at(-1)?.text ?? '', /RELATÓRIO DO CTO/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('prioritizeDispatchCandidates keeps recovering first and urgent peer messages ahead of admin chatter', () => {
  const ordered = prioritizeDispatchCandidates([
    { departmentId: 'ui-designer', task: null, queueItem: null },
    { departmentId: 'core-engineer', task: null, queueItem: null, urgentPeer: true },
    { departmentId: 'art-tech', task: { id: 'M2-10' } as never, queueItem: null },
    { departmentId: 'tech-lead', task: null, queueItem: null, recovering: true },
  ]);
  assert.deepEqual(
    ordered.map((c) => c.departmentId),
    ['tech-lead', 'core-engineer', 'art-tech', 'ui-designer'],
  );
});

test('countEmptyDeliveryRetries tracks only empty-delivery messages for the given task', () => {
  const count = countEmptyDeliveryRetries(
    [
      { id: 'MSG-1', from: 'world-builder', to: 'world-builder', kind: 'tech_escalation', status: 'open', taskId: 'M2-05', title: 'Entrega sem arquivos registrados em M2-05', body: '', createdAt: '' },
      { id: 'MSG-2', from: 'world-builder', to: 'world-builder', kind: 'tech_escalation', status: 'resolved', taskId: 'M2-05', title: 'Entrega sem arquivos registrados em M2-05', body: '', createdAt: '' },
      { id: 'MSG-3', from: 'ui-designer', to: 'ui-designer', kind: 'tech_escalation', status: 'open', taskId: 'M2-06', title: 'Entrega sem arquivos registrados em M2-06', body: '', createdAt: '' },
    ],
    'M2-05',
  );
  assert.equal(count, 2);
});

test('parseAutonomyPlan accepts item-designer tasks for items.json', () => {
  const plan = parseAutonomyPlan(
    JSON.stringify({
      tasks: [
        {
          departmentId: 'item-designer',
          title: 'Adicionar pocao lunar ao catalogo',
          description: 'Inserir item consumivel em items.json para o Anel 2.',
          targetFiles: ['packages/content/items.json'],
          acceptanceCriteria: ['Schema JSON valido'],
          after: [],
        },
      ],
      question: null,
    }),
    [
      {
        id: 'item-designer',
        agentName: 'Kira',
        title: 'Artesa',
        emoji: '🏺',
        color: '#eab308',
        status: 'idle',
        defaultModelTier: 'flash_lite',
        delegatesTo: [],
        mission: 'Itens',
        ownedPaths: ['packages/content/items.json', 'apps/client/src/sprites/items/'],
        restrictedPaths: ['packages/game-core/'],
      },
    ],
    [],
    new Set(),
  );
  assert.equal(plan.tasks.length, 1);
  assert.equal(plan.tasks[0]?.departmentId, 'item-designer');
});
