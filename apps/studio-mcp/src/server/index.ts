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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://feporag-studio/app.html';

const departmentIdSchema = z.enum([
  'tech-lead',
  'core-engineer',
  'art-tech',
  'ui-designer',
  'game-designer',
  'qa-engineer',
]);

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

const repoRoot = resolveRepoRoot();
const store = new StudioStore(repoRoot);

const server = new McpServer({
  name: 'feporag-studio',
  version: '0.1.0',
});

registerAppResource(
  server,
  'FepoRag Studio UI',
  APP_URI,
  {
    description: 'Painel interativo do Diretor para gerenciar os 6 departamentos agênticos do FepoRag.',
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
  const state = await store.getState();
  const openInbox = state.inbox.filter((i) => i.status === 'open').length;
  const pendingShowcases = state.showcases.filter((s) => s.status === 'pending_review').length;
  const activeTasks = state.tasks.filter((t) => t.status === 'in_progress' || t.status === 'review').length;
  const text = [
    `FepoRag Studio conectado em ${state.repoRoot}`,
    `Milestone atual: ${state.orgChart.currentMilestone}`,
    `Departamentos: ${state.orgChart.departments.length} | Tarefas totais: ${state.tasks.length} (${activeTasks} ativas) | Inbox aberta: ${openInbox} | Showcases pendentes: ${pendingShowcases}`,
  ].join('\n');
  return { state, text };
}

registerAppTool(
  server,
  'open_feporag_studio',
  {
    title: 'FepoRag Studio',
    description:
      'Abre o painel de comando do FepoRag Studio (escritório dos 6 agentes, Inbox do Diretor, Kanban de Sprints e Vitrine de Showcases).',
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
    const { state, text } = await buildStudioSummaryText();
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
      'Retorna o estado atualizado do FepoRag Studio (organograma, tarefas do Kanban, Inbox do Diretor, Showcases e documentos de memória dos 6 cargos).',
    inputSchema: {},
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async () => {
    const { state, text } = await buildStudioSummaryText();
    return {
      content: [{ type: 'text', text }],
      structuredContent: { ...state },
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
      milestone: z.string().optional(),
      status: z.enum(['backlog', 'in_progress', 'review', 'done']).optional(),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      description: z.string().optional(),
      acceptanceCriteria: z.array(z.string()).optional(),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async (args) => {
    const task = await store.upsertTask(args);
    const state = await store.getState();
    return {
      content: [
        {
          type: 'text',
          text: `Tarefa ${task.id} (${task.title}) salva em ${task.status} para ${task.departmentId}.`,
        },
      ],
      structuredContent: { ...state, lastTaskId: task.id },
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
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ taskId }) => {
    await store.deleteTask(taskId);
    const state = await store.getState();
    return {
      content: [{ type: 'text', text: `Tarefa ${taskId} removida.` }],
      structuredContent: { ...state },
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
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async (args) => {
    const item = await store.postInboxItem(args);
    const state = await store.getState();
    return {
      content: [
        {
          type: 'text',
          text: `Item ${item.id} (${item.type}) enviado por ${item.departmentId} para a Inbox do Diretor.`,
        },
      ],
      structuredContent: { ...state, lastInboxId: item.id },
    };
  },
);

registerAppTool(
  server,
  'director_resolve_inbox',
  {
    title: 'Resolver item da Inbox do Diretor',
    description:
      'Responde, aprova ou rejeita um item na Inbox do Diretor. Para propostas self-improvement aprovadas, atualiza automaticamente o IDENTITY.md do departamento.',
    inputSchema: {
      id: z.string().min(1),
      decision: z.enum(['answered', 'approved', 'rejected']),
      reply: z.string(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const { item, identityUpdated } = await store.resolveInboxItem(args);
    const state = await store.getState();
    return {
      content: [
        {
          type: 'text',
          text: `Item ${item.id} marcado como ${item.status}.${identityUpdated ? ' IDENTITY.md atualizado automaticamente!' : ''}`,
        },
      ],
      structuredContent: { ...state, resolvedItem: item, identityUpdated },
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
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async (args) => {
    const item = await store.postShowcase(args);
    const state = await store.getState();
    return {
      content: [{ type: 'text', text: `Showcase ${item.id} ("${item.title}") publicado por ${item.departmentId}.` }],
      structuredContent: { ...state, lastShowcaseId: item.id },
    };
  },
);

registerAppTool(
  server,
  'director_review_showcase',
  {
    title: 'Avaliar Showcase do Diretor',
    description: 'Aprova ou solicita ajustes em um Showcase publicado por um departamento.',
    inputSchema: {
      id: z.string().min(1),
      status: z.enum(['pending_review', 'approved', 'changes_requested']),
      feedback: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const item = await store.reviewShowcase(args);
    const state = await store.getState();
    return {
      content: [{ type: 'text', text: `Showcase ${item.id} atualizado para ${item.status}.` }],
      structuredContent: { ...state, reviewedShowcase: item },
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
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async (args) => {
    const res = await store.logLearning(args);
    const state = await store.getState();
    return {
      content: [
        {
          type: 'text',
          text: `Aprendizado registrado para ${args.departmentId} (memory=${res.memoryUpdated}, retro=${res.retrospectiveUpdated}).`,
        },
      ],
      structuredContent: { ...state },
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
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    await store.saveDepartmentDoc(args);
    const state = await store.getState();
    return {
      content: [{ type: 'text', text: `${args.doc} de ${args.departmentId} atualizado pelo Diretor.` }],
      structuredContent: { ...state },
    };
  },
);

registerAppTool(
  server,
  'director_set_department_status',
  {
    title: 'Atualizar status operacional do departamento',
    description: 'Atualiza o status de um departamento (idle, working, waiting_director, reviewing).',
    inputSchema: {
      departmentId: departmentIdSchema,
      status: z.enum(['idle', 'working', 'waiting_director', 'reviewing']),
    },
    _meta: {
      ui: {
        visibility: ['model', 'app'],
      },
    },
  },
  async ({ departmentId, status }) => {
    await store.updateDepartmentStatus(departmentId, status);
    const state = await store.getState();
    return {
      content: [{ type: 'text', text: `Status de ${departmentId} atualizado para ${status}.` }],
      structuredContent: { ...state },
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[feporag-studio] MCP server running on stdio (repoRoot=${repoRoot})`);
}

main().catch((err) => {
  console.error('[feporag-studio] Fatal error:', err);
  process.exit(1);
});
