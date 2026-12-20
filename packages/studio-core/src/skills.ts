import fs from 'node:fs/promises';
import path from 'node:path';
import type { StudioTask } from './types.js';

export function validateSkillIds(ids: string[]): void {
  if (ids.length > 3 || new Set(ids).size !== ids.length || ids.some((id) => !/^[a-z][a-z0-9-]{0,63}$/.test(id))) {
    throw new Error('Informe até três IDs de skills distintos, em letras minúsculas e hífens.');
  }
}

function skillMetadata(content: string, id: string): { name: string; description: string } {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
  const name = frontmatter && /^name:[ \t]*([^\r\n]+)$/m.exec(frontmatter)?.[1]?.trim();
  const match = frontmatter && /^description:[ \t]*([^\r\n]*)([\s\S]*)$/m.exec(frontmatter);
  const description = match && (/^[>|][+-]?$/.test(match[1]!.trim())
    ? match[2]!.split(/\r?\n/).filter((line) => /^[ \t]+\S/.test(line)).map((line) => line.trim()).join(' ')
    : match[1]!.trim());
  if (name !== id || !description || content.length > 4000) throw new Error(`Skill inválida ou muito extensa: ${id}.`);
  return { name, description: description.slice(0, 300) };
}

export async function listStudioSkills(root: string): Promise<Array<{ name: string; description: string }>> {
  const directory = path.join(root, '.agents', 'skills');
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  const result: Array<{ name: string; description: string }> = [];
  for (const entry of entries.filter((item) => item.isDirectory() && /^[a-z][a-z0-9-]{0,63}$/.test(item.name)).sort((a, b) => a.name.localeCompare(b.name))) {
    const content = await fs.readFile(path.join(directory, entry.name, 'SKILL.md'), 'utf8');
    result.push(skillMetadata(content, entry.name));
  }
  return result;
}

export async function loadTaskSkillContext(root: string, task: StudioTask | null | undefined, tasks: readonly StudioTask[]): Promise<string> {
  const ids = task?.skillIds ?? [];
  if (!ids.length) return '';
  validateSkillIds(ids);
  const sections: string[] = [];
  for (const id of ids) {
    const file = path.join(root, '.agents', 'skills', id, 'SKILL.md');
    const content = await fs.readFile(file, 'utf8').catch(() => {
      throw new Error(`Skill não encontrada ou ilegível: ${id}.`);
    });
    skillMetadata(content, id);
    sections.push(`### ${id}\n${content}`);
  }
  if (ids.includes('planejar-tarefa') || ids.includes('preparar-handoff')) {
    const catalog = await listStudioSkills(root);
    sections.push(`### Catálogo de skills disponíveis\n${catalog.map((skill) => `- ${skill.name} — ${skill.description}`).join('\n')}`);
  }
  if (ids.includes('preparar-handoff') && task?.dependsOn?.length) {
    const handoffs = task.dependsOn.map((id) => {
      const source = tasks.find((item) => item.id === id);
      if (!source) return `${id} — tarefa de origem não encontrada.`;
      const delivery = source.deliveries?.at(-1);
      return [
        `${source.id} — ${source.title} (${source.status}, setor ${source.departmentId})`,
        delivery?.files.length ? `Arquivos: ${delivery.files.join(', ')}` : 'Sem arquivos de entrega registrados.',
        delivery?.review ? `Revisão: ${delivery.review.outcome} — ${delivery.review.reason}` : '',
      ].filter(Boolean).join('\n');
    });
    sections.push(`### Entregas de origem\n${handoffs.join('\n\n')}`);
  }
  const context = `### Skills selecionadas para esta tarefa\n${sections.join('\n\n')}`;
  if (context.length > 8000) throw new Error('Skills e entregas de origem excedem o limite de contexto da tarefa.');
  return context;
}
