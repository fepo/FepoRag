import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StudioStore } from '../../../packages/studio-core/dist/src/index.js';
import { runErrorQueueAgent } from '../dist/error-queue-agent.js';

async function createMinimalRepo(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'feporag-errq-'));
  const realStudio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../studio');
  await fs.mkdir(path.join(root, 'studio/board'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio/inbox-director'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio/showcases'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio/departments/ops-watcher'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio/departments/tech-lead'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio/departments/audio-designer'), { recursive: true });
  await fs.mkdir(path.join(root, 'studio/departments/world-builder'), { recursive: true });
  await fs.copyFile(path.join(realStudio, 'org-chart.json'), path.join(root, 'studio/org-chart.json'));
  await fs.writeFile(
    path.join(root, 'studio/board/tasks.json'),
    JSON.stringify({ version: 1, tasks: [] }, null, 2),
  );
  await fs.writeFile(
    path.join(root, 'studio/board/dispatch-queue.json'),
    JSON.stringify({ version: 1, paused: false, items: [] }, null, 2),
  );
  await fs.writeFile(
    path.join(root, 'studio/board/agent-messages.json'),
    JSON.stringify({ version: 1, messages: [] }, null, 2),
  );
  await fs.writeFile(path.join(root, 'studio/inbox-director/items.json'), JSON.stringify([], null, 2));
  await fs.writeFile(path.join(root, 'studio/showcases/items.json'), JSON.stringify([], null, 2));
  return root;
}

test('error-queue-agent reagenda transitórios, encerra superados, isola conflitos e reroteia dono correto', async () => {
  const root = await createMinimalRepo();
  try {
    const store = new StudioStore(root);
    const now = new Date('2026-12-20T12:00:00.000Z');
    const oldTs = '2026-12-18T10:00:00.000Z';

    await store.upsertTask({
      id: 'TSK-BACKLOG',
      title: 'Tarefa em backlog com timeout',
      departmentId: 'world-builder',
      status: 'backlog',
    });
    await store.upsertTask({
      id: 'TSK-DONE',
      title: 'Tarefa já concluída',
      departmentId: 'world-builder',
      status: 'backlog',
    });
    await store.upsertTask({
      id: 'TSK-REVIEW',
      title: 'Tarefa já em revisão',
      departmentId: 'world-builder',
      status: 'backlog',
    });
    await store.upsertTask({
      id: 'TSK-EXHAUST',
      title: 'Tarefa já retentada no limite',
      departmentId: 'world-builder',
      status: 'backlog',
    });
    await store.upsertTask({
      id: 'FIX-TL-123456',
      title: '[AutoFix] Erro no áudio',
      departmentId: 'tech-lead',
      status: 'backlog',
    });
    const tasksFile = path.join(root, 'studio/board/tasks.json');
    const tasksDoc = JSON.parse(await fs.readFile(tasksFile, 'utf8'));
    tasksDoc.tasks.find((t: { id: string; status: string }) => t.id === 'TSK-DONE').status = 'done';
    tasksDoc.tasks.find((t: { id: string; status: string }) => t.id === 'TSK-REVIEW').status = 'review';
    await fs.writeFile(tasksFile, JSON.stringify(tasksDoc, null, 2));

    const d1 = await store.enqueueDispatch({
      kind: 'task_ready',
      departmentId: 'world-builder',
      taskId: 'TSK-BACKLOG',
      summary: 'Executar TSK-BACKLOG',
    });
    await store.updateDispatchItem(d1.id, {
      status: 'failed',
      note: 'The operation was aborted due to timeout',
    });

    const d2 = await store.enqueueDispatch({
      kind: 'task_ready',
      departmentId: 'world-builder',
      taskId: 'TSK-DONE',
      summary: 'Executar TSK-DONE',
    });
    await store.updateDispatchItem(d2.id, {
      status: 'failed',
      note: 'Limite de etapas do agente local atingido.',
    });

    const d3 = await store.enqueueDispatch({
      kind: 'task_ready',
      departmentId: 'world-builder',
      taskId: 'TSK-REVIEW',
      summary: 'Executar TSK-REVIEW',
    });
    await store.updateDispatchItem(d3.id, {
      status: 'failed',
      note: 'The operation was aborted due to timeout',
    });

    const d4 = await store.enqueueDispatch({
      kind: 'task_ready',
      departmentId: 'world-builder',
      taskId: 'TSK-EXHAUST',
      summary: 'Executar TSK-EXHAUST',
    });
    await store.updateDispatchItem(d4.id, {
      status: 'failed',
      note: '[auto-retry:2/2] Limite de etapas do agente local atingido.',
    });

    const d5 = await store.enqueueDispatch({
      kind: 'task_created',
      departmentId: 'world-builder',
      taskId: 'TSK-BACKLOG',
      summary: 'Conflito de mapa',
    });
    await store.updateDispatchItem(d5.id, {
      status: 'failed',
      note: 'Conflito na integração de packages/content/maps.json. Worktree preservada em C:\\temp\\wt.',
    });

    const d6 = await store.enqueueDispatch({
      kind: 'task_created',
      departmentId: 'tech-lead',
      taskId: 'FIX-TL-123456',
      summary: '[AutoFix] Erro no áudio',
    });
    await store.updateDispatchItem(d6.id, {
      status: 'failed',
      note: 'O arquivo audio-manager.ts está em uma área restrita e não posso editá-lo diretamente.',
    });

    const d7 = await store.enqueueDispatch({
      kind: 'inbox_resolved',
      departmentId: 'tech-lead',
      summary: 'Decisão antiga da Inbox',
    });
    await store.updateDispatchItem(d7.id, {
      status: 'failed',
      note: 'Falha ao preparar dependências offline. npm error code ENOTCACHED',
    });

    // Seed messages: one for done task, two duplicates
    await store.postAgentMessage({
      from: 'ops-watcher',
      to: 'world-builder',
      kind: 'tech_escalation',
      taskId: 'TSK-DONE',
      title: 'ollama interrompido em TSK-DONE',
      body: 'Erro transitório',
    });
    await store.postAgentMessage({
      from: 'ops-watcher',
      to: 'tech-lead',
      kind: 'tech_escalation',
      taskId: 'FIX-TL-123456',
      title: 'ollama interrompido em FIX-TL-123456',
      body: 'Aviso antigo',
    });
    await store.postAgentMessage({
      from: 'ops-watcher',
      to: 'tech-lead',
      kind: 'tech_escalation',
      taskId: 'FIX-TL-123456',
      title: 'ollama interrompido em FIX-TL-123456',
      body: 'Aviso recente',
    });

    // Force an old timestamp on one message for coverage sanity
    const msgFile = path.join(root, 'studio/board/agent-messages.json');
    const msgDoc = JSON.parse(await fs.readFile(msgFile, 'utf8'));
    msgDoc.messages[1].createdAt = oldTs;
    msgDoc.messages.push({
      ...msgDoc.messages[1],
      id: 'MSG-DUP',
      createdAt: '2026-12-20T11:00:00.000Z',
      body: 'Aviso recente duplicado',
    });
    await fs.writeFile(msgFile, JSON.stringify(msgDoc, null, 2));

    // Dry-run must NOT mutate state
    const dryReport = await runErrorQueueAgent({ store, dryRun: true, maxRetries: 2, now });
    assert.equal(dryReport.scannedFailedItems, 7);
    assert.equal(dryReport.retried, 1);
    assert.equal(dryReport.rerouted, 1);
    assert.equal(dryReport.skipped, 5);
    assert.equal(dryReport.resolvedMessages, 2);

    const afterDry = await store.readDispatchQueue();
    assert.equal(afterDry.items.filter((i) => i.status === 'failed').length, 7);

    // Real run applies coherent remediation
    const report = await runErrorQueueAgent({ store, dryRun: false, maxRetries: 2, now });
    assert.equal(report.retried, 1);
    assert.equal(report.rerouted, 1);
    assert.equal(report.skipped, 5);
    assert.equal(report.resolvedMessages, 2);

    const queue = await store.readDispatchQueue();
    assert.equal(queue.items.filter((i) => i.status === 'failed').length, 0);
    const retried = queue.items.find((i) => i.id === d1.id)!;
    assert.equal(retried.status, 'pending');
    assert.match(retried.note ?? '', /\[auto-retry:1\/2\]/);

    const conflict = queue.items.find((i) => i.id === d5.id)!;
    assert.equal(conflict.status, 'skipped');
    assert.match(conflict.note ?? '', /Conflito de integração/);

    const rerouted = queue.items.find((i) => i.id === d6.id)!;
    assert.equal(rerouted.status, 'skipped');
    assert.match(rerouted.note ?? '', /audio-designer/);

    const afterMsgs = await store.readAgentMessages();
    const audioEsc = afterMsgs.find((m) => m.to === 'audio-designer' && m.kind === 'tech_escalation');
    assert.ok(audioEsc, 'deve encaminhar escalada para audio-designer');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
