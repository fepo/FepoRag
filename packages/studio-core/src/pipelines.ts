import type { DepartmentId, PipelineTemplateId, PipelineTemplateInfo, StudioTask, TaskCheck } from './types.js';

export const PIPELINE_TEMPLATES: readonly PipelineTemplateInfo[] = [
  {
    id: 'new_class',
    title: 'Nova classe jogável',
    description: 'Da definição em JSON até a verificação em playtest 20 Hz.',
    stages: ['game-designer: classes+feitiços JSON', 'core-engineer: mecânicas+testes', 'pixel-artist/audio-designer/ui-designer em paralelo', 'playtester: verificação'],
  },
  {
    id: 'new_map_ring',
    title: 'Novo mapa/Anel',
    description: 'Mapa conectado, monstros/Selos, atmosfera e verificação.',
    stages: ['world-builder: mapa+portais', 'game-designer: monstros+Selos', 'art-tech/audio-designer em paralelo', 'playtester: verificação'],
  },
  {
    id: 'new_item_set',
    title: 'Novo conjunto de itens & ícones',
    description: 'Itens com lore e ícones pixel-art, drops/Selos, integração na HUD e playtest.',
    stages: ['item-designer: itens+lore+ícones', 'game-designer/ui-designer em paralelo', 'playtester: verificação'],
  },
  {
    id: 'visual_polish',
    title: 'Polimento visual',
    description: 'Iluminação, sprites e HUD em paralelo, fechando em playtest.',
    stages: ['art-tech/pixel-artist/ui-designer em paralelo', 'playtester: verificação'],
  },
  {
    id: 'bugfix_simulation',
    title: 'Correção na simulação',
    description: 'Reprodução, correção com teste e regressão.',
    stages: ['playtester: reprodução', 'core-engineer: correção+teste', 'qa-engineer: regressão'],
  },
];

interface Stage {
  key: string;
  dept: DepartmentId;
  parent: DepartmentId;
  title: string;
  description: string;
  criteria: string[];
  checks: TaskCheck[];
  skills: string[];
  after: string[];
}

function stagesFor(id: PipelineTemplateId, summary: string): Stage[] {
  switch (id) {
    case 'new_class':
      return [
        { key: 'content', dept: 'game-designer', parent: 'tech-lead', title: 'Conteúdo JSON', description: `Definir classe e feitiços em packages/content. ${summary}`, criteria: ['validate:content passa', 'Referências cruzadas íntegras'], checks: ['validate:content', 'test'], skills: ['validar-conteudo', 'preparar-handoff'], after: [] },
        { key: 'core', dept: 'core-engineer', parent: 'tech-lead', title: 'Mecânicas no game-core', description: `Implementar mecânicas necessárias com testes. ${summary}`, criteria: ['Testes do motor cobrem as novas mecânicas'], checks: ['typecheck', 'test'], skills: ['testar-simulacao', 'preparar-handoff'], after: ['content'] },
        { key: 'sprites', dept: 'pixel-artist', parent: 'art-tech', title: 'Sprites da classe', description: `Sprites e paleta da classe. ${summary}`, criteria: ['NearestFilter preservado', 'typecheck e test passam'], checks: ['typecheck', 'test'], skills: ['revisar-arte-tecnica'], after: ['core'] },
        { key: 'sfx', dept: 'audio-designer', parent: 'ui-designer', title: 'SFX da classe', description: `SFX distintos da classe. ${summary}`, criteria: ['Sem clipping, mute preservado'], checks: ['typecheck', 'test'], skills: ['revisar-interface'], after: ['core'] },
        { key: 'hud', dept: 'ui-designer', parent: 'tech-lead', title: 'Badge/HUD da classe', description: `Indicadores de HUD da classe. ${summary}`, criteria: ['pointer-events isolados'], checks: ['typecheck', 'test'], skills: ['revisar-interface'], after: ['core'] },
        { key: 'verify', dept: 'playtester', parent: 'qa-engineer', title: 'Verificação em playtest', description: `Playtest 20 Hz da nova classe. ${summary}`, criteria: ['playtest sem achados críticos'], checks: ['playtest', 'typecheck'], skills: ['executar-playtest', 'preparar-handoff'], after: ['sprites', 'sfx', 'hud'] },
      ];
    case 'new_map_ring':
      return [
        { key: 'map', dept: 'world-builder', parent: 'game-designer', title: 'Mapa e portais', description: `Adicionar mapa com portais bidirecionais. ${summary}`, criteria: ['validate:content passa', 'Portal bidirecional'], checks: ['validate:content', 'test'], skills: ['validar-conteudo', 'preparar-handoff'], after: [] },
        { key: 'mobs', dept: 'game-designer', parent: 'tech-lead', title: 'Monstros e Selos do mapa', description: `Monstros/drops/Selos do mapa. ${summary}`, criteria: ['validate:content passa'], checks: ['validate:content', 'test'], skills: ['validar-conteudo'], after: ['map'] },
        { key: 'atmos', dept: 'art-tech', parent: 'tech-lead', title: 'Atmosfera do mapa', description: `Iluminação e atmosfera. ${summary}`, criteria: ['typecheck e test passam'], checks: ['typecheck', 'test'], skills: ['revisar-arte-tecnica'], after: ['map'] },
        { key: 'theme', dept: 'audio-designer', parent: 'ui-designer', title: 'Tema musical do mapa', description: `Tema procedural do mapa. ${summary}`, criteria: ['typecheck e test passam'], checks: ['typecheck', 'test'], skills: ['revisar-interface'], after: ['map'] },
        { key: 'verify', dept: 'playtester', parent: 'qa-engineer', title: 'Verificação em playtest', description: `Playtest 20 Hz do novo mapa. ${summary}`, criteria: ['playtest sem achados críticos'], checks: ['playtest', 'typecheck'], skills: ['executar-playtest', 'preparar-handoff'], after: ['mobs', 'atmos', 'theme'] },
      ];
    case 'new_item_set':
      return [
        { key: 'items', dept: 'item-designer', parent: 'game-designer', title: 'Itens, lore e ícones', description: `Criar itens com lore coerente e ícones pixel-art (NearestFilter). ${summary}`, criteria: ['validate:content passa', 'Ícones pixel-art seguem NearestFilter e SRGBColorSpace', 'typecheck e test passam'], checks: ['validate:content', 'typecheck', 'test'], skills: ['criar-item-lore', 'validar-conteudo', 'preparar-handoff'], after: [] },
        { key: 'drops', dept: 'game-designer', parent: 'tech-lead', title: 'Drops, Selos e balanceamento', description: `Conectar os novos itens aos drops de monstros, Selos e progressão. ${summary}`, criteria: ['validate:content passa', 'Referências cruzadas íntegras'], checks: ['validate:content', 'test'], skills: ['validar-conteudo'], after: ['items'] },
        { key: 'hud', dept: 'ui-designer', parent: 'tech-lead', title: 'Exibir ícones e tooltips na HUD', description: `Integrar os novos ícones de itens no inventário, hotbar e tooltips. ${summary}`, criteria: ['pointer-events isolados', 'typecheck e test passam'], checks: ['typecheck', 'test'], skills: ['revisar-interface'], after: ['items'] },
        { key: 'verify', dept: 'playtester', parent: 'qa-engineer', title: 'Verificação em playtest', description: `Playtest 20 Hz do novo conjunto de itens. ${summary}`, criteria: ['playtest sem achados críticos'], checks: ['playtest', 'typecheck'], skills: ['executar-playtest'], after: ['drops', 'hud'] },
      ];
    case 'visual_polish':
      return [
        { key: 'light', dept: 'art-tech', parent: 'tech-lead', title: 'Iluminação/VFX', description: `Polimento de iluminação e VFX. ${summary}`, criteria: ['typecheck e test passam'], checks: ['typecheck', 'test'], skills: ['revisar-arte-tecnica'], after: [] },
        { key: 'atlas', dept: 'pixel-artist', parent: 'art-tech', title: 'Sombreamento e props', description: `Polimento do atlas. ${summary}`, criteria: ['NearestFilter preservado'], checks: ['typecheck', 'test'], skills: ['revisar-arte-tecnica'], after: [] },
        { key: 'hud', dept: 'ui-designer', parent: 'tech-lead', title: 'Contraste da HUD', description: `Polimento da HUD. ${summary}`, criteria: ['pointer-events isolados'], checks: ['typecheck', 'test'], skills: ['revisar-interface'], after: [] },
        { key: 'verify', dept: 'playtester', parent: 'qa-engineer', title: 'Verificação em playtest', description: `Playtest após polimento. ${summary}`, criteria: ['playtest sem achados críticos'], checks: ['playtest', 'typecheck'], skills: ['executar-playtest'], after: ['light', 'atlas', 'hud'] },
      ];
    case 'bugfix_simulation':
      return [
        { key: 'repro', dept: 'playtester', parent: 'qa-engineer', title: 'Reproduzir defeito', description: `Reproduzir com seed fixa. ${summary}`, criteria: ['Defeito reproduzível documentado'], checks: ['playtest', 'typecheck'], skills: ['executar-playtest', 'preparar-handoff'], after: [] },
        { key: 'fix', dept: 'core-engineer', parent: 'tech-lead', title: 'Correção com teste', description: `Corrigir no game-core com teste unitário. ${summary}`, criteria: ['Teste cobre o defeito'], checks: ['typecheck', 'test'], skills: ['testar-simulacao'], after: ['repro'] },
        { key: 'regress', dept: 'qa-engineer', parent: 'tech-lead', title: 'Regressão', description: `Verificar regressão completa. ${summary}`, criteria: ['qa verde'], checks: ['qa', 'typecheck'], skills: ['revisar-entrega'], after: ['fix'] },
      ];
  }
}

export function buildFeaturePipelineTasks(input: {
  templateId: PipelineTemplateId;
  slug: string;
  titlePrefix: string;
  milestone: string;
  summary: string;
}): Array<Pick<StudioTask, 'id' | 'title' | 'departmentId' | 'parentAgentId' | 'milestone' | 'priority' | 'dependsOn' | 'description' | 'acceptanceCriteria' | 'reviewPolicy' | 'verificationChecks' | 'skillIds'>> {
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(input.slug)) throw new Error('slug inválido (use a-z, 0-9 e hífen).');
  const stages = stagesFor(input.templateId, input.summary);
  const idOf = new Map(stages.map((s, i) => [s.key, `PIP-${input.slug}-${i + 1}`]));
  return stages.map((s) => ({
    id: idOf.get(s.key)!,
    title: `${input.titlePrefix}: ${s.title}`,
    departmentId: s.dept,
    parentAgentId: s.parent,
    milestone: input.milestone,
    priority: 'medium' as const,
    dependsOn: s.after.map((k) => idOf.get(k)!),
    description: s.description,
    acceptanceCriteria: s.criteria,
    reviewPolicy: 'technical' as const,
    verificationChecks: s.checks,
    skillIds: s.skills,
  }));
}
