import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTaskSkillContext } from '../../packages/studio-core/dist/src/skills.js';
import { withOllamaLease } from '../../apps/director-bot/dist/ollama-agent.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cases = [
  { role: 'game-designer', skill: 'validar-conteudo', request: 'IDs existentes: fogo, gelo. Referências do registro: fogo, vento, gelo, vento. Retorne referências ausentes e repetidas.', expected: { ausentes: ['vento'], repetidas: ['vento'] } },
  { role: 'core-engineer', skill: 'testar-simulacao', request: 'A simulação roda a 20 Hz. Uma ação dura 1500 ms e a recarga dura 500 ms. Calcule os ticks de cada duração.', expected: { acaoTicks: 30, recargaTicks: 10 } },
  { role: 'art-tech', skill: 'revisar-arte-tecnica', request: 'A cena exige filtro nearest e escala inteira. A1 usa nearest e escala 2. A2 usa linear e escala 1.5. Liste os IDs das cenas com falha e os motivos usando filtro ou escala.', expected: { cenas: ['A2'], motivos: ['filtro', 'escala'] } },
  { role: 'ui-designer', skill: 'revisar-interface', request: 'Critérios UI1 exige texto legível, UI2 exige foco visível, UI3 exige botão acionável. A inspeção mostra texto legível, foco invisível e botão inativo. Liste os IDs que falharam.', expected: { falhas: ['UI2', 'UI3'] } },
  { role: 'ux-reviewer', skill: 'revisar-interface', request: 'Critérios U1 exige foco visível, U2 exige texto legível. A tela A tem foco invisível e texto legível. A tela B tem ambos corretos. Liste os IDs dos critérios que falharam.', expected: { falhas: ['U1'] } },
  { role: 'qa-engineer', skill: 'revisar-entrega', request: 'A política é técnica. Os checks exigidos são test e typecheck. A última entrega passou typecheck e falhou test. Retorne decisão usando approved ou changes_requested e os checks falhos.', expected: { decisao: 'changes_requested', falhas: ['test'] } },
  { role: 'repo-auditor', skill: 'revisar-entrega', request: 'A entrega deve alterar somente a.md e passar test. Ela alterou a.md e b.md e test passou. Retorne decisão usando approved ou changes_requested e os arquivos fora do escopo.', expected: { decisao: 'changes_requested', fora: ['b.md'] } },
  { role: 'tech-lead', skill: 'planejar-tarefa', request: 'Uma entrega requer T1, contrato em shared por tech-lead, e T2, implementação no motor por core-engineer após T1. Retorne a ordem dos cartões e a dependência de T2.', expected: { ordem: ['T1', 'T2'], dependeT2: ['T1'] } },
  { role: 'ops-watcher', skill: 'preparar-handoff', request: 'A tarefa C1 de game-designer entregou o contrato. O próximo trabalho é implementar no core-engineer e depende de C1. Retorne origem, destinatário e dependência.', expected: { origem: 'C1', destino: 'core-engineer', depende: ['C1'] } },
  { role: 'playtester', skill: 'executar-playtest', request: 'No mapa prados_dente_de_leao (seed 1001), o jogador travou ao clicar através de rocha_central (x=0,y=-2) e o portal_para_patio está em x=0,y=-23. Classifique o pilar usando hitbox e informe o departamento dono usando core-engineer.', expected: { pilar: 'hitbox', dono: 'core-engineer', mapa: 'prados_dente_de_leao' } },
];

const requested = process.argv.find((arg) => arg.startsWith('--role='))?.slice(7);
const selected = requested ? cases.filter((item) => item.role === requested) : cases;
if (!selected.length) throw new Error('Departamento desconhecido.');
const model = process.env.OLLAMA_MODEL || 'qwen3:8b';
const base = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');

function schemaFor(expected) {
  const properties = Object.fromEntries(Object.entries(expected).map(([key, value]) => [key,
    Array.isArray(value) ? { type: 'array', items: { type: 'string' } } : { type: typeof value === 'number' ? 'number' : 'string' },
  ]));
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

async function evaluate(item, withSkill) {
  const identity = await fs.readFile(path.join(root, 'studio', 'departments', item.role, 'IDENTITY.md'), 'utf8');
  const skills = withSkill ? await loadTaskSkillContext(root, { skillIds: [item.skill] }, []) : '';
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180000),
    body: JSON.stringify({ model, stream: false, think: false, format: schemaFor(item.expected),
      options: { temperature: 0, seed: 42, num_ctx: 8192, num_predict: 512 },
      messages: [{ role: 'system', content: `${identity}\n${skills}\nResponda apenas em JSON com os campos solicitados.` },
        { role: 'user', content: `${item.request}\nCampos: ${Object.keys(item.expected).join(', ')}.` }],
    }),
  });
  if (!response.ok) throw new Error(`Ollama HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const data = await response.json();
  let result;
  try { result = JSON.parse(data.message?.content || ''); } catch { result = {}; }
  const passed = Object.entries(item.expected).filter(([key, expected]) => {
    const actual = result[key];
    return Array.isArray(expected)
      ? Array.isArray(actual) && (key === 'ordem'
        ? JSON.stringify(actual) === JSON.stringify(expected)
        : JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort()))
      : actual === expected;
  }).length;
  return { passed, total: Object.keys(item.expected).length, result, inputTokens: data.prompt_eval_count, outputTokens: data.eval_count };
}

const report = [];
for (const item of selected) {
  const result = await withOllamaLease(root, async () => {
    const baseline = await evaluate(item, false);
    const skill = await evaluate(item, true);
    const passed = skill.passed === skill.total && skill.passed >= baseline.passed;
    console.log(`${item.role}: base ${baseline.passed}/${baseline.total}, skill ${skill.passed}/${skill.total} ${passed ? 'OK' : 'REPROVADO'}`);
    return { role: item.role, skill: item.skill, baseline, withSkill: skill, passed };
  });
  if (!result) throw new Error('Ollama ocupado por outro executor.');
  report.push(result);
}
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
if (report.some((item) => !item.passed)) process.exitCode = 1;
