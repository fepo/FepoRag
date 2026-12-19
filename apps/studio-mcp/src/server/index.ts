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
  'ui-designer',
  'game-designer',
  'qa-engineer',
  'ops-watcher',
  'repo-auditor',
  'ux-reviewer',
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

const server = new McpServer({
  name: 'feporag-studio',
  version: '0.2.0',
});

registerAppResource(
  server,
  'FepoRag Studio UI',
  APP_URI,
  {
    description: 'Painel interativo do Diretor para gerenciar os 7 departamentos agênticos do FepoRag.',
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
    const [state, { text }] = await Promise.all([store.getState(), buildStudioSummaryText()]);
    return {
      content: [{ type: 'text', text }],
      structuredContent: {
        ...state,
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
      const [state, { text }] = await Promise.all([store.getState(), buildStudioSummaryText()]);
      return {
        content: [{ type: 'text', text }],
        structuredContent: { ...state },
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
      description: z.string().optional(),
      acceptanceCriteria: z.array(z.string()).optional(),
      includeFullState: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ includeFullState, ...args }) => {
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
      'Permite que um departamento faça uma pergunta criativa, peça aprovação ou proponha uma regra de auto-melhoria para o seu IDENTITY.md.',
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

    const pruned = await pruneContextBlocks(jevClient, {
      taskTitle: title,
      taskDescription: description,
      blocks,
      maxBlocks: 6,
      maxChars: 5600,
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
      '',
      `Ao concluir: valide/teste, atualize MEMORY.md/RETROSPECTIVES.md via studio_log_learning${
        task ? `, mova ${task.id} para "review" via studio_upsert_task` : ''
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
      'Avalia saúde da Sprint, utilidade dos 9 departamentos (Zero-Lixo) e lições em RETROSPECTIVES.md candidatas a regras permanentes em IDENTITY.md.',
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

    const sprintReview = await evaluateSprintImprovements(jevClient, {
      milestone: state.orgChart.currentMilestone,
      departments: deptSnapshots,
      readyBacklogTaskIds: audit.readyToStart,
      stalledTaskIds: audit.stalled,
    });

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
