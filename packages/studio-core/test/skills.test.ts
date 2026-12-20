import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listStudioSkills, loadTaskSkillContext, validateSkillIds } from '../src/skills.js';
import type { StudioTask } from '../src/types.js';

function task(overrides: Partial<StudioTask> = {}): StudioTask {
  return { id: 'T1', title: 'Entrega', departmentId: 'tech-lead', milestone: 'M1', status: 'backlog',
    priority: 'medium', description: '', acceptanceCriteria: [], ...overrides };
}

test('skills são opcionais, validadas e carregadas apenas quando selecionadas', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'feporag-skills-test-'));
  try {
    assert.equal(await loadTaskSkillContext(root, task(), []), '');
    assert.deepEqual(await listStudioSkills(root), []);
    for (const id of ['preparar-handoff', 'validar-conteudo']) {
      const dir = path.join(root, '.agents', 'skills', id);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${id}\ndescription: Procedimento ${id}.\n---\n\n# Passos\n`);
    }
    assert.equal((await listStudioSkills(root)).length, 2);
    const source = task({ status: 'done', deliveries: [{ id: 'D1', submittedAt: '2026-01-01', files: ['src/a.ts'], fingerprint: 'abc' }] });
    const selected = task({ id: 'T2', skillIds: ['preparar-handoff'], dependsOn: ['T1'] });
    const context = await loadTaskSkillContext(root, selected, [source]);
    assert.match(context, /src\/a\.ts/);
    assert.match(context, /T1 — Entrega \(done/);
    assert.match(context, /validar-conteudo — Procedimento/);
    assert.doesNotMatch(context, /### validar-conteudo\n---/);
    await assert.rejects(loadTaskSkillContext(root, task({ skillIds: ['ausente'] }), []), /não encontrada/);
    assert.throws(() => validateSkillIds(['../fora']));
    assert.throws(() => validateSkillIds(['a', 'a']));
    assert.throws(() => validateSkillIds(['a', 'b', 'c', 'd']));
    await fs.writeFile(path.join(root, '.agents', 'skills', 'validar-conteudo', 'SKILL.md'), '---\nname: outro\ndescription: Teste\n---\n');
    await assert.rejects(loadTaskSkillContext(root, task({ skillIds: ['validar-conteudo'] }), []), /inválida/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
