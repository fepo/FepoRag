import fs from 'node:fs/promises';
import path from 'node:path';
import type { StudioStore } from '../../../packages/studio-core/dist/src/index.js';
import { isDeepSeekFallbackActive, readAgencyRuntimeConfig } from './runtime-config.js';
import {
  callDeepSeekWithCascade,
  callLocalModelsWithFallback,
  resolveCloudDeepSeekProviders,
} from './deepseek-provider.js';

const stopWords = new Set(['como', 'qual', 'quais', 'para', 'pela', 'pelo', 'sobre', 'essa', 'esse', 'isso', 'funciona', 'explique', 'projeto']);

function terms(text: string): Set<string> {
  const words = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{4,}/g) ?? [];
  return new Set(words.filter((word) => !stopWords.has(word)));
}

const QUESTION_PREFIX = /^(?:como|qual|quais|quando|onde|quem|por que|porque|o que|explique|me explic[ae]|me (?:diz|diga|fala|fale|conta|conte|mostra|mostre|manda|mande|passa|passe|envia|envie|d[aá]|ajuda|ajude)|quero saber|queria saber|gostaria de saber|quero ver|queria ver|gostaria de ver|(?:quero|queria|gostaria de) (?:saber|ver|entender|conhecer)|tem como|cad[eê]|pode me (?:dizer|diga|falar|fale|mostrar|mostre|mandar|mande|passar|passe|enviar|envie)|me (?:deixa|deixe) ver|mostra|mostre|lista|liste|exibe|exiba|resume|resuma)(?![\p{L}\p{N}_])/iu;

const LINK_HINT = /\b(?:link|url|endere[cç]o|localhost|127\.0\.0\.1(?::\d+)?)\b/iu;

const GAME_RUN_HINT = /\b(?:jogar localmente|rodar localmente|jogo local|servidor local|(?:subir|sobe|suba|iniciar|inicia|iniciem|abrir|abre|abra|ligar|liga|rodar|roda|reiniciar|reinicia|colocar|coloca|deixar|deixa)\s+(?:o\s+|a\s+|esse\s+|este\s+)?(?:jogo|servidor|game|vite)(?:\s+(?:local|no ar|rodando|funcionando))?|(?:quero|vou)\s+jogar)\b/iu;

const PROJECT_TOPIC = /\b(?:jogo|game|projeto|reposit[oó]rio|repo|c[oó]digo|documenta[cç][aã]o|documento|docs?|readme|arquitetura|estrutura|script|comando|npm|build|teste|milestone|sprint|roadmap|backlog|kanban|tarefa|departamento|est[uú]dio|studio|servidor|cliente|vite|conte[uú]do|schema|lore|alquimia|classe|feiti[cç]o|monstro|item|mapa|sprite|hud|deepseek|gemini|ollama|modelo|modelos|ag[eê]ncia|agentes?|cronos|parado|trabalhando|cota|quota|token|autonomia|modo)\b/iu;

const STATUS_QUESTION_CUE = /\b(?:est[aã]o|t[aã]o|est[aá]|usando|rodando|parado|parados|funcionando)\b/iu;

const POLITE_ACTION_REQUEST = /^(?:voc[eê]|pode|consegue|d[aá] pra)(?![\p{L}\p{N}_])/iu;
const ACTION_WORD = /\b(?:aprov|rejeit|recus|paus|retom|despaus|acion|despach|marcar|marca|mover|move|criar|cria|adicionar|adiciona|responder|responda|pedir|pede)\w*/iu;

/**
 * Decide se a mensagem natural é uma consulta de projeto que deve ir para o
 * harness local (Ollama) em vez de gastar tokens na classificação do Jev.
 * Perguntas sobre o link/jogo e pedidos explícitos para abrir o jogo também
 * entram aqui; comandos de ação da agência continuam no fluxo Jev.
 */
export function isLocalQuestion(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (QUESTION_PREFIX.test(t)) return true;
  if (LINK_HINT.test(t)) return true;
  if (GAME_RUN_HINT.test(t)) return true;
  if (/\?\s*$/.test(t) && (PROJECT_TOPIC.test(t) || STATUS_QUESTION_CUE.test(t))) {
    // "Você pode aprovar a tarefa?" é uma ordem disfarçada de pergunta;
    // deixa seguir para o classificador de ações da agência.
    return !(POLITE_ACTION_REQUEST.test(t) && ACTION_WORD.test(t));
  }
  return false;
}

function stripThinkBlocks(text: string): string {
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const unclosed = cleaned.indexOf('<think>');
  if (unclosed >= 0) cleaned = cleaned.slice(0, unclosed);
  return cleaned.trim();
}

interface OrgChartDepartment {
  id: string;
  agentName?: string;
  title?: string;
  status?: string;
  mission?: string;
}

export async function buildChatContext(store: StudioStore, question: string): Promise<string> {
  const [state, runtimeCfg] = await Promise.all([
    store.getSummaryState(),
    readAgencyRuntimeConfig(store.repoRoot),
  ]);
  const fallbackActive = isDeepSeekFallbackActive(runtimeCfg);
  const orgChartRaw = await fs.readFile(path.join(store.repoRoot, 'studio', 'org-chart.json'), 'utf8').catch(() => '');
  let orgDepts: OrgChartDepartment[] = [];
  if (orgChartRaw) {
    try {
      const parsed = JSON.parse(orgChartRaw) as { departments?: OrgChartDepartment[] };
      orgDepts = parsed.departments ?? [];
    } catch {
      orgDepts = [];
    }
  }
  const statusById = new Map<string, string>(state.departments.map((d) => [d.id, d.status]));
  const rosterLines = orgDepts.length
    ? orgDepts.map((d) => `- ${d.agentName ?? d.id} (${d.id}, ${d.title ?? 'agente'}, status=${statusById.get(d.id) ?? d.status ?? 'idle'}): ${(d.mission ?? '').slice(0, 140)}`)
    : state.departments.map((d) => `- ${d.id} (status=${d.status})`);

  const query = terms(question);
  const sections: Array<{ source: string; content: string; score: number }> = [];
  const docsPath = path.join(store.repoRoot, 'docs');
  const files = await fs.readdir(docsPath).catch(() => [] as string[]);
  for (const file of files.filter((name) => /^\d{2}-.+\.md$/i.test(name))) {
    const content = await fs.readFile(path.join(docsPath, file), 'utf8');
    for (const section of content.split(/\n(?=#{1,3} )/)) {
      const words = terms(section + ' ' + file);
      const score = [...query].filter((word) => words.has(word)).length;
      if (score) sections.push({ source: file, content: section.slice(0, 1200), score });
    }
  }
  const relevant = sections.sort((a, b) => b.score - a.score).slice(0, 3);
  const activeTasks = state.tasks.filter((t) => t.status === 'in_progress' || t.status === 'review');
  const backlogTasks = state.tasks.filter((t) => t.status === 'backlog');
  return [
    'Marco atual: ' + state.currentMilestone,
    `Motor de IA: modo=${runtimeCfg.aiMode} | modelo DeepSeek=${runtimeCfg.deepseekModel} | failover ativo=${fallbackActive ? 'SIM' : 'NÃO'}${runtimeCfg.fallbackReason ? ` (${runtimeCfg.fallbackReason})` : ''}`,
    'Agentes / Departamentos (quem faz o quê na agência):',
    ...rosterLines,
    'Comandos do bot no Telegram: /menu (painel com botões), /cto (resumo executivo), /modo [auto|deepseek] (trocar motor de IA), /run (rodar ciclo do Cronos agora), /planejar (Orion planeja tarefas), /tasks ou /board (tarefas + aprovar), /tarefa <dept> <título>, /aprovar <ID>, /rejeitar <ID> [motivo], /destravar <dept|all>, /pipeline <template> <slug> <resumo>, /mensagens, /deletar <TASK_ID> (PIN), /inbox, /showcases, /pause, /resume, /jogo, /jogar.',
    'Tarefas ativas (' + activeTasks.length + '): ' + activeTasks.slice(0, 12).map((t) => `${t.id} ${t.title} [${t.departmentId}/${t.status}]`).join('; '),
    'Backlog (' + backlogTasks.length + '): ' + backlogTasks.slice(0, 8).map((t) => `${t.id} ${t.title} [${t.departmentId}]`).join('; '),
    'Inbox aberta (' + state.openInbox.length + '): ' + state.openInbox.slice(0, 8).map((i) => `${i.id} ${i.title}`).join('; '),
    'Showcases pendentes (' + state.pendingShowcases.length + '): ' + state.pendingShowcases.slice(0, 6).map((s) => `${s.id} ${s.title}`).join('; '),
    ...relevant.map((s) => 'Documento ' + s.source + '\n' + s.content),
  ].join('\n').slice(0, 9500);
}

export async function askOllamaChat(question: string, context: string): Promise<string> {
  const baseUrl = (process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const model =
    process.env.OLLAMA_CHAT_MODEL?.trim() ||
    process.env.DEEPSEEK_MODEL?.trim() ||
    process.env.OLLAMA_MODEL?.trim() ||
    'deepseek-r1:8b';
  const messages = [
    {
      role: 'system' as const,
      content: [
        'Você é o braço direito estratégico do Diretor Felipe no FepoRag Studio.',
        'Responda em português brasileiro, de forma inteligente, direta, útil e sem enrolação.',
        'Você conhece os agentes, departamentos, tarefas, inbox, showcases e documentos no contexto fornecido.',
        'Quando o Diretor perguntar o que pedir para os agentes ou como avançar, recomende o agente exato (nome + id do departamento) e sugira a mensagem pronta que ele pode mandar aqui no Telegram.',
        'Se não houver informação suficiente no contexto, diga com clareza o que falta.',
        'Você apenas conversa e orienta — nunca diga que executou uma ação ou alterou arquivos.',
      ].join(' '),
    },
    { role: 'user' as const, content: 'Contexto do projeto:\n' + context + '\n\nMensagem do Diretor:\n' + question },
  ];

  const cloudProviders = resolveCloudDeepSeekProviders();
  const cascaded = await callDeepSeekWithCascade({
    cloudProviders,
    allowCloud: cloudProviders.length > 0,
    messages,
    temperature: 0.3,
    maxTokens: 1536,
    timeoutMs: 120_000,
    validateResponse: (res) => {
      if (!(stripThinkBlocks(res.message.content) || res.message.content.trim())) {
        throw new Error('Resposta vazia.');
      }
    },
    localCall: () =>
      callLocalModelsWithFallback(model, baseUrl, async (targetModel) => {
        const isDeepSeek = /deepseek-r1/i.test(targetModel);
        const body: Record<string, unknown> = {
          model: targetModel,
          stream: false,
          messages,
          options: isDeepSeek
            ? { num_ctx: 8192, num_predict: 3072, temperature: 0.6, top_p: 0.95 }
            : { num_ctx: 8192, num_predict: 1536, temperature: 0.3 },
        };
        if (isDeepSeek) {
          body.think = true;
        } else if (targetModel.toLowerCase().startsWith('qwen3')) {
          body.think = false;
        }
        const response = await fetch(baseUrl + '/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(180000),
        });
        if (!response.ok) throw new Error('Ollama HTTP ' + response.status + ' (modelo: ' + targetModel + ')');
        const data = (await response.json()) as { message?: { content?: string } };
        const raw = data.message?.content ?? '';
        const answer = stripThinkBlocks(raw) || raw.trim();
        if (!answer) throw new Error('Ollama retornou resposta vazia.');
        return { message: { role: 'assistant' as const, content: answer }, model: targetModel };
      }),
  });
  const answer = stripThinkBlocks(cascaded.message.content) || cascaded.message.content.trim();
  return answer.slice(0, 3900);
}
