import fs from 'node:fs/promises';
import path from 'node:path';
import {
  StudioStore,
  type DepartmentId,
  type DepartmentStatus,
  type InboxItem,
  type ProofState,
  type ShowcaseItem,
  type TaskStatus,
} from '../../../packages/studio-core/dist/src/index.js';
import {
  JevClient,
  classifyDirectorMessage,
  evaluateProgressWorthReporting,
  type ProgressChangeEvent,
  type StudioDepartmentId,
} from '../../../packages/studio-jev/dist/src/index.js';
import { RedLightGuard } from './red-light-guard.js';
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
}

const DEFAULT_STATE: PersistedBotState = {
  lastUpdateId: 0,
  notifiedInboxIds: [],
  notifiedShowcaseIds: [],
  seededSnapshots: false,
  taskSnapshots: {},
  deptSnapshots: {},
  pendingProgressEvents: [],
  lastCtoReportAt: null,
  pendingReply: null,
};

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

export class DirectorBotEngine {
  private readonly store: StudioStore;
  private readonly jev: JevClient;
  private readonly telegram: TelegramTransport;
  private readonly directorId: string;
  private readonly stateFilePath: string;
  private readonly guard = new RedLightGuard();
  private readonly voiceKeys: { geminiApiKey?: string | null; openaiApiKey?: string | null };
  private state: PersistedBotState = { ...DEFAULT_STATE };
  private loaded = false;

  constructor(options: DirectorBotEngineOptions) {
    this.store = options.store;
    this.jev = options.jev;
    this.telegram = options.telegram;
    this.directorId = String(options.directorTelegramId).trim();
    this.stateFilePath = options.stateFilePath;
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
        pendingReply: parsed.pendingReply ?? null,
      };
    } catch {
      this.state = { ...DEFAULT_STATE };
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

    for (const item of inbox) {
      if (item.status !== 'open' || seenInbox.has(item.id)) continue;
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
    const [orgChart, tasks, inbox, showcases, queue, audit] = await Promise.all([
      this.store.readOrgChart(),
      this.store.readTasks(),
      this.store.readInbox(),
      this.store.readShowcases(),
      this.store.readDispatchQueue(),
      this.store.auditBacklog(),
    ]);

    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const doneOrReview = tasks.filter((t) => t.status === 'review' || t.status === 'done').length;
    const bar = renderProgressBar(doneOrReview, tasks.length);

    const lines: string[] = [
      `📊 RELATÓRIO DO CTO — ${orgChart.currentMilestone}`,
      `Progresso: [${bar}] ${doneOrReview}/${tasks.length} em revisão/concluídas · ${queue.paused ? '⏸️ PAUSADO' : '▶️ ATIVO'}`,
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
    lines.push(
      '',
      `📬 Inbox: ${openInbox} | 🎬 Showcases: ${pendingShowcases} | 🚀 Fila: ${pendingQueue} | Backlog pronto: ${audit.readyToStart.length}`,
    );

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
            { text: '🚀 Acionar Cronos', callback_data: 'act:go' },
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
          '🏛️ FepoRag CTO Bot (FepoBot + Jev)',
          '',
          'Comandos rápidos (0 tokens):',
          '• /cto (ou /relatorio) — briefing executivo do CTO com atividade ao vivo',
          '• /status — resumo rápido dos 7 departamentos e fila',
          '• /inbox — reenviar itens abertos da Inbox',
          '• /showcases — reenviar Showcases pendentes',
          '• /board — quadro Kanban resumido',
          '• /queue — fila de dispatch do Cronos',
          '• /go — destravar tarefas prontas no backlog',
          '• /pause | /resume — pausar/retomar agência',
          '• /jev — telemetria de chamadas e custo do Jev',
          '',
          'O CTO também envia relatórios proativos sempre que o Jev detectar progresso relevante no jogo.',
        ].join('\n'),
      );
      return;
    }

    if (command === '/cto' || command === '/relatorio') {
      const report = await this.buildCtoReportText();
      await this.telegram.sendMessage(chatId, report, [
        [
          { text: '📊 Atualizar /cto', callback_data: 'act:cto' },
          { text: '🚀 Acionar Cronos', callback_data: 'act:go' },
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
      for (const item of open) {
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

    if (command === '/board') {
      const tasks = await this.store.readTasks();
      const lines = tasks.map(
        (t) => `• [${t.status}] ${t.id} (${t.departmentId}): ${t.title}`,
      );
      await this.telegram.sendMessage(
        chatId,
        ['📋 Kanban FepoRag:', '', ...lines].join('\n'),
      );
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

  private async handleNaturalLanguage(chatId: string | number, text: string): Promise<void> {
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
          const created = await this.store.upsertTask({
            title: text.slice(0, 90),
            departmentId: dept,
            parentAgentId: dept === 'tech-lead' ? 'ops-watcher' : 'tech-lead',
            milestone: summary.currentMilestone.split('—')[0]?.trim() || 'Milestone 1',
            status: 'backlog',
            priority: 'medium',
            acceptedByDirector: true,
            description: `Criada pelo Diretor via celular: ${text}`,
          });
          const dsp = await this.store.enqueueDispatch({
            kind: 'task_created',
            departmentId: dept,
            taskId: created.id,
            summary: `Nova tarefa criada pelo Diretor (${created.id}): ${text}`,
          });
          return `📌 Tarefa ${created.id} criada para ${dept} + dispatch ${dsp.id} enfileirado (via ${cls.source}).`;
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
          return `🤔 Não identifiquei uma ação segura com confiança (${cls.confidence.toFixed(2)}). Use /status, /inbox, /showcases ou mencione o ID (ex.: "aprova SHW-002").`;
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
    if (cls.intent !== 'status_report') {
      await this.telegram.sendMessage(chatId, reply);
    }
  }
}
