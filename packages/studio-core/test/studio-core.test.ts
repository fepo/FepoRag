import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StudioStore, assertDepartmentId } from '../src/store.js';

async function createTempStudio(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'feporag-studio-core-'));
  await fs.mkdir(path.join(root, 'studio', 'board'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio', 'inbox-director'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio', 'showcases'), { recursive: true });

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
    await fs.writeFile(path.join(dir, 'IDENTITY.md'), `# ${id}\nIdentity text.\n`, 'utf-8');
    await fs.writeFile(path.join(dir, 'MEMORY.md'), `# Memory ${id}\n`, 'utf-8');
    await fs.writeFile(path.join(dir, 'RETROSPECTIVES.md'), `# Retro ${id}\n`, 'utf-8');
  }

  await fs.writeFile(path.join(root, 'studio', 'company-charter.md'), '# Charter\n', 'utf-8');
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
          agentName: id,
          title: id,
          emoji: '⚔️',
          color: '#fff',
          status: 'idle',
          mission: `Mission for ${id}`,
          ownedPaths: [],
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
            title: 'Base contracts',
            departmentId: 'tech-lead',
            parentAgentId: 'ops-watcher',
            milestone: 'Milestone 1',
            status: 'done',
            priority: 'high',
            dependsOn: [],
            description: 'Done task',
            acceptanceCriteria: ['Passes typecheck'],
          },
          {
            id: 'M1-03',
            title: 'HD-2D scene',
            departmentId: 'art-tech',
            parentAgentId: 'tech-lead',
            milestone: 'Milestone 1',
            status: 'backlog',
            priority: 'high',
            dependsOn: ['M1-01'],
            description: 'Build scene',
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

test('StudioStore summary & department scopes avoid loading full studio dump', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    const summary = await store.getSummaryState();
    assert.equal(summary.scope, 'summary');
    assert.equal(summary.departments.length, 7);
    assert.equal(summary.tasks.length, 2);
    assert.equal('departmentDocs' in summary, false);

    const scoped = await store.getDepartmentState('art-tech');
    assert.equal(scoped.scope, 'department');
    assert.equal(scoped.department.id, 'art-tech');
    assert.match(scoped.docs.identity, /# art-tech/);
    assert.equal(scoped.tasks.length, 1);
    assert.equal(scoped.tasks[0]?.id, 'M1-03');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('StudioStore resolves self-improvement inbox, updates IDENTITY.md, and enqueues dispatch', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    const posted = await store.postInboxItem({
      type: 'self-improvement',
      departmentId: 'art-tech',
      title: 'Regra de contraste noturno',
      summary: 'Sempre testar contraste sob lanternas.',
      proposedIdentityRule: 'Validar contraste sob iluminação noturna antes do Showcase.',
    });

    const resolved = await store.resolveInboxItem({
      id: posted.id,
      decision: 'approved',
      reply: 'Aprovado pelo celular.',
    });

    assert.equal(resolved.identityUpdated, true);
    assert.ok(resolved.dispatchItem);
    assert.equal(resolved.dispatchItem?.departmentId, 'art-tech');
    assert.equal(resolved.dispatchItem?.status, 'pending');

    const docs = await store.readDepartmentDocs('art-tech');
    assert.match(docs.identity, /Validar contraste sob iluminação noturna/);

    const queue = await store.readDispatchQueue();
    assert.equal(queue.items.length, 1);
    assert.equal(queue.paused, false);

    await store.setStudioPaused(true);
    const pausedQueue = await store.readDispatchQueue();
    assert.equal(pausedQueue.paused, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('StudioStore deduplicates pending dispatch items and handles showcase review', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    const shw = await store.postShowcase({
      milestone: 'Milestone 1',
      departmentId: 'game-designer',
      title: 'Conteúdo v1',
      summary: '12 feitiços prontos.',
    });

    const res = await store.reviewShowcase({
      id: shw.id,
      status: 'changes_requested',
      feedback: 'Reduzir dano do Raio em 10%.',
    });

    assert.equal(res.item.status, 'changes_requested');
    assert.equal(res.dispatchItem?.departmentId, 'game-designer');

    // Enqueueing same sourceId again updates existing pending item instead of duplicating
    const dup = await store.enqueueDispatch({
      kind: 'showcase_reviewed',
      departmentId: 'game-designer',
      sourceId: shw.id,
      summary: 'Atualizado: reduzir dano do Raio em 12%.',
    });
    assert.equal(dup.id, res.dispatchItem?.id);

    const queue = await store.readDispatchQueue();
    assert.equal(queue.items.length, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('dependencies require completion and report missing references and cycles', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    await store.upsertTask({ id: 'A', title: 'A', departmentId: 'tech-lead', status: 'review' });
    await store.upsertTask({ id: 'B', title: 'B', departmentId: 'tech-lead', dependsOn: ['A'] });
    await store.upsertTask({ id: 'C', title: 'C', departmentId: 'tech-lead', dependsOn: ['D'] });
    await store.upsertTask({ id: 'D', title: 'D', departmentId: 'tech-lead', dependsOn: ['C'] });
    await store.upsertTask({ id: 'E', title: 'E', departmentId: 'tech-lead', dependsOn: ['missing'] });
    let audit = await store.auditBacklog();
    assert.ok(!audit.readyToStart.includes('B'));
    assert.match(audit.blockedDependencies.find((item) => item.taskId === 'C')!.reason, /Ciclo/);
    assert.match(audit.blockedDependencies.find((item) => item.taskId === 'E')!.reason, /inexistente/);
    await store.approveTaskByDirector('A');
    audit = await store.auditBacklog();
    assert.ok(audit.readyToStart.includes('B'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('technical deliveries require fresh evidence and stop after two retries', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    const file = path.join(root, 'feature.ts');
    await fs.writeFile(file, 'first');
    await store.upsertTask({ id: 'T', title: 'T', departmentId: 'core-engineer', status: 'in_progress', acceptanceCriteria: ['Test passes'] });
    await store.configureTaskReview('T', 'technical', ['test']);
    let task = await store.submitTaskDelivery('T', ['feature.ts']);
    const firstId = task.deliveries!.at(-1)!.id;
    assert.equal((await store.submitTaskDelivery('T', ['feature.ts'])).deliveries!.length, 1);
    await fs.writeFile(file, 'changed');
    task = await store.reviewTaskDelivery('T', firstId, [{ check: 'test', exitCode: 0, durationMs: 1 }]);
    assert.equal(task.status, 'backlog');
    for (let i = 0; i < 2; i++) {
      await store.upsertTask({ id: 'T', title: 'T', departmentId: 'core-engineer', status: 'in_progress' });
      task = await store.submitTaskDelivery('T', ['feature.ts']);
      task = await store.reviewTaskDelivery('T', task.deliveries!.at(-1)!.id, [{ check: 'test', exitCode: 1, durationMs: 1 }]);
    }
    assert.equal(task.status, 'review');
    assert.equal(task.deliveries!.at(-1)!.review!.outcome, 'director_required');
    await assert.rejects(store.upsertTask({ id: 'T', title: 'T', departmentId: 'core-engineer', status: 'done' }));
    assert.equal((await store.approveTaskByDirector('T')).status, 'done');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('technical approval requires configured checks and unchanged files', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    await fs.writeFile(path.join(root, 'feature.ts'), 'ok');
    await store.upsertTask({ id: 'T', title: 'T', departmentId: 'core-engineer', status: 'in_progress', acceptanceCriteria: ['Test passes'] });
    await store.configureTaskReview('T', 'technical', ['test']);
    const submitted = await store.submitTaskDelivery('T', ['feature.ts']);
    const reviewed = await store.reviewTaskDelivery('T', submitted.deliveries!.at(-1)!.id, [{ check: 'test', exitCode: 0, durationMs: 1 }]);
    assert.equal(reviewed.status, 'done');
    assert.equal(reviewed.deliveries!.at(-1)!.review!.outcome, 'approved');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('concurrent updates preserve all tasks', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    await Promise.all(Array.from({ length: 12 }, (_, index) => store.upsertTask({
      id: `C${index}`, title: `C${index}`, departmentId: 'core-engineer',
    })));
    const tasks = await store.readTasks();
    assert.equal(tasks.filter((task) => task.id.startsWith('C')).length, 12);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('skills persistem no backlog e não mudam após o início', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    await store.upsertTask({ id: 'SK1', title: 'Conteúdo', departmentId: 'game-designer', skillIds: ['validar-conteudo'] });
    await store.upsertTask({ id: 'SK1', title: 'Conteúdo', departmentId: 'game-designer', status: 'in_progress' });
    assert.deepEqual((await store.readTasks()).find((item) => item.id === 'SK1')?.skillIds, ['validar-conteudo']);
    await assert.rejects(store.upsertTask({ id: 'SK1', title: 'Conteúdo', departmentId: 'game-designer', skillIds: [] }));
    await assert.rejects(store.upsertTask({ id: 'SK2', title: 'Inválida', departmentId: 'game-designer', skillIds: ['../fora'] }));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('playtester é departamento válido e aceita verificação playtest', async () => {
  const root = await createTempStudio();
  try {
    assert.equal(assertDepartmentId('playtester'), 'playtester');
    const store = new StudioStore(root);
    const task = await store.upsertTask({
      id: 'PT-01',
      title: 'Auditar hitboxes dos Prados',
      departmentId: 'playtester',
      acceptanceCriteria: ['Playtest sem falhas críticas'],
      reviewPolicy: 'technical',
      verificationChecks: ['playtest'],
    });
    assert.equal(task.departmentId, 'playtester');
    assert.deepEqual(task.verificationChecks, ['playtest']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('novos produtores, mensagens inter-agentes e roadmap funcionam', async () => {
  const root = await createTempStudio();
  try {
    assert.equal(assertDepartmentId('pixel-artist'), 'pixel-artist');
    assert.equal(assertDepartmentId('audio-designer'), 'audio-designer');
    assert.equal(assertDepartmentId('item-designer'), 'item-designer');
    assert.equal(assertDepartmentId('world-builder'), 'world-builder');
    const store = new StudioStore(root);
    assert.equal(await store.readRoadmap(), null);
    await fs.writeFile(
      path.join(root, 'studio', 'board', 'roadmap.json'),
      JSON.stringify({ updatedAt: new Date().toISOString(), currentMilestone: 'M2', epics: [] }),
    );
    assert.equal((await store.readRoadmap())?.currentMilestone, 'M2');
    const msg = await store.postAgentMessage({
      from: 'playtester',
      to: 'core-engineer',
      kind: 'bug_report',
      title: 'Colisão no portal',
      body: 'Teste reprodutível nos Prados.',
    });
    assert.equal(msg.status, 'open');
    const dup = await store.postAgentMessage({
      from: 'playtester',
      to: 'core-engineer',
      kind: 'bug_report',
      title: 'Colisão no portal',
      body: 'Duplicado.',
    });
    assert.equal(dup.id, msg.id);
    await assert.rejects(() =>
      store.postAgentMessage({ from: 'core-engineer', to: 'core-engineer', kind: 'answer', title: 'X', body: 'Y' }),
    );
    const resolved = await store.resolveAgentMessage({ id: msg.id, reply: 'Corrigido' });
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.reply, 'Corrigido');
    const itemPipeline = await store.createFeaturePipeline({
      templateId: 'new_item_set',
      slug: 'reliquias-m2',
      titlePrefix: 'Relíquias M2',
      milestone: 'M2',
      summary: 'Varinhas e poções das Ruínas.',
    });
    assert.equal(itemPipeline.length, 4);
    assert.equal(itemPipeline[0]?.departmentId, 'item-designer');
    assert.deepEqual(itemPipeline[1]?.dependsOn, [itemPipeline[0]?.id]);
    assert.deepEqual(itemPipeline[2]?.dependsOn, [itemPipeline[0]?.id]);
    assert.deepEqual(itemPipeline[3]?.dependsOn, [itemPipeline[1]?.id, itemPipeline[2]?.id]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('architectSpec, pipelines DAG e compactação de memória funcionam', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    await store.upsertTask({ id: 'SPEC-1', title: 'Iluminação', departmentId: 'art-tech', acceptanceCriteria: ['ok'] });
    const withSpec = await store.saveArchitectSpec('SPEC-1', {
      authoredBy: 'Orion (Gemini Maestro)',
      targetFiles: ['apps/client/src/renderer/day-night.ts'],
      plan: 'Trocar salto booleano por blend smoothstep contínuo.',
    });
    assert.equal(withSpec.architectSpec?.authoredBy, 'Orion (Gemini Maestro)');
    assert.deepEqual(withSpec.architectSpec?.targetFiles, ['apps/client/src/renderer/day-night.ts']);

    const pipeline = await store.createFeaturePipeline({
      templateId: 'new_class',
      slug: 'cronomante',
      titlePrefix: 'Cronomante',
      summary: 'Nova classe temporal.',
    });
    assert.equal(pipeline.length, 6);
    assert.equal(pipeline[0]?.departmentId, 'game-designer');
    assert.deepEqual(pipeline[1]?.dependsOn, [pipeline[0]!.id]);
    assert.equal(pipeline[5]?.dependsOn?.length, 3);
    // Idempotent second call
    const pipelineAgain = await store.createFeaturePipeline({
      templateId: 'new_class',
      slug: 'cronomante',
      titlePrefix: 'Cronomante',
      summary: 'Nova classe temporal.',
    });
    assert.equal(pipelineAgain.length, 6);

    // Memory consolidation dedupes + archives overflow
    const entries = Array.from({ length: 30 }, (_, i) => `### Aprendizado (2026-12-19)\n- Lição única número ${i}`).join('\n\n');
    const memPath = path.join(root, 'studio', 'departments', 'core-engineer', 'MEMORY.md');
    await fs.writeFile(memPath, `# Memória\n\n${entries}\n\n### Aprendizado (2026-12-20)\n- Lição única número 29\n`, 'utf-8');
    await store.consolidateDepartmentMemory('core-engineer');
    const compacted = await fs.readFile(memPath, 'utf-8');
    const archivePath = path.join(root, 'studio', 'archive', 'memory', 'core-engineer-memory-archive.md');
    const archived = await fs.readFile(archivePath, 'utf-8');
    assert.equal((compacted.match(/### Aprendizado/g) ?? []).length, 25);
    assert.ok(archived.includes('Lição única número 0'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('upsertTask permite mover status pós-entrega sem alterar critérios, postInboxItem deduplica self-improvement e getState inclui agentMessages', async () => {
  const root = await createTempStudio();
  try {
    const store = new StudioStore(root);
    await fs.writeFile(path.join(root, 'feature.ts'), 'ok');
    await store.upsertTask({
      id: 'MOVE-1',
      title: 'Mover pós-entrega',
      departmentId: 'core-engineer',
      status: 'in_progress',
      acceptanceCriteria: ['Teste passa'],
      reviewPolicy: 'technical',
      verificationChecks: ['test'],
    });
    await store.submitTaskDelivery('MOVE-1', ['feature.ts']);
    const moved = await store.upsertTask({
      id: 'MOVE-1',
      title: 'Mover pós-entrega',
      departmentId: 'core-engineer',
      status: 'in_progress',
      acceptanceCriteria: ['Teste passa'],
      reviewPolicy: 'technical',
      verificationChecks: ['test'],
    });
    assert.equal(moved.status, 'in_progress');
    await assert.rejects(() =>
      store.upsertTask({
        id: 'MOVE-1',
        title: 'Mover pós-entrega',
        departmentId: 'core-engineer',
        status: 'in_progress',
        acceptanceCriteria: ['Critério alterado'],
      }),
    );

    const first = await store.postInboxItem({
      type: 'self-improvement',
      departmentId: 'tech-lead',
      title: 'Regra A',
      summary: 'Resumo',
      proposedIdentityRule: 'Sempre validar schemas Zod.',
    });
    const dup = await store.postInboxItem({
      type: 'self-improvement',
      departmentId: 'tech-lead',
      title: 'Regra A repetida',
      summary: 'Resumo 2',
      proposedIdentityRule: '  sempre validar schemas zod. ',
    });
    assert.equal(dup.id, first.id);

    const msg = await store.postAgentMessage({
      from: 'qa-engineer',
      to: 'core-engineer',
      kind: 'bug_report',
      title: 'Bug teste',
      body: 'Detalhes.',
    });
    const state = await store.getState();
    assert.ok(Array.isArray(state.agentMessages));
    assert.ok(state.agentMessages!.some((m) => m.id === msg.id));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
