import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StudioStore } from '../src/store.js';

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
