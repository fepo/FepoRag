import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { StudioStore } from './store.js';
import { askLocalModel } from './ollama.js';
import { getGameServerStatus, startGameServer, stopGameServer } from './game-server.js';
import { withStudioState } from '../../../../packages/studio-core/src/state-lock.js';
import { listStudioSkills, loadTaskSkillContext } from '../../../../packages/studio-core/src/skills.js';
import { PIPELINE_TEMPLATES } from '../../../../packages/studio-core/src/pipelines.js';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import {
  JevClient,
  evaluateSprintImprovements,
  pruneContextBlocks,
  routeTaskModel,
  splitMarkdownBlocks,
  type ContextBlock,
  type StudioDepartmentId,
} from '../../../../packages/studio-jev/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://feporag-studio/app.html';

const departmentIdSchema = z.enum([
  'tech-lead',
  'core-engineer',
  'art-tech',
  'pixel-artist',
  'ui-designer',
  'audio-designer',
  'game-designer',
  'item-designer',
  'world-builder',
  'qa-engineer',
  'ops-watcher',
  'repo-auditor',
  'ux-reviewer',
  'playtester',
]);

const modelTierSchema = z.enum(['flash_lite', 'flash', 'pro']);

function resolveRepoRoot(): string {
  const arg = process.argv.find((a) => a.startsWith('--repo='));
  if (arg) {
    return path.resolve(arg.slice('--repo='.length));
  }
  if (process.env.FEPORAG_REPO_ROOT) {
    return path.resolve(process.env.FEPORAG_REPO_ROOT);
  }
  return path.resolve(__dirname, '../../..');
}

function resolveUiHtmlPath(): string {
  if (process.env.FEPORAG_STUDIO_UI_HTML) {
    return path.resolve(process.env.FEPORAG_STUDIO_UI_HTML);
  }
  return path.resolve(__dirname, 'ui/index.html');
}

/**
 * --director-mode (ou FEPORAG_DIRECTOR_MODE=1) expõe tools administrativas do Diretor
 * para clientes MCP autenticados do Diretor (ex.: OpenClaw), mantendo-as ocultas
 * dos agentes executores no modo padrão.
 */
const isDirectorMode =
  process.argv.includes('--director-mode') || process.env.FEPORAG_DIRECTOR_MODE === '1';
const directorVisibility: ('model' | 'app')[] = isDirectorMode ? ['model', 'app'] : ['app'];

const repoRoot = resolveRepoRoot();
const store = new StudioStore(repoRoot);
const jevClient = new JevClient();

interface RuntimeConfigView {
  aiMode: 'auto' | 'deepseek_only';
  deepseekModel: string;
  fallbackActive: boolean;
  fallbackReason: string | null;
  fallbackActivatedAt: string | null;
  fallbackUntil: string | null;
  activeSprintRoster?: string[];
  updatedAt: string;
  updatedBy: string;
}

const DEFAULT_DEEPSEEK_MODEL = 'deepseek-r1:8b';

function getRuntimeConfigPath(): string {
  return path.join(repoRoot, 'studio', 'board', 'runtime-config.json');
}

async function readRuntimeConfigSafe(): Promise<RuntimeConfigView> {
  const defaultModel =
    process.env.DEEPSEEK_MODEL?.trim() ||
    process.env.OLLAMA_MODEL?.trim() ||
    DEFAULT_DEEPSEEK_MODEL;
  try {
    const raw = await fs.readFile(getRuntimeConfigPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<RuntimeConfigView>;
    const activeSprintRoster = Array.isArray(parsed.activeSprintRoster)
      ? parsed.activeSprintRoster
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim())
      : undefined;
    return {
      aiMode: parsed.aiMode === 'deepseek_only' ? 'deepseek_only' : 'auto',
      deepseekModel:
        typeof parsed.deepseekModel === 'string' && parsed.deepseekModel.trim()
          ? parsed.deepseekModel.trim()
          : defaultModel,
      fallbackActive: Boolean(parsed.fallbackActive),
      fallbackReason: typeof parsed.fallbackReason === 'string' ? parsed.fallbackReason : null,
      fallbackActivatedAt:
        typeof parsed.fallbackActivatedAt === 'string' ? parsed.fallbackActivatedAt : null,
      fallbackUntil: typeof parsed.fallbackUntil === 'string' ? parsed.fallbackUntil : null,
      ...(activeSprintRoster && activeSprintRoster.length > 0 ? { activeSprintRoster } : {}),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : 'system',
    };
  } catch {
    return {
      aiMode: 'auto',
      deepseekModel: defaultModel,
      fallbackActive: false,
      fallbackReason: null,
      fallbackActivatedAt: null,
      fallbackUntil: null,
      updatedAt: new Date().toISOString(),
      updatedBy: 'system',
    };
  }
}

async function writeRuntimeConfigPatch(input: {
  aiMode: 'auto' | 'deepseek_only';
  deepseekModel?: string;
}): Promise<RuntimeConfigView> {
  return withStudioState(repoRoot, async () => {
    const current = await readRuntimeConfigSafe();
    const next: RuntimeConfigView = {
      ...current,
      aiMode: input.aiMode,
      deepseekModel: input.deepseekModel?.trim() || current.deepseekModel,
      ...(input.aiMode === 'auto'
        ? {
            fallbackActive: false,
            fallbackReason: null,
            fallbackActivatedAt: null,
            fallbackUntil: null,
          }
        : {}),
      updatedAt: new Date().toISOString(),
      updatedBy: 'director_studio_ui',
    };
    const targetPath = getRuntimeConfigPath();
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    const tmp = `${targetPath}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf-8');
      await fs.rename(tmp, targetPath);
    } finally {
      await fs.unlink(tmp).catch(() => {});
    }
    return next;
  });
}

const server = new McpServer({
  name: 'feporag-studio',
  version: '0.2.0',
});

registerAppTool(
  server,
  'studio_list_skills',
  {
    title: 'Listar skills do estúdio',
    description: 'Lista nomes e descrições das skills locais para selecionar em skillIds ao criar uma tarefa.',
    inputSchema: {},
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async () => {
    const skills = await listStudioSkills(repoRoot);
    return { content: [{ type: 'text', text: JSON.stringify(skills) }], structuredContent: { skills } };
  },
);

registerAppResource(
  server,
  'FepoRag Studio UI',
  APP_URI,
  {
    description: 'Painel interativo do Diretor para gerenciar os 14 departamentos agênticos do FepoRag.',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = resolveUiHtmlPath();
    const html = await fs.readFile(htmlPath, 'utf-8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

async function buildStudioSummaryText() {
  const summary = await store.getSummaryState();
  const activeTasks = summary.tasks.filter(
    (t) => t.status === 'in_progress' || t.status === 'review',
  ).length;
  const text = [
    `FepoRag Studio conectado em ${summary.repoRoot}${summary.paused ? ' [PAUSADO]' : ''}`,
    `Milestone atual: ${summary.currentMilestone}`,
    `Departamentos: ${summary.departments.length} | Tarefas: ${summary.tasks.length} (${activeTasks} ativas) | Inbox aberta: ${summary.openInbox.length} | Showcases pendentes: ${summary.pendingShowcases.length} | Fila de dispatch: ${summary.pendingDispatches.length}`,
  ].join('\n');
  return { summary, text };
}

registerAppTool(
  server,
  'studio_local_assist',
  {
    title: 'Consultar modelo local',
    description: 'Pede ao modelo local do Ollama (ex.: qwen3:8b, qwen2.5-coder:7b ou deepseek-r1:8b) um rascunho, resumo ou análise breve. O agente decide como aplicar a resposta.',
    inputSchema: {
      departmentId: departmentIdSchema,
      prompt: z.string().min(1).max(8000),
      context: z.string().max(12000).optional(),
      model: z.string().min(1).max(100).optional(),
    },
    _meta: { ui: { visibility: ['model'] } },
  },
  async ({ departmentId, prompt, context, model }) => ({
    content: [{ type: 'text', text: await askLocalModel(departmentId, prompt, context, model) }],
  }),
);

registerAppTool(
  server,
  'open_feporag_studio',
  {
    title: 'FepoRag Studio',
    description:
      'Abre o painel de comando do FepoRag Studio (escritório dos agentes, Inbox do Diretor, Kanban de Sprints e Vitrine de Showcases).',
    inputSchema: {
      tab: z
        .enum(['office', 'inbox', 'board', 'showcases'])
        .optional()
        .describe('Aba inicial para destacar na abertura da UI.'),
      departmentId: departmentIdSchema
        .optional()
        .describe('Departamento para focar inicialmente na aba Escritório.'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ['model', 'app'],
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'FepoRag Studio' },
          { type: 'global', title: 'FepoRag Studio' },
        ],
      },
    },
  },
  async (args) => {
    const [state, { text }, gameServer, runtimeConfig] = await Promise.all([
      store.getState(),
      buildStudioSummaryText(),
      getGameServerStatus().catch(() => null),
      readRuntimeConfigSafe(),
    ]);
    return {
      content: [{ type: 'text', text }],
      structuredContent: {
        ...state,
        ...(gameServer ? { gameServer } : {}),
        runtimeConfig,
        initialTab: args?.tab ?? 'office',
        initialDepartmentId: args?.departmentId ?? 'tech-lead',
      },
    };
  },
);

registerAppTool(
  server,
  'studio_get_state',
  {
    title: 'Ler estado do estúdio',
    description:
      'Retorna o estado do FepoRag Studio com economia de tokens. Use scope="summary" (padrão enxuto), scope="department" (docs + tarefas de 1 cargo) ou scope="full" (estado completo da UI).',
    inputSchema: {
      scope: z
        .enum(['summary', 'department', 'full'])
        .optional()
        .describe('Escopo do retorno: summary (padrão), department ou full.'),
      departmentId: departmentIdSchema
        .optional()
        .describe('Obrigatório quando scope="department".'),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async (args) => {
    const scope = args?.scope ?? 'summary';
    if (scope === 'full') {
      const [state, { text }, gameServer, runtimeConfig] = await Promise.all([
        store.getState(),
        buildStudioSummaryText(),
        getGameServerStatus().catch(() => null),
        readRuntimeConfigSafe(),
      ]);
      return {
        content: [{ type: 'text', text }],
        structuredContent: {
          ...state,
          ...(gameServer ? { gameServer } : {}),
          runtimeConfig,
        },
      };
    }

    if (scope === 'department') {
      const deptId = args?.departmentId ?? 'tech-lead';
      const scoped = await store.getDepartmentState(deptId);
      const text = [
        `Departamento ${scoped.department.agentName} (${scoped.department.id}) — status=${scoped.department.status}, proof=${scoped.liveActivity.proofState}`,
        `Tarefas vinculadas: ${scoped.tasks.length} | Inbox aberta: ${scoped.openInbox.length} | Showcases pendentes: ${scoped.pendingShowcases.length}`,
      ].join('\n');
      return {
        content: [{ type: 'text', text }],
        structuredContent: { ...scoped },
      };
    }

    const { summary, text } = await buildStudioSummaryText();
    return {
      content: [{ type: 'text', text }],
      structuredContent: { ...summary },
    };
  },
);

registerAppTool(
  server,
  'studio_upsert_task',
  {
    title: 'Criar ou atualizar tarefa no Kanban',
    description:
      'Cria ou atualiza um cartão no Kanban do estúdio (studio/board/tasks.json). Usado pelo Diretor na UI ou pelos agentes durante as Sprints.',
    inputSchema: {
      id: z.string().optional().describe('ID existente (ex.: M1-01) para atualizar, ou omitir para criar novo.'),
      title: z.string().min(2),
      departmentId: departmentIdSchema,
      parentAgentId: departmentIdSchema
        .optional()
        .describe('Agente Pai / Guardião responsável por zelar pela tarefa até fechar.'),
      milestone: z.string().optional(),
      status: z.enum(['backlog', 'in_progress', 'review', 'done']).optional(),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      acceptedByDirector: z.boolean().optional(),
      dependsOn: z.array(z.string()).optional(),
      skillIds: z.array(z.string()).max(3).optional().describe('Skills locais para carregar antes de iniciar a tarefa.'),
      description: z.string().optional(),
      acceptanceCriteria: z.array(z.string()).optional(),
      reviewPolicy: z.enum(['technical', 'director']).optional().describe('Somente na criação. Use technical quando todos os critérios forem verificáveis pelos checks.'),
      verificationChecks: z.array(z.enum(['typecheck', 'test', 'validate:content', 'qa', 'playtest'])).optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ includeFullState, ...args }) => {
    if ((args.reviewPolicy || args.verificationChecks) && args.id && (await store.readTasks()).some((task) => task.id === args.id)) {
      throw new Error('Para alterar a política de uma tarefa existente, use a configuração do Diretor.');
    }
    const task = await store.upsertTask(args);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), lastTaskId: task.id }
      : { ok: true, lastTaskId: task.id, task };
    return {
      content: [
        {
          type: 'text',
          text: `Tarefa ${task.id} (${task.title}) salva em ${task.status} para ${task.departmentId}.`,
        },
      ],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'studio_delete_task',
  {
    title: 'Remover tarefa do Kanban',
    description: 'Remove uma tarefa do quadro Kanban do estúdio.',
    inputSchema: {
      taskId: z.string().min(1),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: directorVisibility,
      },
    },
  },
  async ({ taskId, includeFullState }) => {
    const deleted = await store.deleteTask(taskId);
    const structuredContent = includeFullState
      ? { ...(await store.getState()) }
      : { ok: deleted, taskId };
    return {
      content: [{ type: 'text', text: deleted ? `Tarefa ${taskId} removida.` : `Tarefa ${taskId} não encontrada.` }],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'studio_post_inbox',
  {
    title: 'Enviar item para a Inbox do Diretor',
    description:
      'Envia APENAS perguntas criativas, decisões estéticas/lore/pilares/milestone ou propostas de auto-melhoria para o IDENTITY.md que exijam o Diretor humano. NUNCA use para erros técnicos, falhas de build/typecheck, pastas ausentes ou conflitos de integração — corrija proativamente ou delegue via studio_upsert_task / studio_dispatch_queue / mensagem interna.',
    inputSchema: {
      type: z.enum(['question', 'approval', 'self-improvement']),
      departmentId: departmentIdSchema,
      title: z.string().min(3),
      summary: z.string().min(5),
      options: z.array(z.string()).optional(),
      proposedIdentityRule: z
        .string()
        .optional()
        .describe('Obrigatório quando type="self-improvement": a regra exata a adicionar em IDENTITY.md se aprovada.'),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ includeFullState, ...args }) => {
    const item = await store.postInboxItem(args);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), lastInboxId: item.id }
      : { ok: true, lastInboxId: item.id, item };
    return {
      content: [
        {
          type: 'text',
          text: `Item ${item.id} (${item.type}) enviado por ${item.departmentId} para a Inbox do Diretor.`,
        },
      ],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'director_resolve_inbox',
  {
    title: 'Resolver item da Inbox do Diretor',
    description:
      'Responde, aprova ou rejeita um item na Inbox do Diretor. Para propostas self-improvement aprovadas, atualiza automaticamente o IDENTITY.md do departamento e enfileira dispatch.',
    inputSchema: {
      id: z.string().min(1),
      decision: z.enum(['answered', 'approved', 'rejected']),
      reply: z.string(),
      enqueueDispatch: z.boolean().optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: directorVisibility,
      },
    },
  },
  async ({ includeFullState, ...args }) => {
    const { item, identityUpdated, dispatchItem } = await store.resolveInboxItem(args);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), resolvedItem: item, identityUpdated, dispatchItem }
      : { ok: true, resolvedItem: item, identityUpdated, dispatchItem };
    return {
      content: [
        {
          type: 'text',
          text: `Item ${item.id} marcado como ${item.status}.${identityUpdated ? ' IDENTITY.md atualizado automaticamente!' : ''}${dispatchItem ? ` Dispatch ${dispatchItem.id} enfileirado.` : ''}`,
        },
      ],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'studio_submit_task',
  {
    title: 'Enviar tarefa para revisão',
    description: 'Registra os arquivos da entrega para revisão independente pelo Cronos.',
    inputSchema: { taskId: z.string().min(1), files: z.array(z.string().min(1)).min(1) },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async ({ taskId, files }) => {
    const task = await store.submitTaskDelivery(taskId, files);
    return { content: [{ type: 'text', text: `${task.id} enviada para revisão.` }], structuredContent: { task } };
  },
);

registerAppTool(
  server,
  'director_configure_task_review',
  {
    title: 'Definir revisão da tarefa',
    description: 'Define o tipo de aceite e as verificações antes da primeira entrega.',
    inputSchema: {
      taskId: z.string().min(1),
      policy: z.enum(['technical', 'director']),
      checks: z.array(z.enum(['typecheck', 'test', 'validate:content', 'qa', 'playtest'])),
      includeFullState: z.boolean().optional(),
    },
    _meta: { ui: { visibility: directorVisibility } },
  },
  async ({ taskId, policy, checks, includeFullState }) => {
    const task = await store.configureTaskReview(taskId, policy, checks);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), task }
      : { ok: true, task };
    return { content: [{ type: 'text', text: `Revisão de ${task.id} configurada.` }], structuredContent };
  },
);

registerAppTool(
  server,
  'director_approve_task',
  {
    title: 'Aprovar tarefa pelo Diretor',
    description: 'Conclui uma tarefa em revisão após avaliação do Diretor.',
    inputSchema: {
      taskId: z.string().min(1),
      includeFullState: z.boolean().optional(),
    },
    _meta: { ui: { visibility: directorVisibility } },
  },
  async ({ taskId, includeFullState }) => {
    const task = await store.approveTaskByDirector(taskId);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), task }
      : { ok: true, task };
    return { content: [{ type: 'text', text: `${task.id} concluída pelo Diretor.` }], structuredContent };
  },
);

registerAppTool(
  server,
  'studio_post_showcase',
  {
    title: 'Publicar Showcase para o Diretor',
    description: 'Publica uma entrega, demo ou relatório visual na Vitrine de Showcases para revisão do Diretor.',
    inputSchema: {
      milestone: z.string().min(1),
      departmentId: departmentIdSchema,
      title: z.string().min(3),
      summary: z.string().min(5),
      previewFiles: z.array(z.string()).optional(),
      previewUrl: z.string().optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ includeFullState, ...args }) => {
    const item = await store.postShowcase(args);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), lastShowcaseId: item.id }
      : { ok: true, lastShowcaseId: item.id, item };
    return {
      content: [{ type: 'text', text: `Showcase ${item.id} ("${item.title}") publicado por ${item.departmentId}.` }],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'director_review_showcase',
  {
    title: 'Avaliar Showcase do Diretor',
    description: 'Aprova ou solicita ajustes em um Showcase publicado por um departamento e enfileira continuidade para o Cronos.',
    inputSchema: {
      id: z.string().min(1),
      status: z.enum(['pending_review', 'approved', 'changes_requested']),
      feedback: z.string().optional(),
      enqueueDispatch: z.boolean().optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: directorVisibility,
      },
    },
  },
  async ({ includeFullState, ...args }) => {
    const { item, dispatchItem } = await store.reviewShowcase(args);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), reviewedShowcase: item, dispatchItem }
      : { ok: true, reviewedShowcase: item, dispatchItem };
    return {
      content: [
        {
          type: 'text',
          text: `Showcase ${item.id} atualizado para ${item.status}.${dispatchItem ? ` Dispatch ${dispatchItem.id} enfileirado.` : ''}`,
        },
      ],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'studio_log_learning',
  {
    title: 'Registrar memória e retrospectiva do departamento',
    description:
      'Registra aprendizado em MEMORY.md e/ou entrada de auto-melhoria em RETROSPECTIVES.md de um departamento (nunca modifica IDENTITY.md diretamente).',
    inputSchema: {
      departmentId: departmentIdSchema,
      memoryNote: z.string().optional(),
      retrospective: z
        .object({
          context: z.string(),
          wentWell: z.string(),
          friction: z.string(),
          lesson: z.string(),
        })
        .optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ includeFullState, ...args }) => {
    const res = await store.logLearning(args);
    const structuredContent = includeFullState
      ? { ...(await store.getState()) }
      : { ok: true, departmentId: args.departmentId, ...res };
    return {
      content: [
        {
          type: 'text',
          text: `Aprendizado registrado para ${args.departmentId} (memory=${res.memoryUpdated}, retro=${res.retrospectiveUpdated}).`,
        },
      ],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'director_save_department_doc',
  {
    title: 'Editar memória ou identidade do departamento (Diretor)',
    description: 'Permite ao Diretor editar diretamente MEMORY.md ou IDENTITY.md de qualquer departamento na UI.',
    inputSchema: {
      departmentId: departmentIdSchema,
      doc: z.enum(['identity', 'memory']),
      content: z.string(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: directorVisibility,
      },
    },
  },
  async ({ includeFullState, ...args }) => {
    await store.saveDepartmentDoc(args);
    const structuredContent = includeFullState
      ? { ...(await store.getState()) }
      : { ok: true, departmentId: args.departmentId, doc: args.doc };
    return {
      content: [{ type: 'text', text: `${args.doc} de ${args.departmentId} atualizado pelo Diretor.` }],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'director_set_department_status',
  {
    title: 'Atualizar status operacional do departamento',
    description:
      'Atualiza o status de um departamento (idle, working, waiting_director, reviewing) e opcionalmente vincula o activeConversationId e activeTaskId para prova ao vivo.',
    inputSchema: {
      departmentId: departmentIdSchema,
      status: z.enum(['idle', 'working', 'waiting_director', 'reviewing']),
      activeConversationId: z.string().nullable().optional(),
      activeTaskId: z.string().nullable().optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ departmentId, status, activeConversationId, activeTaskId, includeFullState }) => {
    const extra: { activeConversationId?: string | null; activeTaskId?: string | null } = {};
    if (activeConversationId !== undefined) extra.activeConversationId = activeConversationId;
    if (activeTaskId !== undefined) extra.activeTaskId = activeTaskId;
    await store.updateDepartmentStatus(departmentId, status, extra);
    const structuredContent = includeFullState
      ? { ...(await store.getState()) }
      : { ok: true, departmentId, status, ...extra };
    return {
      content: [{ type: 'text', text: `Status de ${departmentId} atualizado para ${status}.` }],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'studio_audit_backlog',
  {
    title: 'Auditar backlog e fluxo (Cronos)',
    description:
      'Inspeciona o Kanban sem interromper agentes em foco: lista tarefas prontas no backlog, protegidas em foco, pendentes de revisão, sem Agente Pai ou travadas.',
    inputSchema: {
      staleMinutes: z.number().int().min(5).max(1440).optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ staleMinutes, includeFullState }) => {
    const audit = await store.auditBacklog(staleMinutes ?? 30);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), backlogAudit: audit }
      : { ok: true, backlogAudit: audit };
    return {
      content: [{ type: 'text', text: audit.summary }],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'studio_dispatch_queue',
  {
    title: 'Gerenciar fila de dispatch autônomo (Cronos)',
    description:
      'Lista, enfileira, pausa ou retoma a fila de despacho assíncrono em studio/board/dispatch-queue.json usada pelo Director Bot e pelo Cronos.',
    inputSchema: {
      action: z.enum(['list', 'enqueue', 'pause', 'resume']),
      kind: z
        .enum(['inbox_resolved', 'showcase_reviewed', 'task_ready', 'director_directive', 'task_created'])
        .optional(),
      departmentId: departmentIdSchema.optional(),
      summary: z.string().optional(),
      taskId: z.string().nullable().optional(),
      sourceId: z.string().nullable().optional(),
      preferredModel: modelTierSchema.nullable().optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ action, kind, departmentId, summary, taskId, sourceId, preferredModel, includeFullState }) => {
    if (action === 'pause' || action === 'resume') {
      const queue = await store.setStudioPaused(action === 'pause');
      const structuredContent = includeFullState
        ? { ...(await store.getState()) }
        : { ok: true, paused: queue.paused, pendingCount: queue.items.filter((i) => i.status === 'pending').length };
      return {
        content: [{ type: 'text', text: `Despacho autônomo ${queue.paused ? 'PAUSADO' : 'RETOMADO'}.` }],
        structuredContent,
      };
    }

    if (action === 'enqueue') {
      if (!departmentId || !summary) {
        throw new Error('Para action="enqueue", informe departmentId e summary.');
      }
      const item = await store.enqueueDispatch({
        kind: kind ?? 'director_directive',
        departmentId,
        summary,
        taskId: taskId ?? null,
        sourceId: sourceId ?? null,
        preferredModel: preferredModel ?? null,
      });
      const structuredContent = includeFullState
        ? { ...(await store.getState()), lastDispatchId: item.id }
        : { ok: true, item };
      return {
        content: [{ type: 'text', text: `Dispatch ${item.id} enfileirado para ${item.departmentId}.` }],
        structuredContent,
      };
    }

    const queue = await store.readDispatchQueue();
    const pending = queue.items.filter((i) => i.status === 'pending');
    const structuredContent = includeFullState
      ? { ...(await store.getState()) }
      : { ok: true, paused: queue.paused, pending, totalItems: queue.items.length };
    return {
      content: [
        {
          type: 'text',
          text: `Fila de dispatch (${queue.paused ? 'PAUSADA' : 'ATIVA'}): ${pending.length} pendente(s) de ${queue.items.length} registradas.`,
        },
      ],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'studio_read_file',
  {
    title: 'Ler arquivo do repositório (UI Preview)',
    description: 'Lê um arquivo de texto dentro do repositório FepoRag para visualização embutida na aba Showcases ou Escritório.',
    inputSchema: {
      relativePath: z.string().min(1),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ relativePath }) => {
    const cleanRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const resolved = path.resolve(repoRoot, cleanRel);
    const normalizedRoot = path.resolve(repoRoot);
    if (!resolved.startsWith(normalizedRoot + path.sep) && resolved !== normalizedRoot) {
      throw new Error('Caminho fora do repositório não é permitido.');
    }
    const raw = await fs.readFile(resolved, 'utf-8');
    const maxChars = 60_000;
    const truncated = raw.length > maxChars;
    const contentText = truncated ? `${raw.slice(0, maxChars)}\n\n... [truncado em 60 KB]` : raw;
    return {
      content: [{ type: 'text', text: `Arquivo ${cleanRel} lido (${raw.length} chars).` }],
      structuredContent: {
        filePreview: {
          relativePath: cleanRel,
          content: contentText,
          bytes: Buffer.byteLength(raw, 'utf-8'),
          truncated,
        },
      },
    };
  },
);

registerAppTool(
  server,
  'studio_jev_prepare_dispatch',
  {
    title: 'Preparar despacho cirúrgico via Jev (Roteamento + Poda de Contexto)',
    description:
      'Usa @feporag/studio-jev para recomendar o tier de modelo ideal (flash_lite/flash/pro) e podar IDENTITY/MEMORY/RETROSPECTIVES/docs enviando apenas blocos relevantes.',
    inputSchema: {
      departmentId: departmentIdSchema,
      taskId: z.string().optional(),
      prompt: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ departmentId, taskId, prompt }) => {
    const state = await store.getState();
    const dept = state.orgChart.departments.find((d) => d.id === departmentId);
    if (!dept) {
      throw new Error(`Departamento não encontrado: ${departmentId}`);
    }
    const task = taskId ? state.tasks.find((t) => t.id === taskId) : undefined;
    const title = task?.title ?? prompt?.slice(0, 80) ?? `Diretiva para ${dept.agentName}`;
    const description = task?.description ?? prompt ?? '';

    const routing = await routeTaskModel(jevClient, {
      id: task?.id,
      title,
      departmentId: departmentId as StudioDepartmentId,
      priority: task?.priority ?? 'medium',
      description,
      acceptanceCriteria: task?.acceptanceCriteria,
    });

    const docs = state.departmentDocs[dept.id];
    const blocks: ContextBlock[] = [
      ...splitMarkdownBlocks(`studio/departments/${dept.id}/IDENTITY.md`, docs.identity, { pinned: true }),
      ...splitMarkdownBlocks(`studio/departments/${dept.id}/MEMORY.md`, docs.memory, { pinned: false }),
      ...splitMarkdownBlocks(`studio/departments/${dept.id}/RETROSPECTIVES.md`, docs.retrospectives, {
        pinned: false,
      }),
    ];
    try {
      const docsDir = path.join(repoRoot, 'docs');
      const mdFiles = (await fs.readdir(docsDir)).filter((f) => f.endsWith('.md')).sort();
      for (const f of mdFiles) {
        const md = await fs.readFile(path.join(docsDir, f), 'utf-8');
        blocks.push(...splitMarkdownBlocks(`docs/${f}`, md, { pinned: false, maxBlockChars: 1400 }));
      }
    } catch {
      // docs opcional
    }

    const skillContext = await loadTaskSkillContext(repoRoot, task, state.tasks);
    const pruned = await pruneContextBlocks(jevClient, {
      taskTitle: title,
      taskDescription: description,
      blocks,
      maxBlocks: 6,
      maxChars: Math.max(0, 5600 - skillContext.length),
    });

    const parent = task?.parentAgentId
      ? state.orgChart.departments.find((d) => d.id === task.parentAgentId)
      : undefined;

    const surgicalPrompt = [
      `[FepoRag Studio → @${dept.id} | ${dept.agentName} (${dept.title})]`,
      `[Roteamento Jev: modelo recomendado = ${routing.model} (${routing.source}) | contexto podado: ~${pruned.estimatedTokensSaved} tokens economizados]`,
      `Fronteiras 🟢: ${dept.ownedPaths.join(', ')}`,
      `Proibido editar 🔴: ${dept.restrictedPaths.join(', ') || '(nenhuma)'}`,
      '',
      task
        ? `Tarefa ${task.id} (${task.milestone}) · Agente Pai: ${parent?.agentName ?? 'Orion'}: "${task.title}"\n${task.description}${
            task.acceptanceCriteria.length
              ? `\nCritérios:\n${task.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`
              : ''
          }`
        : `Diretiva do Diretor (Felipe):\n${description}`,
      '',
      '### Contexto Cirúrgico Selecionado pelo Jev',
      ...pruned.selected.map((b) => `#### ${b.sourcePath} — ${b.title}\n${b.content}`),
      ...(skillContext ? ['', skillContext] : []),
      '',
      `Ao concluir: valide/teste, atualize MEMORY.md/RETROSPECTIVES.md via studio_log_learning${
        task ? `, envie os arquivos de ${task.id} via studio_submit_task` : ''
      } e publique Showcase se houver entrega visível.`,
    ].join('\n');

    return {
      content: [
        {
          type: 'text',
          text: `Jev roteou ${task?.id ?? dept.id} → ${routing.model} (${routing.source}), economizando ~${pruned.estimatedTokensSaved} tokens.`,
        },
      ],
      structuredContent: {
        jevDispatchPlan: {
          recommendedModel: routing.model,
          routingSource: routing.source,
          routingReason: routing.reason,
          estimatedTokensSaved: pruned.estimatedTokensSaved,
          selectedBlocksCount: pruned.selected.length,
          droppedBlocksCount: pruned.dropped.length,
          surgicalPrompt,
          jevConfigured: jevClient.isConfigured(),
        },
      },
    };
  },
);

registerAppTool(
  server,
  'studio_jev_sprint_review',
  {
    title: 'Revisão Jev da Sprint & Auto-Melhoria (Aegis + Cronos)',
    description:
      'Avalia saúde da Sprint, utilidade dos 14 departamentos (Zero-Lixo) e lições em RETROSPECTIVES.md candidatas a regras permanentes em IDENTITY.md.',
    inputSchema: {
      staleMinutes: z.number().int().min(5).max(1440).optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ staleMinutes }) => {
    const [state, audit] = await Promise.all([
      store.getState(),
      store.auditBacklog(staleMinutes ?? 30),
    ]);

    const deptSnapshots = state.orgChart.departments.map((dept) => {
      const deptTasks = state.tasks.filter((t) => t.departmentId === dept.id);
      return {
        departmentId: dept.id as StudioDepartmentId,
        agentName: dept.agentName,
        activeTasks: deptTasks.filter((t) => t.status === 'in_progress').length,
        reviewTasks: deptTasks.filter((t) => t.status === 'review').length,
        doneTasks: deptTasks.filter((t) => t.status === 'done').length,
        backlogTasks: deptTasks.filter((t) => t.status === 'backlog').length,
        retrospectiveExcerpt: state.departmentDocs[dept.id]?.retrospectives ?? '',
      };
    });

    const rawSprintReview = await evaluateSprintImprovements(jevClient, {
      milestone: state.orgChart.currentMilestone,
      departments: deptSnapshots,
      readyBacklogTaskIds: audit.readyToStart,
      stalledTaskIds: audit.stalled,
    });

    const filteredCandidates = rawSprintReview.identityCandidates.filter((cand) => {
      const normalized = cand.suggestedRule.trim().toLowerCase();
      const identityText = (state.departmentDocs[cand.departmentId]?.identity ?? '').toLowerCase();
      if (identityText.includes(normalized)) return false;
      const alreadyInInbox = state.inbox.some(
        (item) =>
          item.departmentId === cand.departmentId &&
          item.type === 'self-improvement' &&
          (item.status === 'open' || item.status === 'approved') &&
          (item.proposedIdentityRule ?? '').trim().toLowerCase() === normalized,
      );
      return !alreadyInInbox;
    });
    const sprintReview = { ...rawSprintReview, identityCandidates: filteredCandidates };

    return {
      content: [{ type: 'text', text: sprintReview.summary }],
      structuredContent: {
        ...state,
        backlogAudit: audit,
        sprintReview,
      },
    };
  },
);

registerAppTool(
  server,
  'studio_post_message',
  {
    title: 'Enviar mensagem interna entre departamentos',
    description:
      'Registra uma mensagem curta e estruturada no barramento studio/board/agent-messages.json (ex.: contract_request para Orion, bug_report para Kael, asset_request para Milo/Bardo).',
    inputSchema: {
      from: departmentIdSchema,
      to: departmentIdSchema,
      kind: z.enum(['contract_request', 'bug_report', 'asset_request', 'handoff_note', 'tech_escalation', 'answer']),
      title: z.string().min(3).max(140),
      body: z.string().min(3).max(2000),
      taskId: z.string().optional(),
      files: z.array(z.string()).max(12).optional(),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async (args) => {
    const msg = await store.postAgentMessage(args);
    return {
      content: [{ type: 'text', text: `Mensagem ${msg.id} enviada: ${msg.from} → ${msg.to} (${msg.kind}).` }],
      structuredContent: { message: msg },
    };
  },
);

registerAppTool(
  server,
  'studio_list_messages',
  {
    title: 'Listar mensagens internas entre departamentos',
    description: 'Lista mensagens abertas ou todas as mensagens do barramento inter-agentes.',
    inputSchema: {
      to: departmentIdSchema.optional(),
      status: z.enum(['open', 'resolved']).optional(),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async (args) => {
    const all = await store.readAgentMessages();
    const filtered = all.filter((m) => (!args?.to || m.to === args.to) && (!args?.status || m.status === args.status));
    return {
      content: [{ type: 'text', text: `${filtered.length} mensagem(ns) encontrada(s).` }],
      structuredContent: { messages: filtered },
    };
  },
);

registerAppTool(
  server,
  'studio_resolve_message',
  {
    title: 'Resolver mensagem interna',
    description: 'Marca uma mensagem interna como resolvida com uma resposta breve.',
    inputSchema: {
      id: z.string().min(1),
      reply: z.string().max(1000).optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async ({ includeFullState, ...args }) => {
    const msg = await store.resolveAgentMessage(args);
    const structuredContent = includeFullState
      ? { ...(await store.getState()), message: msg }
      : { message: msg };
    return {
      content: [{ type: 'text', text: `Mensagem ${msg.id} resolvida.` }],
      structuredContent,
    };
  },
);

registerAppTool(
  server,
  'studio_game_server_status',
  {
    title: 'Status do servidor do jogo local',
    description: 'Verifica se o servidor de teste do jogo (http://localhost:5173) está ativo.',
    inputSchema: {},
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async () => {
    const gameServer = await getGameServerStatus();
    return {
      content: [{ type: 'text', text: `Servidor do jogo: ${gameServer.running ? 'online' : 'offline'} (${gameServer.url}).` }],
      structuredContent: { gameServer },
    };
  },
);

registerAppTool(
  server,
  'director_start_game_server',
  {
    title: 'Build e servidor do jogo local',
    description: 'Executa npm run build:client e serve apps/client/dist em http://localhost:5173 (encerra automaticamente ao fechar o navegador).',
    inputSchema: {},
    _meta: { ui: { visibility: directorVisibility } },
  },
  async () => {
    const gameServer = await startGameServer(repoRoot);
    return {
      content: [{ type: 'text', text: `Build concluído e jogo disponível em ${gameServer.url}.` }],
      structuredContent: { gameServer },
    };
  },
);

registerAppTool(
  server,
  'director_stop_game_server',
  {
    title: 'Parar servidor do jogo local',
    description: 'Encerra o servidor do jogo iniciado pelo FepoRag Studio.',
    inputSchema: {},
    _meta: { ui: { visibility: directorVisibility } },
  },
  async () => {
    const gameServer = await stopGameServer();
    return {
      content: [{ type: 'text', text: `Servidor do jogo: ${gameServer.running ? 'online' : 'offline'}.` }],
      structuredContent: { gameServer },
    };
  },
);

registerAppTool(
  server,
  'studio_get_runtime_config',
  {
    title: 'Ler configuração de motor IA',
    description: 'Lê studio/board/runtime-config.json com o modo ativo (auto vs local/deepseek_only), roster da sprint e status de failover.',
    inputSchema: {},
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async () => {
    const runtimeConfig = await readRuntimeConfigSafe();
    return {
      content: [{ type: 'text', text: `Motor IA: ${runtimeConfig.aiMode} (${runtimeConfig.deepseekModel}), failover=${runtimeConfig.fallbackActive}.` }],
      structuredContent: { runtimeConfig },
    };
  },
);

registerAppTool(
  server,
  'director_set_ai_mode',
  {
    title: 'Alternar motor de IA da agência',
    description: 'Alterna entre modo auto (Nuvem → failover local Ollama) e deepseek_only (100% local Ollama).',
    inputSchema: {
      aiMode: z.enum(['auto', 'deepseek_only']),
      deepseekModel: z.string().min(1).max(120).optional(),
    },
    _meta: { ui: { visibility: directorVisibility } },
  },
  async ({ aiMode, deepseekModel }) => {
    const runtimeConfig = await writeRuntimeConfigPatch({ aiMode, deepseekModel });
    return {
      content: [{ type: 'text', text: `Motor IA alterado para ${runtimeConfig.aiMode} (${runtimeConfig.deepseekModel}).` }],
      structuredContent: { runtimeConfig },
    };
  },
);

registerAppTool(
  server,
  'studio_write_architect_spec',
  {
    title: 'Gravar mini-spec do Arquiteto (Maestro)',
    description:
      'Anexa a uma tarefa um plano cirúrgico (arquivos-alvo + instruções exatas) para o executor local Qwen rodar a custo zero.',
    inputSchema: {
      taskId: z.string().min(1),
      targetFiles: z.array(z.string().min(1)).min(1).max(12),
      plan: z.string().min(10).max(4000),
      authoredBy: z.string().max(80).optional(),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async ({ taskId, targetFiles, plan, authoredBy }) => {
    const task = await store.saveArchitectSpec(taskId, { targetFiles, plan, authoredBy });
    return {
      content: [{ type: 'text', text: `Spec gravada em ${task.id} (${task.architectSpec?.targetFiles.length} arquivo(s)).` }],
      structuredContent: { task },
    };
  },
);

registerAppTool(
  server,
  'studio_get_task_diff',
  {
    title: 'Diff enxuto de uma tarefa',
    description: 'Retorna `git diff HEAD` limitado aos arquivos da última entrega (ou da spec/escopo) para revisão barata.',
    inputSchema: { taskId: z.string().min(1), maxChars: z.number().int().min(500).max(30000).optional() },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async ({ taskId, maxChars }) => {
    const task = (await store.readTasks()).find((t) => t.id === taskId);
    if (!task) throw new Error(`Tarefa não encontrada: ${taskId}`);
    const files = task.deliveries?.at(-1)?.files ?? task.architectSpec?.targetFiles ?? task.autonomy?.targetFiles ?? [];
    if (!files.length) return { content: [{ type: 'text', text: 'Sem arquivos associados à tarefa.' }] };
    const { stdout } = await promisify(execFile)('git', ['-C', repoRoot, '--literal-pathspecs', 'diff', '--no-ext-diff', 'HEAD', '--', ...files], { maxBuffer: 4_000_000, windowsHide: true });
    const limit = maxChars ?? 12000;
    const text = stdout.length > limit ? `${stdout.slice(0, limit)}\n...[diff truncado]` : stdout || '(sem diferenças)';
    return { content: [{ type: 'text', text }], structuredContent: { files } };
  },
);

registerAppTool(
  server,
  'studio_list_pipelines',
  {
    title: 'Listar pipelines de feature',
    description: 'Lista templates de pipeline (DAG de tarefas entre departamentos).',
    inputSchema: {},
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async () => ({
    content: [{ type: 'text', text: JSON.stringify(PIPELINE_TEMPLATES) }],
    structuredContent: { templates: PIPELINE_TEMPLATES },
  }),
);

registerAppTool(
  server,
  'studio_create_pipeline',
  {
    title: 'Criar pipeline de feature',
    description: 'Cria o DAG de tarefas de um template (idempotente por slug).',
    inputSchema: {
      templateId: z.enum(['new_class', 'new_map_ring', 'new_item_set', 'visual_polish', 'bugfix_simulation']),
      slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
      titlePrefix: z.string().min(2).max(80),
      summary: z.string().min(3).max(600),
      milestone: z.string().max(120).optional(),
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  async (args) => {
    const tasks = await store.createFeaturePipeline(args);
    return {
      content: [{ type: 'text', text: `Pipeline ${args.slug}: ${tasks.map((t) => t.id).join(', ')}` }],
      structuredContent: { tasks },
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `[feporag-studio] MCP server running on stdio (repoRoot=${repoRoot}, directorMode=${isDirectorMode})`,
  );
}

main().catch((err) => {
  console.error('[feporag-studio] Fatal error:', err);
  process.exit(1);
});
