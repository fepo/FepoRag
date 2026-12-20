import fs from 'node:fs/promises';
import path from 'node:path';
import {
  StudioStore,
  VALID_DEPARTMENTS,
  type DepartmentId,
  type DepartmentStatus,
  type InboxItem,
  type PipelineTemplateId,
  type ProofState,
  type ShowcaseItem,
  type TaskStatus,
} from '../../../packages/studio-core/dist/src/index.js';
import {
  JevClient,
  classifyDirectorMessage,
  evaluateProgressWorthReporting,
  triageDirectorInboxItem,
  type ProgressChangeEvent,
  type StudioDepartmentId,
} from '../../../packages/studio-jev/dist/src/index.js';
import { RedLightGuard } from './red-light-guard.js';
import { readAutonomyStatus } from './autonomy.js';
import type { CronosCycleReport } from './cronos-dispatcher.js';
import { buildChatContext, isLocalQuestion } from './ollama-chat.js';
import {
  createGameLinkService,
  type GameLinkService,
  type GameLinkStatus,
} from './game-link.js';
import {
  askProjectQuestion,
  type ProjectHarnessExtraTool,
} from './project-harness.js';
import { checksForDepartment, routeInboxItemToAgent } from './proactive-remediation.js';
import {
  clearGeminiFallback,
  isDeepSeekFallbackActive,
  readAgencyRuntimeConfig,
  writeAgencyRuntimeConfig,
  type AgencyAiMode,
} from './runtime-config.js';
import {
  transcribeVoiceAudio,
  type TelegramCallbackQuery,
  type TelegramInlineButton,
  type TelegramMessage,
  type TelegramTransport,
  type TelegramUpdate,
} from './telegram.js';

interface PersistedBotState {
  lastUpdateId: number;
  notifiedInboxIds: string[];
  notifiedShowcaseIds: string[];
  seededSnapshots: boolean;
  taskSnapshots: Record<string, { status: TaskStatus; updatedAt?: string }>;
  deptSnapshots: Record<
    string,
    { status: DepartmentStatus; activeTaskId?: string | null; proofState?: ProofState }
  >;
  pendingProgressEvents: ProgressChangeEvent[];
  lastCtoReportAt: string | null;
  lastNotifiedFallbackAt: string | null;
  pendingReply: {
    kind: 'inbox' | 'showcase_changes';
    targetId: string;
    promptedAt: string;
  } | null;
}

export interface DirectorBotEngineOptions {
  store: StudioStore;
  jev: JevClient;
  telegram: TelegramTransport;
  directorTelegramId: string;
  stateFilePath: string;
  geminiApiKey?: string | null;
  openaiApiKey?: string | null;
  localChat?: (question: string, context: string) => Promise<string>;
  gameLink?: GameLinkService;
  runCronosNow?: () => Promise<CronosCycleReport>;
  planSprintNow?: () => Promise<string[]>;
  checkOllamaStatus?: (model: string) => Promise<{ ok: boolean; detail: string }>;
}

function createDefaultState(): PersistedBotState {
  return {
    lastUpdateId: 0,
    notifiedInboxIds: [],
    notifiedShowcaseIds: [],
    seededSnapshots: false,
    taskSnapshots: {},
    deptSnapshots: {},
    pendingProgressEvents: [],
    lastCtoReportAt: null,
    lastNotifiedFallbackAt: null,
    pendingReply: null,
  };
}

const VALID_PIPELINE_TEMPLATES: readonly PipelineTemplateId[] = [
  'new_class',
  'new_map_ring',
  'new_item_set',
  'visual_polish',
  'bugfix_simulation',
];

const AGENT_NAME_ALIASES: Record<string, DepartmentId> = {
  orion: 'tech-lead',
  kael: 'core-engineer',
  lyra: 'art-tech',
  milo: 'pixel-artist',
  vega: 'ui-designer',
  bardo: 'audio-designer',
  soren: 'game-designer',
  kira: 'item-designer',
  atlas: 'world-builder',
  nora: 'qa-engineer',
  cronos: 'ops-watcher',
  aegis: 'repo-auditor',
  iris: 'ux-reviewer',
  ronan: 'playtester',
};

function resolveDepartmentInput(raw: string): DepartmentId | null {
  const key = raw.trim().toLowerCase();
  if ((VALID_DEPARTMENTS as readonly string[]).includes(key)) return key as DepartmentId;
  return AGENT_NAME_ALIASES[key] ?? null;
}

function buildMenuKeyboard(): TelegramInlineButton[][] {
  return [
    [
      { text: '📊 CTO', callback_data: 'act:cto' },
      { text: '📋 Tarefas', callback_data: 'act:board' },
    ],
    [
      { text: '📬 Inbox', callback_data: 'act:inbox' },
      { text: '🎬 Showcases', callback_data: 'act:showcases' },
    ],
    [
      { text: '🚀 Rodar Cronos', callback_data: 'act:run' },
      { text: '🧠 Planejar Sprint', callback_data: 'act:plan' },
    ],
    [
      { text: '🆓 DeepSeek 100%', callback_data: 'mode:deepseek_only' },
      { text: '⚡ Auto (Gemini→DS)', callback_data: 'mode:auto' },
    ],
    [
      { text: '⏸️ Pausar', callback_data: 'act:pause' },
      { text: '▶️ Retomar', callback_data: 'act:resume' },
      { text: '🎮 Jogo', callback_data: 'act:jogo' },
    ],
  ];
}

function renderProgressBar(done: number, total: number, width = 8): string {
  if (total <= 0) return '░'.repeat(width);
  const filled = Math.min(width, Math.max(0, Math.round((done / total) * width)));
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function statusEmoji(status: string): string {
  switch (status) {
    case 'working':
      return '🟢';
    case 'waiting_director':
      return '🟡';
    case 'reviewing':
      return '🔎';
    default:
      return '⚪';
  }
}

function formatGameLinkSummary(status: GameLinkStatus): string {
  const lines = [
    `🎮 Jogo local: ${status.url}`,
    status.running
      ? '🟢 Servidor no ar agora.'
      : status.starting
        ? '🟡 Servidor iniciando...'
        : '⚪ Servidor offline agora.',
    'A URL localhost só abre no PC onde o servidor está rodando.',
  ];
  if (!status.running && !status.starting) {
    lines.push('Para subir: /jogar (ou npm run dev na raiz).');
  }
  return lines.join('\n');
}

export class DirectorBotEngine {
  private readonly store: StudioStore;
  private readonly jev: JevClient;
  private readonly telegram: TelegramTransport;
  private readonly directorId: string;
  private readonly stateFilePath: string;
  private readonly guard = new RedLightGuard();
  private readonly voiceKeys: { geminiApiKey?: string | null; openaiApiKey?: string | null };
  private readonly localChat: (question: string, context: string) => Promise<string>;
  private readonly gameLink: GameLinkService;
  private readonly runCronosNow?: () => Promise<CronosCycleReport>;
  private readonly planSprintNow?: () => Promise<string[]>;
  private readonly checkOllamaStatus?: (model: string) => Promise<{ ok: boolean; detail: string }>;
  private cronosRunning = false;
  private planningRunning = false;
  private state: PersistedBotState = createDefaultState();
  private loaded = false;

  constructor(options: DirectorBotEngineOptions) {
    this.store = options.store;
    this.jev = options.jev;
    this.telegram = options.telegram;
    this.directorId = String(options.directorTelegramId).trim();
    this.stateFilePath = options.stateFilePath;
    this.gameLink = options.gameLink ?? createGameLinkService(this.store.repoRoot);
    this.runCronosNow = options.runCronosNow;
    this.planSprintNow = options.planSprintNow;
    this.checkOllamaStatus = options.checkOllamaStatus;
    this.localChat =
      options.localChat ??
      ((question, context) =>
        askProjectQuestion(question, {
          repoRoot: this.store.repoRoot,
          extraContext: context,
          extraTools: this.buildAssistantTools(),
          gameLink: this.gameLink,
        }));
    this.voiceKeys = {
      geminiApiKey: options.geminiApiKey ?? null,
      openaiApiKey: options.openaiApiKey ?? null,
    };
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.stateFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedBotState>;
      this.state = {
        lastUpdateId: parsed.lastUpdateId ?? 0,
        notifiedInboxIds: Array.isArray(parsed.notifiedInboxIds) ? parsed.notifiedInboxIds : [],
        notifiedShowcaseIds: Array.isArray(parsed.notifiedShowcaseIds)
          ? parsed.notifiedShowcaseIds
          : [],
        seededSnapshots: Boolean(parsed.seededSnapshots),
        taskSnapshots: parsed.taskSnapshots ?? {},
        deptSnapshots: parsed.deptSnapshots ?? {},
        pendingProgressEvents: Array.isArray(parsed.pendingProgressEvents)
          ? parsed.pendingProgressEvents
          : [],
        lastCtoReportAt: parsed.lastCtoReportAt ?? null,
        lastNotifiedFallbackAt: parsed.lastNotifiedFallbackAt ?? null,
        pendingReply: parsed.pendingReply ?? null,
      };
    } catch {
      this.state = createDefaultState();
    }
    this.loaded = true;
  }

  getLastUpdateId(): number {
    return this.state.lastUpdateId;
  }

  private async saveState(): Promise<void> {
    await fs.mkdir(path.dirname(this.stateFilePath), { recursive: true });
    await fs.writeFile(this.stateFilePath, `${JSON.stringify(this.state, null, 2)}\n`, 'utf-8');
  }

  private isAuthorized(userId: number | string | undefined): boolean {
    if (!this.directorId || userId === undefined) return false;
    return String(userId) === this.directorId;
  }

  /**
   * Watches studio/inbox-director, studio/showcases, and task/department progress.
   * Pushes Inbox/Showcase cards immediately and sends Jev-filtered CTO progress reports when useful.
   */
  async pollStudioNotifications(): Promise<{
    inboxSent: number;
    showcasesSent: number;
    ctoReportSent: boolean;
  }> {
    await this.init();
    const [inbox, showcases, orgChart, tasks] = await Promise.all([
      this.store.readInbox(),
      this.store.readShowcases(),
      this.store.readOrgChart(),
      this.store.readTasks(),
    ]);

    let inboxSent = 0;
    let showcasesSent = 0;
    let ctoReportSent = false;
    let stateDirty = false;
    const seenInbox = new Set(this.state.notifiedInboxIds);
    const seenShowcases = new Set(this.state.notifiedShowcaseIds);

    const runtimeCfg = await readAgencyRuntimeConfig(this.store.repoRoot);
    if (
      runtimeCfg.fallbackActive &&
      runtimeCfg.fallbackActivatedAt &&
      runtimeCfg.fallbackActivatedAt !== this.state.lastNotifiedFallbackAt
    ) {
      await this.telegram.sendMessage(
        this.directorId,
        [
          '⚡🔄 FAILOVER AUTOMÁTICO ATIVADO',
          `O Gemini/executor principal atingiu o limite ou ficou indisponível.`,
          `A agência alternou automaticamente para o DeepSeek local gratuito (${runtimeCfg.deepseekModel}).`,
          runtimeCfg.fallbackReason ? `Motivo: ${runtimeCfg.fallbackReason.slice(0, 200)}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        [
          [
            { text: '📊 /cto', callback_data: 'act:cto' },
            { text: '🤖 /modo', callback_data: 'mode:deepseek_only' },
          ],
        ],
      );
      this.state.lastNotifiedFallbackAt = runtimeCfg.fallbackActivatedAt;
      stateDirty = true;
    }

    for (const item of inbox) {
      if (item.status !== 'open' || seenInbox.has(item.id)) continue;
      const triage = await triageDirectorInboxItem(this.jev, item);
      if (triage.route === 'agent_remediation') {
        await routeInboxItemToAgent(this.store, item, triage);
        seenInbox.add(item.id);
        stateDirty = true;
        continue;
      }
      await this.sendInboxCard(item);
      seenInbox.add(item.id);
      inboxSent += 1;
      stateDirty = true;
    }

    for (const shw of showcases) {
      if (shw.status !== 'pending_review' || seenShowcases.has(shw.id)) continue;
      await this.sendShowcaseCard(shw);
      seenShowcases.add(shw.id);
      showcasesSent += 1;
      stateDirty = true;
    }

    // Probe live activity for active/working departments to track stalls and progress
    const liveEntries = await Promise.all(
      orgChart.departments.map(async (d) => [d.id, await this.store.probeLiveActivity(d)] as const),
    );
    const liveById = new Map(liveEntries);

    if (!this.state.seededSnapshots) {
      for (const t of tasks) {
        this.state.taskSnapshots[t.id] = { status: t.status, updatedAt: t.updatedAt };
      }
      for (const d of orgChart.departments) {
        this.state.deptSnapshots[d.id] = {
          status: d.status,
          activeTaskId: d.activeTaskId ?? null,
          proofState: liveById.get(d.id)?.proofState ?? 'idle',
        };
      }
      this.state.seededSnapshots = true;
      stateDirty = true;
    } else {
      const newEvents: ProgressChangeEvent[] = [];

      for (const t of tasks) {
        const prev = this.state.taskSnapshots[t.id];
        if (!prev) {
          if (t.status === 'in_progress') {
            newEvents.push({
              kind: 'task_started',
              departmentId: t.departmentId,
              taskId: t.id,
              title: t.title,
            });
          } else if (t.status === 'review') {
            newEvents.push({
              kind: 'task_review',
              departmentId: t.departmentId,
              taskId: t.id,
              title: t.title,
            });
          } else if (t.status === 'done') {
            newEvents.push({
              kind: 'task_done',
              departmentId: t.departmentId,
              taskId: t.id,
              title: t.title,
            });
          }
          this.state.taskSnapshots[t.id] = { status: t.status, updatedAt: t.updatedAt };
          stateDirty = true;
        } else if (prev.status !== t.status) {
          if (t.status === 'in_progress') {
            newEvents.push({
              kind: 'task_started',
              departmentId: t.departmentId,
              taskId: t.id,
              title: t.title,
              detail: `${prev.status} → in_progress`,
            });
          } else if (t.status === 'review') {
            newEvents.push({
              kind: 'task_review',
              departmentId: t.departmentId,
              taskId: t.id,
              title: t.title,
              detail: 'Pronta para revisão/QA',
            });
          } else if (t.status === 'done') {
            newEvents.push({
              kind: 'task_done',
              departmentId: t.departmentId,
              taskId: t.id,
              title: t.title,
              detail: 'Concluída!',
            });
          }
          this.state.taskSnapshots[t.id] = { status: t.status, updatedAt: t.updatedAt };
          stateDirty = true;
        }
      }

      for (const d of orgChart.departments) {
        const live = liveById.get(d.id)!;
        const prev = this.state.deptSnapshots[d.id];
        if (
          d.status === 'working' &&
          live.proofState === 'stalled_warning' &&
          prev?.proofState !== 'stalled_warning'
        ) {
          newEvents.push({
            kind: 'department_stalled',
            departmentId: d.id,
            taskId: d.activeTaskId ?? undefined,
            title: `${d.agentName} sem atividade recente`,
            detail: live.lastActionSnippet ?? 'Verificar conversa',
          });
        }
        if (
          !prev ||
          prev.status !== d.status ||
          prev.activeTaskId !== (d.activeTaskId ?? null) ||
          prev.proofState !== live.proofState
        ) {
          this.state.deptSnapshots[d.id] = {
            status: d.status,
            activeTaskId: d.activeTaskId ?? null,
            proofState: live.proofState,
          };
          stateDirty = true;
        }
      }

      if (newEvents.length > 0) {
        this.state.pendingProgressEvents.push(...newEvents);
        // Keep buffer bounded
        if (this.state.pendingProgressEvents.length > 30) {
          this.state.pendingProgressEvents = this.state.pendingProgressEvents.slice(-30);
        }
        stateDirty = true;
      }

      if (this.state.pendingProgressEvents.length > 0) {
        const minutesSinceLast = this.state.lastCtoReportAt
          ? (Date.now() - Date.parse(this.state.lastCtoReportAt)) / 60000
          : 999;
        const completedOrReview = tasks.filter(
          (t) => t.status === 'review' || t.status === 'done',
        ).length;
        const activeCount = orgChart.departments.filter((d) => d.status === 'working').length;

        const gate = await evaluateProgressWorthReporting(this.jev, {
          milestone: orgChart.currentMilestone,
          events: this.state.pendingProgressEvents,
          minutesSinceLastReport: Number.isFinite(minutesSinceLast) ? minutesSinceLast : 999,
          activeDepartmentsCount: activeCount,
          completedOrReviewTasksCount: completedOrReview,
          totalTasksCount: tasks.length,
        });

        if (gate.shouldReport) {
          const reportText = await this.buildCtoReportText(
            this.state.pendingProgressEvents,
            gate.reason,
          );
          await this.telegram.sendMessage(this.directorId, reportText, [
            [
              { text: '📊 Atualizar /cto', callback_data: 'act:cto' },
              { text: '🚀 Acionar Cronos', callback_data: 'act:go' },
            ],
          ]);
          this.state.pendingProgressEvents = [];
          this.state.lastCtoReportAt = new Date().toISOString();
          ctoReportSent = true;
          stateDirty = true;
        }
      }
    }

    if (stateDirty) {
      this.state.notifiedInboxIds = [...seenInbox].slice(-200);
      this.state.notifiedShowcaseIds = [...seenShowcases].slice(-200);
      await this.saveState();
    }

    return { inboxSent, showcasesSent, ctoReportSent };
  }

  async buildCtoReportText(
    highlights: ProgressChangeEvent[] = [],
    gateReason?: string,
  ): Promise<string> {
    const [orgChart, tasks, inbox, showcases, queue, audit, runtimeCfg] = await Promise.all([
      this.store.readOrgChart(),
      this.store.readTasks(),
      this.store.readInbox(),
      this.store.readShowcases(),
      this.store.readDispatchQueue(),
      this.store.auditBacklog(),
      readAgencyRuntimeConfig(this.store.repoRoot),
    ]);

    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const doneOrReview = tasks.filter((t) => t.status === 'review' || t.status === 'done').length;
    const bar = renderProgressBar(doneOrReview, tasks.length);
    const fallbackActive = isDeepSeekFallbackActive(runtimeCfg);
    const modeLabel =
      runtimeCfg.aiMode === 'deepseek_only'
        ? `🆓 DeepSeek 100% gratuito (${runtimeCfg.deepseekModel})`
        : fallbackActive
          ? `🔄 Auto → failover DeepSeek (${runtimeCfg.deepseekModel})`
          : `⚡ Auto (Gemini → DeepSeek ${runtimeCfg.deepseekModel})`;

    const lines: string[] = [
      `📊 RELATÓRIO DO CTO — ${orgChart.currentMilestone}`,
      `Progresso: [${bar}] ${doneOrReview}/${tasks.length} em revisão/concluídas · ${queue.paused ? '⏸️ PAUSADO' : '▶️ ATIVO'}`,
      `🤖 Motor IA: ${modeLabel}`,
    ];

    if (highlights.length > 0) {
      lines.push('', '🔥 Novidades agora:');
      for (const ev of highlights.slice(-6)) {
        const badge =
          ev.kind === 'task_done'
            ? '🏁'
            : ev.kind === 'task_review'
              ? '✅'
              : ev.kind === 'department_stalled'
                ? '⚠️'
                : '▶️';
        lines.push(
          `• ${badge} ${ev.taskId ? `[${ev.taskId}] ` : ''}${ev.title} (${ev.departmentId})${ev.detail ? ` — ${ev.detail}` : ''}`,
        );
      }
    }

    const workingDepts = orgChart.departments.filter((d) => d.status === 'working');
    lines.push('', `🛠️ Em execução agora (${workingDepts.length}):`);
    if (workingDepts.length === 0) {
      lines.push('• Nenhum departamento codando no momento.');
    } else {
      for (const d of workingDepts) {
        const live = await this.store.probeLiveActivity(d);
        const task = d.activeTaskId ? taskById.get(d.activeTaskId) : null;
        const freshFile = live.recentFiles[0]?.relativePath;
        const proofLabel =
          live.proofState === 'verified_active'
            ? 'ativo agora'
            : live.proofState === 'recent'
              ? 'recente'
              : live.proofState === 'stalled_warning'
                ? '⚠️ sem sinal'
                : 'ocioso';
        const extra = freshFile ? ` · último arquivo: ${freshFile}` : '';
        lines.push(
          `• ${d.emoji} ${d.agentName} (${d.id}): ${task ? `${task.id} — ${task.title}` : d.activeTaskId ?? d.mission.slice(0, 60)} [${proofLabel}]${extra}`,
        );
      }
    }

    const reviewTasks = tasks.filter((t) => t.status === 'review');
    if (reviewTasks.length > 0) {
      lines.push(
        '',
        `🔎 Prontas em revisão (${reviewTasks.length}): ${reviewTasks.map((t) => `${t.id} (${t.departmentId})`).join(', ')}`,
      );
    }

    const openInbox = inbox.filter((i) => i.status === 'open').length;
    const pendingShowcases = showcases.filter((s) => s.status === 'pending_review').length;
    const pendingQueue = queue.items.filter((i) => i.status === 'pending').length;
    const autonomy = await readAutonomyStatus(this.store.repoRoot).catch(() => null);
    const deliveries = tasks.flatMap((t) => t.deliveries ?? []);
    const localCount = deliveries.filter((d) => d.execution?.executor === 'ollama').length;
    const codexCount = deliveries.filter((d) => d.execution?.executor === 'codex').length;
    const localIn = deliveries.reduce((acc, d) => acc + (d.execution?.localInputTokens ?? 0), 0);
    const localOut = deliveries.reduce((acc, d) => acc + (d.execution?.localOutputTokens ?? 0), 0);
    const stepsList = deliveries.map((d) => d.execution?.stepsUsed ?? 0).filter((n) => n > 0);
    const avgSteps = stepsList.length ? (stepsList.reduce((a, b) => a + b, 0) / stepsList.length).toFixed(1) : '—';
    const reviewedTasks = tasks.filter((t) => t.deliveries?.some((d) => d.review));
    const firstTryPass = reviewedTasks.filter((t) => t.deliveries?.[0]?.review?.outcome === 'approved').length;
    const passRate = reviewedTasks.length ? `${Math.round((firstTryPass / reviewedTasks.length) * 100)}%` : '—';
    lines.push(
      '',
      `📬 Inbox: ${openInbox} | 🎬 Showcases: ${pendingShowcases} | 🚀 Fila: ${pendingQueue} | Backlog pronto: ${audit.readyToStart.length}`,
      `📈 Telemetria: local=${localCount} / codex=${codexCount} · tokens locais=${localIn}in/${localOut}out · passos médios=${avgSteps} · 1ª tentativa=${passRate}`,
    );
    if (queue.lastCycle) lines.push(`Último ciclo do Cronos: ${queue.lastCycle.ranAt} · ${queue.lastCycle.reviewedTasks.length} revisão(ões).`);
    if (autonomy) lines.push(`Autonomia: ${autonomy.result} · ${autonomy.lastAttemptAt}`);
    if (audit.blockedDependencies.length) lines.push(`Dependências bloqueadas: ${audit.blockedDependencies.map((item) => `${item.taskId}: ${item.reason}`).join('; ')}`);

    if (gateReason) {
      lines.push(`⚡ Filtro CTO: ${gateReason}`);
    }

    return lines.join('\n');
  }

  private async sendInboxCard(item: InboxItem): Promise<void> {
    const icon =
      item.type === 'self-improvement' ? '🧬' : item.type === 'approval' ? '🚦' : '❓';
    const lines = [
      `${icon} INBOX ${item.id} · ${item.departmentId} (${item.type})`,
      `📌 ${item.title}`,
      '',
      item.summary,
    ];
    if (item.proposedIdentityRule) {
      lines.push('', `📝 Regra proposta para IDENTITY.md:`, `• ${item.proposedIdentityRule}`);
    }

    const buttons: TelegramInlineButton[][] = [];
    if (item.options && item.options.length > 0) {
      item.options.slice(0, 4).forEach((opt, idx) => {
        buttons.push([
          {
            text: `${idx + 1}. ${opt.slice(0, 52)}`,
            callback_data: `inb:opt:${item.id}:${idx}`,
          },
        ]);
      });
      buttons.push([
        { text: '💬 Responder texto', callback_data: `inb:ask:${item.id}` },
        { text: '❌ Rejeitar', callback_data: `inb:no:${item.id}` },
      ]);
    } else {
      buttons.push([
        { text: '✅ Aprovar', callback_data: `inb:ok:${item.id}` },
        { text: '❌ Rejeitar', callback_data: `inb:no:${item.id}` },
      ]);
      buttons.push([{ text: '💬 Responder com nota', callback_data: `inb:ask:${item.id}` }]);
    }

    await this.telegram.sendMessage(this.directorId, lines.join('\n'), buttons);
  }

  private async sendShowcaseCard(shw: ShowcaseItem): Promise<void> {
    const filesLine =
      shw.previewFiles.length > 0
        ? `\n📂 Arquivos: ${shw.previewFiles.slice(0, 5).join(', ')}${shw.previewFiles.length > 5 ? ` (+${shw.previewFiles.length - 5})` : ''}`
        : '';
    const text = [
      `🎬 SHOWCASE ${shw.id} · ${shw.departmentId} (${shw.milestone})`,
      `📌 ${shw.title}`,
      '',
      shw.summary + filesLine,
    ].join('\n');

    const buttons: TelegramInlineButton[][] = [
      [
        { text: '✅ Aprovar entrega', callback_data: `shw:ok:${shw.id}` },
        { text: '✏️ Pedir ajustes', callback_data: `shw:chg:${shw.id}` },
      ],
    ];

    await this.telegram.sendMessage(this.directorId, text, buttons);
  }

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    await this.init();
    if (update.update_id >= this.state.lastUpdateId) {
      this.state.lastUpdateId = update.update_id + 1;
      await this.saveState();
    }

    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
      return;
    }

    if (update.message) {
      await this.handleMessage(update.message);
    }
  }

  async handleCallbackQuery(cb: TelegramCallbackQuery): Promise<void> {
    await this.init();
    if (!this.isAuthorized(cb.from.id)) {
      await this.telegram.answerCallbackQuery(cb.id, 'Acesso restrito ao Diretor.');
      return;
    }

    const data = cb.data ?? '';
    const parts = data.split(':');
    const chatId = cb.message?.chat.id ?? this.directorId;
    const messageId = cb.message?.message_id;

    try {
      if (parts[0] === 'inb' && parts[1] && parts[2]) {
        const action = parts[1];
        const id = parts[2];

        if (action === 'ask') {
          this.state.pendingReply = {
            kind: 'inbox',
            targetId: id,
            promptedAt: new Date().toISOString(),
          };
          await this.saveState();
          await this.telegram.answerCallbackQuery(cb.id, `Envie sua resposta para ${id}`);
          await this.telegram.sendMessage(
            chatId,
            `💬 Digite (ou mande áudio) com sua resposta para ${id}. Envie /cancelar para desistir.`,
          );
          return;
        }

        if (action === 'ok' || action === 'no' || action === 'opt') {
          let decision: 'approved' | 'rejected' | 'answered' =
            action === 'ok' ? 'approved' : action === 'no' ? 'rejected' : 'answered';
          let reply =
            action === 'ok'
              ? 'Aprovado pelo Diretor via celular.'
              : action === 'no'
                ? 'Rejeitado pelo Diretor via celular.'
                : '';

          if (action === 'opt') {
            const idx = Number(parts[3] ?? '0');
            const items = await this.store.readInbox();
            const found = items.find((i) => i.id === id);
            reply = found?.options?.[idx] ?? `Opção ${idx + 1} escolhida via celular.`;
            if (found?.type === 'approval') decision = 'approved';
          }

          const res = await this.store.resolveInboxItem({ id, decision, reply });
          const note = [
            `✅ ${id} → ${res.item.status.toUpperCase()}`,
            `Resposta: ${reply}`,
            res.identityUpdated ? '🧬 IDENTITY.md atualizado automaticamente!' : '',
            res.dispatchItem
              ? `🚀 Dispatch ${res.dispatchItem.id} enfileirado para ${res.dispatchItem.departmentId}.`
              : '',
          ]
            .filter(Boolean)
            .join('\n');

          await this.telegram.answerCallbackQuery(cb.id, `${id} atualizado!`);
          if (messageId) {
            await this.telegram.editMessageText(chatId, messageId, note, []);
          } else {
            await this.telegram.sendMessage(chatId, note);
          }
          return;
        }
      }

      if (parts[0] === 'shw' && parts[1] && parts[2]) {
        const action = parts[1];
        const id = parts[2];

        if (action === 'chg') {
          this.state.pendingReply = {
            kind: 'showcase_changes',
            targetId: id,
            promptedAt: new Date().toISOString(),
          };
          await this.saveState();
          await this.telegram.answerCallbackQuery(cb.id, `Informe os ajustes para ${id}`);
          await this.telegram.sendMessage(
            chatId,
            `✏️ Escreva (ou mande áudio) com os ajustes desejados para ${id}. Envie /cancelar para desistir.`,
          );
          return;
        }

        if (action === 'ok') {
          const res = await this.store.reviewShowcase({
            id,
            status: 'approved',
            feedback: 'Aprovado pelo Diretor via celular.',
          });
          const note = [
            `✅ Showcase ${id} APROVADO!`,
            res.dispatchItem
              ? `🚀 Cronos enfileirado (${res.dispatchItem.id}) para destravar próximas tarefas.`
              : '',
          ]
            .filter(Boolean)
            .join('\n');
          await this.telegram.answerCallbackQuery(cb.id, `Showcase ${id} aprovado!`);
          if (messageId) {
            await this.telegram.editMessageText(chatId, messageId, note, []);
          } else {
            await this.telegram.sendMessage(chatId, note);
          }
          return;
        }
      }

      if (parts[0] === 'pin' && parts[1] && parts[2]) {
        const pin = parts[2];
        if (parts[1] === 'no') {
          this.guard.cancel(pin);
          await this.telegram.answerCallbackQuery(cb.id, 'Ação 🔴 cancelada.');
          if (messageId) {
            await this.telegram.editMessageText(chatId, messageId, `🛑 Ação 🔴 (${pin}) cancelada.`, []);
          }
          return;
        }
        if (parts[1] === 'ok') {
          const res = await this.guard.confirm(pin);
          await this.telegram.answerCallbackQuery(cb.id, res.ok ? 'Confirmado!' : 'PIN inválido');
          if (messageId) {
            await this.telegram.editMessageText(chatId, messageId, res.message, []);
          } else {
            await this.telegram.sendMessage(chatId, res.message);
          }
          return;
        }
      }

      if (data === 'act:menu') {
        await this.telegram.answerCallbackQuery(cb.id, 'Abrindo painel de controle...');
        await this.sendMenu(chatId);
        return;
      }

      if (data === 'act:board') {
        await this.telegram.answerCallbackQuery(cb.id, 'Carregando tarefas...');
        await this.sendBoard(chatId);
        return;
      }

      if (data === 'act:inbox') {
        await this.telegram.answerCallbackQuery(cb.id, 'Verificando Inbox...');
        await this.handleSlashCommand(chatId, '/inbox');
        return;
      }

      if (data === 'act:showcases') {
        await this.telegram.answerCallbackQuery(cb.id, 'Verificando Showcases...');
        await this.handleSlashCommand(chatId, '/showcases');
        return;
      }

      if (data === 'act:pause') {
        await this.store.setStudioPaused(true);
        await this.telegram.answerCallbackQuery(cb.id, 'Agência pausada.');
        await this.telegram.sendMessage(chatId, '⏸️ Agência PAUSADA. Cronos não abrirá novas execuções até /resume.');
        return;
      }

      if (data === 'act:resume') {
        await this.store.setStudioPaused(false);
        await this.telegram.answerCallbackQuery(cb.id, 'Agência retomada!');
        await this.telegram.sendMessage(chatId, '▶️ Agência RETOMADA. Cronos volta a despachar.');
        return;
      }

      if (data === 'act:jogo') {
        await this.telegram.answerCallbackQuery(cb.id, 'Verificando jogo...');
        await this.handleSlashCommand(chatId, '/jogo');
        return;
      }

      if (data === 'act:run') {
        await this.telegram.answerCallbackQuery(cb.id, 'Executando ciclo do Cronos...');
        await this.triggerCronosRun(chatId);
        return;
      }

      if (data === 'act:plan') {
        await this.telegram.answerCallbackQuery(cb.id, 'Planejando sprint com Orion...');
        await this.triggerSprintPlan(chatId);
        return;
      }

      if (data === 'mode:deepseek_only' || data === 'mode:auto') {
        const mode: AgencyAiMode = data === 'mode:deepseek_only' ? 'deepseek_only' : 'auto';
        await this.telegram.answerCallbackQuery(cb.id, `Modo alterado para ${mode}`);
        await this.applyAiMode(chatId, mode);
        return;
      }

      if (parts[0] === 'tsk' && parts[1] === 'ok' && parts[2]) {
        const taskId = parts.slice(2).join(':');
        const approved = await this.store.approveTaskByDirector(taskId);
        await this.telegram.answerCallbackQuery(cb.id, `Tarefa ${taskId} aprovada!`);
        const note = `✅ Tarefa ${approved.id} (${approved.departmentId}) APROVADA pelo Diretor → done.`;
        if (messageId) {
          await this.telegram.sendMessage(chatId, note);
        } else {
          await this.telegram.sendMessage(chatId, note);
        }
        return;
      }

      if (data === 'act:go') {
        const dsp = await this.store.enqueueDispatch({
          kind: 'task_ready',
          departmentId: 'ops-watcher',
          summary: 'Diretor solicitou varredura e despacho imediato de tarefas prontas no backlog.',
          preferredModel: 'flash_lite',
        });
        await this.telegram.answerCallbackQuery(cb.id, `Cronos acionado (${dsp.id})!`);
        await this.telegram.sendMessage(
          chatId,
          `🚀 Dispatch ${dsp.id} enfileirado para Cronos destravar o backlog no próximo ciclo.`,
        );
        return;
      }

      if (data === 'act:cto') {
        await this.telegram.answerCallbackQuery(cb.id, 'Gerando relatório do CTO...');
        const report = await this.buildCtoReportText();
        await this.telegram.sendMessage(chatId, report, [
          [
            { text: '📊 Atualizar /cto', callback_data: 'act:cto' },
            { text: '🚀 Rodar /run', callback_data: 'act:run' },
          ],
          [
            { text: '🎛️ Painel /menu', callback_data: 'act:menu' },
            { text: '🆓 DeepSeek', callback_data: 'mode:deepseek_only' },
          ],
        ]);
        return;
      }

      await this.telegram.answerCallbackQuery(cb.id, 'Ação desconhecida.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.telegram.answerCallbackQuery(cb.id, 'Erro ao processar');
      await this.telegram.sendMessage(chatId, `⚠️ Erro: ${msg}`);
    }
  }

  async handleMessage(msg: TelegramMessage): Promise<void> {
    await this.init();
    if (!this.isAuthorized(msg.from?.id)) {
      return; // Whitelist estrita: ignora silenciosamente terceiros
    }

    const chatId = msg.chat.id;
    let text = msg.text?.trim() ?? '';

    if (!text && msg.voice && this.telegram.downloadFile) {
      if (!this.voiceKeys.geminiApiKey && !this.voiceKeys.openaiApiKey) {
        await this.telegram.sendMessage(
          chatId,
          '🎙️ Recebi seu áudio, mas configure GEMINI_API_KEY ou OPENAI_API_KEY no .env para transcrição automática.',
        );
        return;
      }
      try {
        const audio = await this.telegram.downloadFile(msg.voice.file_id);
        const transcript = await transcribeVoiceAudio(audio, this.voiceKeys);
        if (!transcript) {
          await this.telegram.sendMessage(chatId, '⚠️ Não consegui transcrever o áudio. Tente novamente ou envie texto.');
          return;
        }
        text = transcript;
        await this.telegram.sendMessage(chatId, `🎙️ Transcrição: "${text}"`);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await this.telegram.sendMessage(chatId, `⚠️ Erro ao transcrever áudio: ${errMsg}`);
        return;
      }
    }

    if (!text) return;

    // 1. Handle /cancelar or pending text reply for a previously tapped button
    if (text === '/cancelar') {
      this.state.pendingReply = null;
      await this.saveState();
      await this.telegram.sendMessage(chatId, 'Operação pendente cancelada.');
      return;
    }

    if (this.state.pendingReply && !text.startsWith('/')) {
      const pending = this.state.pendingReply;
      this.state.pendingReply = null;
      await this.saveState();

      if (pending.kind === 'inbox') {
        const res = await this.store.resolveInboxItem({
          id: pending.targetId,
          decision: 'answered',
          reply: text,
        });
        await this.telegram.sendMessage(
          chatId,
          `✅ ${pending.targetId} respondido!\n${res.dispatchItem ? `🚀 Dispatch ${res.dispatchItem.id} enfileirado para ${res.dispatchItem.departmentId}.` : ''}`,
        );
        return;
      }

      if (pending.kind === 'showcase_changes') {
        const res = await this.store.reviewShowcase({
          id: pending.targetId,
          status: 'changes_requested',
          feedback: text,
        });
        await this.telegram.sendMessage(
          chatId,
          `✏️ Ajustes enviados para ${pending.targetId} (${res.item.departmentId}).\n${res.dispatchItem ? `🚀 Dispatch ${res.dispatchItem.id} enfileirado.` : ''}`,
        );
        return;
      }
    }

    // 2. Explicit Red-Light PIN confirmation via text ("CONFIRMAR 1234")
    const pinMatch = text.match(/^CONFIRMAR\s+(\d{4})$/i);
    if (pinMatch) {
      const res = await this.guard.confirm(pinMatch[1]!);
      await this.telegram.sendMessage(chatId, res.message);
      return;
    }

    // 3. Deterministic slash commands (0 LLM tokens!)
    if (text.startsWith('/')) {
      await this.handleSlashCommand(chatId, text);
      return;
    }

    // 4. Natural language routing via Jev System One
    await this.handleNaturalLanguage(chatId, text);
  }

  private async handleSlashCommand(chatId: string | number, text: string): Promise<void> {
    const [cmd] = text.split(/\s+/, 1);
    const command = (cmd ?? '').toLowerCase();

    if (command === '/start' || command === '/help') {
      await this.telegram.sendMessage(
        chatId,
        [
          '🏛️ FepoRag CTO Bot (Autonomia Total + Failover DeepSeek Gratuito)',
          '',
          'Controle da agência (0 tokens):',
          '• /menu — painel interativo com botões rápidos',
          '• /cto (ou /relatorio) — briefing executivo com motor de IA ativo',
          '• /status — status dos departamentos e fila',
          '• /modo [auto|deepseek] (ou /deepseek /engine) — ver/alternar Gemini→DeepSeek ou 100% DeepSeek gratuito',
          '• /run — executar um ciclo do Cronos agora (revisão + despacho)',
          '• /planejar — Orion planeja próximas tarefas (DeepSeek local)',
          '• /tasks (ou /board) — ver tarefas e aprovar entregas em revisão',
          '• /tarefa <dept|agente> <título> — criar tarefa e enfileirar despacho',
          '• /aprovar <ID> — aprovar tarefa, INB-* ou SHW-*',
          '• /rejeitar <ID> [motivo] — rejeitar INB-* ou pedir ajustes em SHW-*',
          '• /destravar <dept|all> — liberar departamento(s) preso(s) → idle',
          '• /pipeline <template> <slug> <resumo> — abrir pipeline multi-etapas',
          '• /mensagens — listar mensagens abertas entre departamentos',
          '• /deletar <TASK_ID> — remover tarefa (exige PIN 🔴)',
          '• /inbox | /showcases | /queue | /go | /pause | /resume | /jev',
          '• /pergunta <texto> | /jogo | /jogar',
          '',
          'Quando o Gemini atingir limite, tudo alterna automaticamente para o DeepSeek local gratuito.',
        ].join('\n'),
        buildMenuKeyboard(),
      );
      return;
    }

    if (command === '/menu') {
      await this.sendMenu(chatId);
      return;
    }

    if (command === '/modo' || command === '/deepseek' || command === '/engine') {
      const arg = text.slice(cmd!.length).trim().toLowerCase();
      if (command === '/deepseek' || arg === 'deepseek' || arg === 'deepseek_only' || arg === 'local' || arg === 'gratis') {
        await this.applyAiMode(chatId, 'deepseek_only');
        return;
      }
      if (arg === 'auto' || arg === 'gemini') {
        await this.applyAiMode(chatId, 'auto');
        return;
      }
      await this.sendAiModeStatus(chatId);
      return;
    }

    if (command === '/run') {
      await this.triggerCronosRun(chatId);
      return;
    }

    if (command === '/planejar') {
      await this.triggerSprintPlan(chatId);
      return;
    }

    if (command === '/tarefa') {
      const rest = text.slice(cmd!.length).trim();
      const firstSpace = rest.indexOf(' ');
      if (firstSpace <= 0) {
        await this.telegram.sendMessage(chatId, 'Uso: /tarefa <departamento|agente> <título da tarefa>');
        return;
      }
      const rawDept = rest.slice(0, firstSpace);
      const title = rest.slice(firstSpace + 1).trim();
      const dept = resolveDepartmentInput(rawDept);
      if (!dept) {
        await this.telegram.sendMessage(chatId, `Departamento desconhecido: "${rawDept}". Exemplos: tech-lead, kael, lyra, soren, nora, ui-designer.`);
        return;
      }
      await this.telegram.sendMessage(chatId, await this.createDirectorTask(dept, title));
      return;
    }

    if (command === '/aprovar') {
      const targetId = text.slice(cmd!.length).trim().toUpperCase();
      if (!targetId) {
        await this.telegram.sendMessage(chatId, 'Uso: /aprovar <ID> (ex.: TSK-017, INB-029, SHW-025)');
        return;
      }
      await this.telegram.sendMessage(chatId, await this.approveById(targetId, 'Aprovado pelo Diretor via Telegram.'));
      return;
    }

    if (command === '/rejeitar') {
      const rest = text.slice(cmd!.length).trim();
      const parts = rest.split(/\s+/);
      const targetId = parts[0]?.toUpperCase() ?? '';
      const reason = parts.slice(1).join(' ').trim() || 'Rejeitado / ajustes solicitados pelo Diretor via Telegram.';
      if (!targetId) {
        await this.telegram.sendMessage(chatId, 'Uso: /rejeitar <INB-xxx|SHW-xxx> [motivo]');
        return;
      }
      await this.telegram.sendMessage(chatId, await this.rejectById(targetId, reason));
      return;
    }

    if (command === '/destravar') {
      const raw = text.slice(cmd!.length).trim();
      if (!raw) {
        await this.telegram.sendMessage(chatId, 'Uso: /destravar <departamento|agente|all>');
        return;
      }
      await this.telegram.sendMessage(chatId, await this.unblockDepartment(raw));
      return;
    }

    if (command === '/pipeline') {
      const rest = text.slice(cmd!.length).trim();
      const parts = rest.split(/\s+/);
      const templateId = parts[0] as PipelineTemplateId | undefined;
      const slug = parts[1];
      const summary = parts.slice(2).join(' ').trim();
      if (!templateId || !VALID_PIPELINE_TEMPLATES.includes(templateId) || !slug || !summary) {
        await this.telegram.sendMessage(
          chatId,
          `Uso: /pipeline <${VALID_PIPELINE_TEMPLATES.join('|')}> <slug> <resumo>`,
        );
        return;
      }
      const milestone = (await this.store.readOrgChart()).currentMilestone.split('—')[0]?.trim() || 'Milestone 2';
      const createdTasks = await this.store.createFeaturePipeline({
        templateId,
        slug,
        titlePrefix: slug.replace(/[-_]+/g, ' '),
        milestone,
        summary,
      });
      await this.telegram.sendMessage(
        chatId,
        `🧩 Pipeline ${templateId} criado (${createdTasks.length} tarefas): ${createdTasks.map((t) => `${t.id} (${t.departmentId})`).join(', ')}`,
      );
      return;
    }

    if (command === '/mensagens') {
      const openMsgs = (await this.store.readAgentMessages()).filter((m) => m.status === 'open');
      if (openMsgs.length === 0) {
        await this.telegram.sendMessage(chatId, '💬 Nenhuma mensagem interna aberta entre departamentos.');
        return;
      }
      const lines = openMsgs.slice(0, 12).map(
        (m) => `• [${m.id}] ${m.from} → ${m.to} (${m.kind}): ${m.title}`,
      );
      await this.telegram.sendMessage(chatId, [`💬 Mensagens abertas (${openMsgs.length}):`, '', ...lines].join('\n'));
      return;
    }

    if (command === '/deletar') {
      const taskId = text.slice(cmd!.length).trim().toUpperCase();
      if (!taskId) {
        await this.telegram.sendMessage(chatId, 'Uso: /deletar <TASK_ID>');
        return;
      }
      const challenge = this.guard.createChallenge(`Deletar tarefa ${taskId}`, async () => {
        await this.store.deleteTask(taskId);
        return `🗑️ Tarefa ${taskId} removida do quadro.`;
      });
      await this.telegram.sendMessage(
        chatId,
        [
          `🔴 CONFIRMAÇÃO DE EXCLUSÃO`,
          `Deseja realmente remover a tarefa ${taskId}?`,
          `Clique abaixo ou responda: CONFIRMAR ${challenge.pin}`,
        ].join('\n'),
        [
          [
            { text: `✅ Confirmar (${challenge.pin})`, callback_data: `pin:ok:${challenge.pin}` },
            { text: '❌ Cancelar', callback_data: `pin:no:${challenge.pin}` },
          ],
        ],
      );
      return;
    }

    if (command === '/pergunta') {
      const question = text.slice(cmd!.length).trim();
      await this.telegram.sendMessage(chatId, question ? await this.answerLocalQuestion(question) : 'Use /pergunta seguido da sua pergunta.');
      return;
    }

    if (command === '/jogo') {
      try {
        const status = await this.gameLink.status();
        await this.telegram.sendMessage(chatId, formatGameLinkSummary(status));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await this.telegram.sendMessage(chatId, `⚠️ Não consegui verificar o jogo local: ${msg}`);
      }
      return;
    }

    if (command === '/jogar') {
      try {
        const before = await this.gameLink.status();
        if (before.running) {
          await this.telegram.sendMessage(
            chatId,
            `🎮 O jogo já está no ar: ${before.url}\nAbra esse link no navegador deste PC.`,
          );
          return;
        }
        await this.telegram.sendMessage(chatId, '⏳ Subindo o jogo local (npm run dev)...');
        const after = await this.gameLink.start();
        await this.telegram.sendMessage(
          chatId,
          `🎮 Jogo no ar: ${after.url}\nAbra esse link no navegador do PC onde o jogo está rodando.`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await this.telegram.sendMessage(
          chatId,
          `⚠️ Não consegui subir o jogo local: ${msg.slice(0, 500)}\nTente manualmente na raiz: npm run dev`,
        );
      }
      return;
    }

    if (command === '/cto' || command === '/relatorio') {
      const report = await this.buildCtoReportText();
      await this.telegram.sendMessage(chatId, report, [
        [
          { text: '📊 Atualizar /cto', callback_data: 'act:cto' },
          { text: '🚀 Rodar /run', callback_data: 'act:run' },
        ],
        [
          { text: '🎛️ Painel /menu', callback_data: 'act:menu' },
          { text: '🆓 DeepSeek', callback_data: 'mode:deepseek_only' },
        ],
      ]);
      return;
    }

    if (command === '/status') {
      const summary = await this.store.getSummaryState();
      const audit = await this.store.auditBacklog();
      const deptLines = summary.departments.map(
        (d) => `${statusEmoji(d.status)} ${d.agentName} (${d.id}): ${d.status}${d.activeTaskId ? ` [${d.activeTaskId}]` : ''}`,
      );
      await this.telegram.sendMessage(
        chatId,
        [
          `🏛️ ${summary.currentMilestone}${summary.paused ? ' · ⏸️ PAUSADO' : ' · ▶️ ATIVO'}`,
          '',
          ...deptLines,
          '',
          `📬 Inbox aberta: ${summary.openInbox.length} | 🎬 Showcases pendentes: ${summary.pendingShowcases.length} | 🚀 Fila Cronos: ${summary.pendingDispatches.length}`,
          `⏱️ ${audit.summary}`,
        ].join('\n'),
        summary.pendingDispatches.length > 0 || audit.readyToStart.length > 0
          ? [[{ text: '🚀 Acionar Cronos (/go)', callback_data: 'act:go' }]]
          : undefined,
      );
      return;
    }

    if (command === '/inbox') {
      const open = (await this.store.readInbox()).filter((i) => i.status === 'open');
      if (open.length === 0) {
        await this.telegram.sendMessage(chatId, '📬 Inbox zerada! Nenhuma pendência.');
        return;
      }
      let routedCount = 0;
      const directorItems: InboxItem[] = [];
      for (const item of open) {
        const triage = await triageDirectorInboxItem(this.jev, item);
        if (triage.route === 'agent_remediation') {
          await routeInboxItemToAgent(this.store, item, triage);
          routedCount += 1;
          continue;
        }
        directorItems.push(item);
      }
      if (directorItems.length === 0) {
        await this.telegram.sendMessage(
          chatId,
          `📬 Inbox zerada para a Diretoria! (${routedCount} pendência(s) técnica(s) foram encaminhadas proativamente para a equipe.)`,
        );
        return;
      }
      for (const item of directorItems) {
        await this.sendInboxCard(item);
      }
      return;
    }

    if (command === '/showcases') {
      const pending = (await this.store.readShowcases()).filter((s) => s.status === 'pending_review');
      if (pending.length === 0) {
        await this.telegram.sendMessage(chatId, '🎬 Nenhum Showcase aguardando revisão.');
        return;
      }
      for (const shw of pending) {
        await this.sendShowcaseCard(shw);
      }
      return;
    }

    if (command === '/board' || command === '/tasks') {
      await this.sendBoard(chatId);
      return;
    }

    if (command === '/queue') {
      const q = await this.store.readDispatchQueue();
      const pending = q.items.filter((i) => i.status === 'pending');
      const lines =
        pending.length > 0
          ? pending.map((i) => `• ${i.id} [${i.kind}] → ${i.departmentId}: ${i.summary}`)
          : ['(fila vazia)'];
      await this.telegram.sendMessage(
        chatId,
        [`🚀 Fila de Dispatch (${q.paused ? 'PAUSADA' : 'ATIVA'}):`, '', ...lines].join('\n'),
      );
      return;
    }

    if (command === '/pause') {
      await this.store.setStudioPaused(true);
      await this.telegram.sendMessage(chatId, '⏸️ Agência PAUSADA. Cronos não abrirá novas conversas até /resume.');
      return;
    }

    if (command === '/resume') {
      await this.store.setStudioPaused(false);
      await this.telegram.sendMessage(chatId, '▶️ Agência RETOMADA. Cronos volta a despachar no próximo ciclo.');
      return;
    }

    if (command === '/go') {
      const dsp = await this.store.enqueueDispatch({
        kind: 'task_ready',
        departmentId: 'ops-watcher',
        summary: 'Diretor acionou /go pelo celular: auditar backlog e iniciar tarefas prontas.',
        preferredModel: 'flash_lite',
      });
      await this.telegram.sendMessage(
        chatId,
        `🚀 Gatilho ${dsp.id} enfileirado! O Cronos vai destravar tarefas prontas automaticamente.`,
      );
      return;
    }

    if (command === '/jev') {
      const t = this.jev.getTelemetry();
      await this.telegram.sendMessage(
        chatId,
        [
          `⚡ Telemetria Jev (${this.jev.isConfigured() ? 'API ativa' : 'Fallback local offline'})`,
          `• Chamadas Jev: ${t.calls} (fallbacks: ${t.fallbackCalls})`,
          `• Input tokens: ${t.inputTokens} | Output tokens: ${t.outputTokens}`,
          `• Custo estimado: $${t.estimatedUsd.toFixed(6)}`,
          t.lastError ? `• Último aviso: ${t.lastError}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      return;
    }

    await this.telegram.sendMessage(chatId, `Comando desconhecido: ${command}. Use /help.`);
  }

  private async answerLocalQuestion(question: string): Promise<string> {
    try {
      const context = await buildChatContext(this.store, question);
      return await this.localChat(question, context);
    } catch (err) {
      console.error('[director-bot] Assistente local falhou:', err);
      const model =
        process.env.OLLAMA_CHAT_MODEL?.trim() ||
        process.env.DEEPSEEK_MODEL?.trim() ||
        process.env.OLLAMA_MODEL?.trim() ||
        'deepseek-r1:8b';
      const detail = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
      return [
        `O assistente local (${model}) está indisponível agora${detail ? ` (${detail})` : ''}.`,
        `Confira se o Ollama está ativo e se o modelo ${model} está instalado.`,
        'Para o link e o status do jogo sem IA, use /jogo.',
      ].join(' ');
    }
  }

  private async sendMenu(chatId: string | number): Promise<void> {
    const [summary, cfg] = await Promise.all([
      this.store.getSummaryState(),
      readAgencyRuntimeConfig(this.store.repoRoot),
    ]);
    const fallbackActive = isDeepSeekFallbackActive(cfg);
    await this.telegram.sendMessage(
      chatId,
      [
        `🎛️ PAINEL DO DIRETOR — ${summary.currentMilestone}`,
        `Status: ${summary.paused ? '⏸️ PAUSADA' : '▶️ ATIVA'} | Motor: ${cfg.aiMode === 'deepseek_only' ? `🆓 DeepSeek (${cfg.deepseekModel})` : fallbackActive ? `🔄 Failover DeepSeek (${cfg.deepseekModel})` : `⚡ Auto (Gemini → ${cfg.deepseekModel})`}`,
        `Inbox: ${summary.openInbox.length} | Showcases: ${summary.pendingShowcases.length} | Fila: ${summary.pendingDispatches.length}`,
      ].join('\n'),
      buildMenuKeyboard(),
    );
  }

  private async sendBoard(chatId: string | number): Promise<void> {
    const tasks = await this.store.readTasks();
    const order: TaskStatus[] = ['in_progress', 'review', 'backlog', 'done'];
    const lines: string[] = ['📋 Kanban FepoRag:'];
    for (const st of order) {
      const group = tasks.filter((t) => t.status === st);
      if (group.length === 0) continue;
      lines.push('', `${st.toUpperCase()} (${group.length}):`);
      for (const t of group.slice(0, st === 'done' ? 8 : 20)) {
        lines.push(`• ${t.id} (${t.departmentId}): ${t.title}`);
      }
      if (st === 'done' && group.length > 8) lines.push(`• ... (+${group.length - 8} concluídas)`);
    }
    const reviewTasks = tasks.filter((t) => t.status === 'review').slice(0, 5);
    const buttons: TelegramInlineButton[][] = reviewTasks.map((t) => [
      { text: `✅ Aprovar ${t.id}`, callback_data: `tsk:ok:${t.id}` },
    ]);
    await this.telegram.sendMessage(
      chatId,
      lines.join('\n').slice(0, 3900),
      buttons.length > 0 ? buttons : undefined,
    );
  }

  private async sendAiModeStatus(chatId: string | number): Promise<void> {
    const cfg = await readAgencyRuntimeConfig(this.store.repoRoot);
    const fallbackActive = isDeepSeekFallbackActive(cfg);
    const health = this.checkOllamaStatus
      ? await this.checkOllamaStatus(cfg.deepseekModel).catch((err) => ({
          ok: false,
          detail: err instanceof Error ? err.message : String(err),
        }))
      : null;
    const lines = [
      '🤖 MOTOR DE IA DA AGÊNCIA',
      `• Modo: ${cfg.aiMode === 'deepseek_only' ? '🆓 deepseek_only (100% gratuito local)' : '⚡ auto (Gemini primeiro → failover DeepSeek)'}`,
      `• Modelo DeepSeek local: ${cfg.deepseekModel}`,
      `• Failover ativo agora: ${fallbackActive ? 'SIM' : 'NÃO'}`,
      cfg.fallbackReason ? `• Último failover: ${cfg.fallbackReason}` : '',
      health ? `• Ollama local: ${health.ok ? '🟢 OK' : `🔴 ${health.detail}`}` : '',
    ].filter(Boolean);
    await this.telegram.sendMessage(chatId, lines.join('\n'), [
      [
        { text: '🆓 DeepSeek 100%', callback_data: 'mode:deepseek_only' },
        { text: '⚡ Auto (Gemini→DS)', callback_data: 'mode:auto' },
      ],
    ]);
  }

  private async applyAiMode(chatId: string | number, mode: AgencyAiMode): Promise<void> {
    if (mode === 'deepseek_only') {
      const cfg = await writeAgencyRuntimeConfig(this.store.repoRoot, {
        aiMode: 'deepseek_only',
        updatedBy: 'director_telegram',
      });
      await this.telegram.sendMessage(
        chatId,
        `🆓 Modo DeepSeek 100% gratuito ATIVADO.\nToda a agência (agentes, Orion, Cronos e chat) usará ${cfg.deepseekModel} localmente via Ollama.`,
        [[{ text: '🚀 Rodar /run agora', callback_data: 'act:run' }, { text: '⚡ Voltar p/ Auto', callback_data: 'mode:auto' }]],
      );
      return;
    }
    const cfg = await clearGeminiFallback(this.store.repoRoot, 'director_telegram');
    await writeAgencyRuntimeConfig(this.store.repoRoot, {
      aiMode: 'auto',
      updatedBy: 'director_telegram',
    });
    await this.telegram.sendMessage(
      chatId,
      `⚡ Modo AUTO ativado.\nA agência prioriza Gemini/Antigravity e alterna automaticamente para DeepSeek gratuito (${cfg.deepseekModel}) se a cota esgotar.`,
      [[{ text: '🆓 DeepSeek 100%', callback_data: 'mode:deepseek_only' }, { text: '📊 /cto', callback_data: 'act:cto' }]],
    );
  }

  private async triggerCronosRun(chatId: string | number): Promise<void> {
    if (!this.runCronosNow) {
      const dsp = await this.store.enqueueDispatch({
        kind: 'task_ready',
        departmentId: 'ops-watcher',
        summary: 'Diretor solicitou ciclo imediato do Cronos via Telegram (/run).',
        preferredModel: 'flash_lite',
      });
      await this.telegram.sendMessage(chatId, `🚀 Ciclo enfileirado (${dsp.id}) — runner direto não acoplado.`);
      return;
    }
    if (this.cronosRunning) {
      await this.telegram.sendMessage(chatId, '⏳ Já existe um ciclo do Cronos rodando agora. Aguarde concluir.');
      return;
    }
    this.cronosRunning = true;
    await this.telegram.sendMessage(chatId, '🚀 Rodando ciclo do Cronos agora (revisão + despacho)...');
    try {
      const report = await this.runCronosNow();
      const lines = [
        `✅ Ciclo do Cronos concluído`,
        `• Ativos: ${report.activeCount} | Revisões: ${report.reviewedTasks.length} | Ações: ${report.actions.length}`,
        ...report.actions.slice(0, 8).map(
          (a) => `• ${a.departmentId} (${a.taskId ?? a.queueItemId ?? '-'}) → ${a.outcome} [${a.model}/${a.routingSource}]`,
        ),
      ];
      if (report.stalledEscalations.length > 0) {
        lines.push(`⚠️ Escaladas de travamento: ${report.stalledEscalations.join(', ')}`);
      }
      await this.telegram.sendMessage(chatId, lines.join('\n').slice(0, 3900));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.telegram.sendMessage(chatId, `⚠️ Erro ao rodar ciclo do Cronos: ${msg.slice(0, 400)}`);
    } finally {
      this.cronosRunning = false;
    }
  }

  private async triggerSprintPlan(chatId: string | number): Promise<void> {
    if (!this.planSprintNow) {
      await this.telegram.sendMessage(chatId, '⚠️ Planejamento direto indisponível neste modo.');
      return;
    }
    if (this.planningRunning) {
      await this.telegram.sendMessage(chatId, '⏳ Orion já está planejando a sprint agora.');
      return;
    }
    this.planningRunning = true;
    await this.telegram.sendMessage(chatId, '🧠 Orion está analisando o projeto para planejar novas tarefas...');
    try {
      const createdIds = await this.planSprintNow();
      if (createdIds.length === 0) {
        await this.telegram.sendMessage(chatId, 'ℹ️ Nenhuma nova tarefa criada (backlog já cheio, cooldown ativo ou nenhuma melhoria segura identificada).');
      } else {
        await this.telegram.sendMessage(chatId, `🧠 Plano criado com ${createdIds.length} tarefa(s): ${createdIds.join(', ')}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.telegram.sendMessage(chatId, `⚠️ Planejamento falhou: ${msg.slice(0, 400)}`);
    } finally {
      this.planningRunning = false;
    }
  }

  private async createDirectorTask(dept: DepartmentId, text: string): Promise<string> {
    const summary = await this.store.getSummaryState();
    const isCreative =
      dept === 'art-tech' ||
      dept === 'pixel-artist' ||
      dept === 'ux-reviewer' ||
      dept === 'ui-designer' ||
      dept === 'audio-designer';
    const isQuestionOrStatus = /\?/.test(text) && !/\b(?:apps|packages|tools)\//i.test(text);
    const requiresDirectorReview = isCreative || isQuestionOrStatus;
    const created = await this.store.upsertTask({
      title: text.slice(0, 90),
      departmentId: dept,
      parentAgentId: dept === 'tech-lead' ? 'ops-watcher' : 'tech-lead',
      milestone: summary.currentMilestone.split('—')[0]?.trim() || 'Milestone 2',
      status: 'backlog',
      priority: 'medium',
      acceptedByDirector: true,
      description: `Criada pelo Diretor via Telegram: ${text}`,
      acceptanceCriteria: [`Entrega aderente ao pedido do Diretor: ${text.slice(0, 180)}`],
      reviewPolicy: requiresDirectorReview ? 'director' : 'technical',
      verificationChecks: requiresDirectorReview ? [] : checksForDepartment(dept),
    });
    const dsp = await this.store.enqueueDispatch({
      kind: 'task_created',
      departmentId: dept,
      taskId: created.id,
      summary: `Nova tarefa criada pelo Diretor (${created.id}): ${text}`,
    });
    return `📌 Tarefa ${created.id} criada para ${dept} + dispatch ${dsp.id} enfileirado.`;
  }

  private async approveById(targetId: string, reply: string): Promise<string> {
    if (targetId.startsWith('INB-')) {
      const res = await this.store.resolveInboxItem({ id: targetId, decision: 'approved', reply });
      return `✅ Inbox ${targetId} → ${res.item.status}${res.dispatchItem ? ` · dispatch ${res.dispatchItem.id}` : ''}`;
    }
    if (targetId.startsWith('SHW-')) {
      const res = await this.store.reviewShowcase({ id: targetId, status: 'approved', feedback: reply });
      return `✅ Showcase ${targetId} aprovado${res.dispatchItem ? ` · dispatch ${res.dispatchItem.id}` : ''}`;
    }
    const task = await this.store.approveTaskByDirector(targetId);
    return `✅ Tarefa ${task.id} (${task.departmentId}) aprovada pelo Diretor → done.`;
  }

  private async rejectById(targetId: string, reason: string): Promise<string> {
    if (targetId.startsWith('INB-')) {
      const res = await this.store.resolveInboxItem({ id: targetId, decision: 'rejected', reply: reason });
      return `❌ Inbox ${targetId} → ${res.item.status}.`;
    }
    if (targetId.startsWith('SHW-')) {
      const res = await this.store.reviewShowcase({ id: targetId, status: 'changes_requested', feedback: reason });
      return `✏️ Ajustes pedidos em ${targetId} (${res.item.departmentId}).`;
    }
    throw new Error(`Use /rejeitar com INB-* ou SHW-* (recebido: ${targetId}).`);
  }

  private async unblockDepartment(target: string): Promise<string> {
    const key = target.trim().toLowerCase();
    const isAll = key === 'all' || key === 'todos' || key === 'tudo' || key === 'geral';
    const [org, tasks] = await Promise.all([this.store.readOrgChart(), this.store.readTasks()]);
    const targets = isAll
      ? org.departments.filter((d) => d.status !== 'idle')
      : (() => {
          const deptId = resolveDepartmentInput(key);
          if (!deptId) throw new Error(`Departamento desconhecido: "${target}".`);
          return org.departments.filter((d) => d.id === deptId);
        })();
    if (targets.length === 0) return '✅ Nenhum departamento travado ou ativo para liberar.';
    const returnedTasks: string[] = [];
    for (const dept of targets) {
      await this.store.updateDepartmentStatus(dept.id, 'idle', {
        activeTaskId: null,
        activeConversationId: null,
      });
      if (dept.activeTaskId) {
        const task = tasks.find((t) => t.id === dept.activeTaskId);
        if (task && task.status === 'in_progress') {
          await this.store.upsertTask({
            id: task.id,
            title: task.title,
            departmentId: task.departmentId,
            status: 'backlog',
          });
          returnedTasks.push(task.id);
        }
      }
    }
    return `🔓 Destravado(s): ${targets.map((d) => d.id).join(', ')}${returnedTasks.length ? ` | Tarefa(s) devolvida(s) ao backlog: ${returnedTasks.join(', ')}` : ''}.`;
  }

  private buildAssistantTools(): ProjectHarnessExtraTool[] {
    const isPureQuestion = (q: string) =>
      /\?\s*$/.test(q.trim()) &&
      !/\b(pode|consegue|sobe|ativa|muda|troca|cria|pausa|retoma|destrava|roda|planeja)\b/i.test(q);

    return [
      {
        schema: {
          type: 'function',
          function: {
            name: 'studio_overview',
            description: 'Retorna resumo ao vivo dos departamentos, tarefas, inbox, showcases, fila e motor de IA.',
            parameters: { type: 'object', properties: {}, required: [] },
          },
        },
        run: async () => this.buildCtoReportText(),
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'ai_mode_status',
            description: 'Mostra se a agência está em modo auto (Gemini→DeepSeek) ou deepseek_only (100% gratuito local).',
            parameters: { type: 'object', properties: {}, required: [] },
          },
        },
        run: async () => {
          const cfg = await readAgencyRuntimeConfig(this.store.repoRoot);
          return JSON.stringify({ ...cfg, fallbackActiveNow: isDeepSeekFallbackActive(cfg) });
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'list_tasks',
            description: 'Lista tarefas do Kanban (opcional: filtrar por status).',
            parameters: {
              type: 'object',
              properties: { status: { type: 'string', description: 'backlog, in_progress, review ou done' } },
              required: [],
            },
          },
        },
        run: async (args) => {
          const filter = typeof args.status === 'string' ? args.status.trim() : '';
          const tasks = await this.store.readTasks();
          const list = filter ? tasks.filter((t) => t.status === filter) : tasks;
          return list.slice(0, 25).map((t) => `${t.id} [${t.status}] (${t.departmentId}) ${t.title}`).join('\n') || '(nenhuma)';
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'list_inbox',
            description: 'Lista itens abertos na Inbox do Diretor.',
            parameters: { type: 'object', properties: {}, required: [] },
          },
        },
        run: async () => {
          const open = (await this.store.readInbox()).filter((i) => i.status === 'open');
          return open.map((i) => `${i.id} (${i.departmentId}): ${i.title}`).join('\n') || '(inbox vazia)';
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'list_showcases',
            description: 'Lista Showcases pendentes de aprovação.',
            parameters: { type: 'object', properties: {}, required: [] },
          },
        },
        run: async () => {
          const pending = (await this.store.readShowcases()).filter((s) => s.status === 'pending_review');
          return pending.map((s) => `${s.id} (${s.departmentId}): ${s.title}`).join('\n') || '(nenhum showcase pendente)';
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'set_ai_mode',
            description: 'Altera o motor de IA da agência: "deepseek_only" (100% gratuito local) ou "auto" (Gemini→DeepSeek). Use SOMENTE com pedido explícito.',
            parameters: {
              type: 'object',
              properties: { mode: { type: 'string', description: 'deepseek_only ou auto' } },
              required: ['mode'],
            },
          },
        },
        run: async (args, q) => {
          if (isPureQuestion(q)) return 'Ação negada em pergunta de consulta.';
          const mode: AgencyAiMode = args.mode === 'deepseek_only' ? 'deepseek_only' : 'auto';
          if (mode === 'auto') await clearGeminiFallback(this.store.repoRoot, 'director_telegram');
          const cfg = await writeAgencyRuntimeConfig(this.store.repoRoot, { aiMode: mode, updatedBy: 'director_telegram' });
          return `Modo alterado para ${cfg.aiMode} (${cfg.deepseekModel}).`;
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'toggle_studio_pause',
            description: 'Pausa ou retoma a agência. Use SOMENTE com pedido explícito.',
            parameters: {
              type: 'object',
              properties: { paused: { type: 'boolean' } },
              required: ['paused'],
            },
          },
        },
        run: async (args, q) => {
          if (isPureQuestion(q)) return 'Ação negada em pergunta de consulta.';
          const paused = Boolean(args.paused);
          await this.store.setStudioPaused(paused);
          return paused ? 'Agência pausada.' : 'Agência retomada.';
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'create_task',
            description: 'Cria tarefa no Kanban para um departamento e enfileira dispatch. Use SOMENTE com pedido explícito.',
            parameters: {
              type: 'object',
              properties: {
                departmentId: { type: 'string' },
                title: { type: 'string' },
              },
              required: ['departmentId', 'title'],
            },
          },
        },
        run: async (args, q) => {
          if (isPureQuestion(q)) return 'Ação negada em pergunta de consulta.';
          const dept = resolveDepartmentInput(String(args.departmentId ?? ''));
          if (!dept) return 'Departamento inválido.';
          const title = String(args.title ?? '').trim();
          if (!title) return 'Título obrigatório.';
          return this.createDirectorTask(dept, title);
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'unblock_department',
            description: 'Libera departamento(s) preso(s) de volta para idle. Passe id, nome do agente ou "all".',
            parameters: {
              type: 'object',
              properties: { target: { type: 'string' } },
              required: ['target'],
            },
          },
        },
        run: async (args, q) => {
          if (isPureQuestion(q)) return 'Ação negada em pergunta de consulta.';
          return this.unblockDepartment(String(args.target ?? 'all'));
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'send_directive',
            description: 'Enfileira uma diretiva direta para um departamento.',
            parameters: {
              type: 'object',
              properties: { departmentId: { type: 'string' }, summary: { type: 'string' } },
              required: ['departmentId', 'summary'],
            },
          },
        },
        run: async (args, q) => {
          if (isPureQuestion(q)) return 'Ação negada em pergunta de consulta.';
          const dept = resolveDepartmentInput(String(args.departmentId ?? ''));
          if (!dept) return 'Departamento inválido.';
          const dsp = await this.store.enqueueDispatch({
            kind: 'director_directive',
            departmentId: dept,
            summary: String(args.summary ?? q).slice(0, 1000),
          });
          return `Diretiva ${dsp.id} enfileirada para ${dept}.`;
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'trigger_cronos_cycle',
            description: 'Dispara um ciclo do Cronos (revisão + despacho).',
            parameters: { type: 'object', properties: {}, required: [] },
          },
        },
        run: async (_args, q) => {
          if (isPureQuestion(q)) return 'Ação negada em pergunta de consulta.';
          if (!this.runCronosNow) {
            const dsp = await this.store.enqueueDispatch({
              kind: 'task_ready',
              departmentId: 'ops-watcher',
              summary: 'Acionado pelo assistente a pedido do Diretor.',
              preferredModel: 'flash_lite',
            });
            return `Dispatch ${dsp.id} enfileirado.`;
          }
          if (this.cronosRunning) return 'Ciclo do Cronos já em andamento.';
          this.cronosRunning = true;
          try {
            const report = await this.runCronosNow();
            return `Ciclo concluído: ativos=${report.activeCount}, revisões=${report.reviewedTasks.length}, ações=${report.actions.length}.`;
          } finally {
            this.cronosRunning = false;
          }
        },
      },
      {
        schema: {
          type: 'function',
          function: {
            name: 'plan_sprint',
            description: 'Aciona Orion para planejar novas tarefas incrementais da Milestone.',
            parameters: { type: 'object', properties: {}, required: [] },
          },
        },
        run: async (_args, q) => {
          if (isPureQuestion(q)) return 'Ação negada em pergunta de consulta.';
          if (!this.planSprintNow) return 'Planejamento direto indisponível.';
          if (this.planningRunning) return 'Planejamento já em andamento.';
          this.planningRunning = true;
          try {
            const ids = await this.planSprintNow();
            return ids.length ? `Criadas ${ids.length} tarefas: ${ids.join(', ')}` : 'Nenhuma tarefa nova criada.';
          } finally {
            this.planningRunning = false;
          }
        },
      },
    ];
  }

  private async handleNaturalLanguage(chatId: string | number, text: string): Promise<void> {
    if (isLocalQuestion(text)) {
      await this.telegram.sendMessage(chatId, await this.answerLocalQuestion(text));
      return;
    }
    const summary = await this.store.getSummaryState();
    const cls = await classifyDirectorMessage(this.jev, {
      text,
      openInbox: summary.openInbox.map((i) => ({
        id: i.id,
        title: i.title,
        departmentId: i.departmentId,
      })),
      pendingShowcases: summary.pendingShowcases.map((s) => ({
        id: s.id,
        title: s.title,
        departmentId: s.departmentId,
      })),
      tasks: summary.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        departmentId: t.departmentId,
        status: t.status,
      })),
    });

    const executeAction = async (): Promise<string> => {
      switch (cls.intent) {
        case 'show_menu': {
          await this.sendMenu(chatId);
          return 'Menu enviado.';
        }
        case 'switch_deepseek_mode': {
          await this.applyAiMode(chatId, 'deepseek_only');
          return 'Modo DeepSeek ativado.';
        }
        case 'switch_auto_mode': {
          await this.applyAiMode(chatId, 'auto');
          return 'Modo Auto ativado.';
        }
        case 'run_cronos': {
          await this.triggerCronosRun(chatId);
          return 'Ciclo do Cronos acionado.';
        }
        case 'plan_sprint': {
          await this.triggerSprintPlan(chatId);
          return 'Planejamento acionado.';
        }
        case 'unblock_department': {
          return this.unblockDepartment(cls.departmentId !== 'none' ? cls.departmentId : 'all');
        }
        case 'approve_task': {
          if (!cls.targetId) return 'Informe o ID da tarefa (ex.: /aprovar TSK-017).';
          return this.approveById(cls.targetId, text);
        }
        case 'status_report': {
          await this.handleSlashCommand(chatId, '/cto');
          return 'Relatório do CTO enviado.';
        }
        case 'pause_studio': {
          await this.store.setStudioPaused(true);
          return '⏸️ Agência PAUSADA conforme solicitado.';
        }
        case 'resume_studio': {
          await this.store.setStudioPaused(false);
          return '▶️ Agência RETOMADA conforme solicitado.';
        }
        case 'dispatch_backlog': {
          const dsp = await this.store.enqueueDispatch({
            kind: 'task_ready',
            departmentId: 'ops-watcher',
            summary: `Diretor solicitou despacho via celular: ${text}`,
            preferredModel: 'flash_lite',
          });
          return `🚀 Cronos acionado (${dsp.id}) para despachar tarefas prontas.`;
        }
        case 'approve_inbox':
        case 'reject_inbox':
        case 'answer_inbox': {
          const targetId = cls.targetId ?? summary.openInbox[0]?.id;
          if (!targetId) {
            return '📬 Não há item aberto na Inbox correspondente para resolver.';
          }
          const decision =
            cls.intent === 'approve_inbox'
              ? 'approved'
              : cls.intent === 'reject_inbox'
                ? 'rejected'
                : 'answered';
          const res = await this.store.resolveInboxItem({ id: targetId, decision, reply: text });
          return [
            `✅ Inbox ${targetId} → ${res.item.status} (via ${cls.source})`,
            res.identityUpdated ? '🧬 IDENTITY.md atualizado!' : '',
            res.dispatchItem
              ? `🚀 Dispatch ${res.dispatchItem.id} enfileirado para ${res.dispatchItem.departmentId}.`
              : '',
          ]
            .filter(Boolean)
            .join('\n');
        }
        case 'approve_showcase':
        case 'request_showcase_changes': {
          const targetId = cls.targetId ?? summary.pendingShowcases[0]?.id;
          if (!targetId) {
            return '🎬 Não há Showcase pendente correspondente para avaliar.';
          }
          const status = cls.intent === 'approve_showcase' ? 'approved' : 'changes_requested';
          const res = await this.store.reviewShowcase({ id: targetId, status, feedback: text });
          return [
            `${status === 'approved' ? '✅' : '✏️'} Showcase ${targetId} → ${status} (via ${cls.source})`,
            res.dispatchItem
              ? `🚀 Dispatch ${res.dispatchItem.id} enfileirado para ${res.dispatchItem.departmentId}.`
              : '',
          ]
            .filter(Boolean)
            .join('\n');
        }
        case 'create_task': {
          const dept: DepartmentId =
            cls.departmentId !== 'none' ? (cls.departmentId as DepartmentId) : 'tech-lead';
          const createdMsg = await this.createDirectorTask(dept, text);
          return `${createdMsg} (via ${cls.source})`;
        }
        case 'ask_department': {
          const dept: StudioDepartmentId =
            cls.departmentId !== 'none' ? cls.departmentId : 'tech-lead';
          const dsp = await this.store.enqueueDispatch({
            kind: 'director_directive',
            departmentId: dept,
            summary: `Diretiva do Diretor pelo celular: ${text}`,
          });
          return `📨 Diretiva enfileirada (${dsp.id}) para ${dept} (via ${cls.source}).`;
        }
        default: {
          return await this.answerLocalQuestion(text);
        }
      }
    };

    if (cls.isRedLight) {
      const challenge = this.guard.createChallenge(text, executeAction);
      await this.telegram.sendMessage(
        chatId,
        [
          `🔴 SEMÁFORO VERMELHO DETECTADO (${cls.source})`,
          `Pedido: "${text}"`,
          `Ação interpretada: ${cls.intent}${cls.departmentId !== 'none' ? ` (${cls.departmentId})` : ''}`,
          '',
          `Para confirmar, clique abaixo ou responda: CONFIRMAR ${challenge.pin}`,
        ].join('\n'),
        [
          [
            { text: `✅ Confirmar 🔴 (${challenge.pin})`, callback_data: `pin:ok:${challenge.pin}` },
            { text: '❌ Cancelar', callback_data: `pin:no:${challenge.pin}` },
          ],
        ],
      );
      return;
    }

    const reply = await executeAction();
    const selfSentIntents = new Set([
      'status_report',
      'show_menu',
      'switch_deepseek_mode',
      'switch_auto_mode',
      'run_cronos',
      'plan_sprint',
    ]);
    if (!selfSentIntents.has(cls.intent)) {
      await this.telegram.sendMessage(chatId, reply);
    }
  }
}
