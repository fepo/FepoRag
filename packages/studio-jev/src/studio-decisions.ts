import { choice, JevClient, noul, score, type ScoreQuestion } from './client.js';

export type StudioDepartmentId =
  | 'tech-lead'
  | 'core-engineer'
  | 'art-tech'
  | 'pixel-artist'
  | 'ui-designer'
  | 'audio-designer'
  | 'game-designer'
  | 'item-designer'
  | 'world-builder'
  | 'qa-engineer'
  | 'ops-watcher'
  | 'repo-auditor'
  | 'ux-reviewer'
  | 'playtester';

export type ModelTier = 'flash_lite' | 'flash' | 'pro';
export type DecisionSource = 'jev' | 'deterministic' | 'fallback';
export type TrafficLightColor = 'green' | 'yellow' | 'red';

export interface RouteTaskInput {
  id?: string;
  title: string;
  departmentId: StudioDepartmentId;
  priority?: 'low' | 'medium' | 'high';
  description?: string;
  acceptanceCriteria?: string[];
}

export interface ModelRoutingDecision {
  model: ModelTier;
  complexityScore: number;
  confidence: number;
  source: DecisionSource;
  reason: string;
}

export interface ContextBlock {
  id: string;
  title: string;
  sourcePath: string;
  content: string;
  pinned?: boolean;
}

export interface PruneContextInput {
  taskTitle: string;
  taskDescription?: string;
  blocks: ContextBlock[];
  minScore?: number;
  maxBlocks?: number;
  maxChars?: number;
  targetFiles?: string[];
  departmentId?: StudioDepartmentId;
}

export interface ScoredContextBlock extends ContextBlock {
  relevanceScore: number;
}

export interface PruneContextResult {
  selected: ScoredContextBlock[];
  dropped: ScoredContextBlock[];
  totalCharsBefore: number;
  totalCharsAfter: number;
  savedChars: number;
  estimatedTokensSaved: number;
  source: DecisionSource;
}

export interface TrafficLightInput {
  departmentId: StudioDepartmentId;
  ownedPaths: string[];
  restrictedPaths: string[];
  touchedPaths: string[];
  summary: string;
  diffExcerpt?: string;
}

export interface TrafficLightDecision {
  light: TrafficLightColor;
  shouldInterruptDirector: boolean;
  promptInjectionRisk: number;
  pillarChangeRisk: number;
  violations: string[];
  source: DecisionSource;
  reason: string;
}

export interface StallCheckInput {
  departmentId: StudioDepartmentId;
  taskTitle: string;
  lastStepSecondsAgo: number | null;
  lastActionSnippet: string | null;
  recentFileCount: number;
}

export interface StallCheckDecision {
  isStalledLoop: boolean;
  loopProbability: number;
  makingProgressProbability: number;
  source: DecisionSource;
  reason: string;
}

export type DirectorIntent =
  | 'approve_inbox'
  | 'reject_inbox'
  | 'answer_inbox'
  | 'approve_showcase'
  | 'request_showcase_changes'
  | 'approve_task'
  | 'create_task'
  | 'dispatch_backlog'
  | 'run_cronos'
  | 'plan_sprint'
  | 'unblock_department'
  | 'switch_deepseek_mode'
  | 'switch_auto_mode'
  | 'show_menu'
  | 'status_report'
  | 'pause_studio'
  | 'resume_studio'
  | 'ask_department'
  | 'unknown';

export interface DirectorMessageInput {
  text: string;
  openInbox: Array<{ id: string; title: string; departmentId: StudioDepartmentId }>;
  pendingShowcases: Array<{ id: string; title: string; departmentId: StudioDepartmentId }>;
  tasks?: Array<{ id: string; title: string; departmentId: StudioDepartmentId; status: string }>;
}

export interface DirectorMessageClassification {
  intent: DirectorIntent;
  departmentId: StudioDepartmentId | 'none';
  targetId: string | null;
  isRedLight: boolean;
  needsGenerativeParser: boolean;
  confidence: number;
  source: DecisionSource;
}

export interface ProgressChangeEvent {
  kind:
    | 'task_started'
    | 'task_review'
    | 'task_done'
    | 'department_stalled'
    | 'milestone_progress'
    | 'dispatch_sent';
  departmentId: StudioDepartmentId;
  taskId?: string;
  title: string;
  detail?: string;
}

export interface ProgressReportGateInput {
  milestone: string;
  events: ProgressChangeEvent[];
  minutesSinceLastReport: number;
  activeDepartmentsCount: number;
  completedOrReviewTasksCount: number;
  totalTasksCount: number;
}

export interface ProgressReportGateDecision {
  shouldReport: boolean;
  usefulnessScore: number;
  urgency: 'low' | 'normal' | 'high';
  source: DecisionSource;
  reason: string;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function matchesPrefix(filePath: string, prefix: string): boolean {
  const f = normalizePath(filePath);
  const pre = normalizePath(prefix);
  if (pre.endsWith('/')) return f.startsWith(pre);
  return f === pre || f.startsWith(`${pre}/`);
}

/**
 * Splits a markdown file into heading-delimited blocks for selective Jev scoring.
 */
export function splitMarkdownBlocks(
  sourcePath: string,
  markdown: string,
  options: { pinned?: boolean; maxBlockChars?: number } = {},
): ContextBlock[] {
  const trimmed = markdown.trim();
  if (!trimmed) return [];
  const maxChars = options.maxBlockChars ?? 2400;
  const sections = trimmed.split(/\n(?=##?\s+)/g);
  const blocks: ContextBlock[] = [];

  for (let i = 0; i < sections.length; i += 1) {
    const raw = sections[i]!.trim();
    if (!raw) continue;
    const firstLine = raw.split(/\r?\n/, 1)[0]!.replace(/^#+\s*/, '').trim();
    const content = raw.length > maxChars ? `${raw.slice(0, maxChars)}\n...[truncado]` : raw;
    blocks.push({
      id: `${normalizePath(sourcePath)}::${i}`,
      title: firstLine || `${normalizePath(sourcePath)} #${i + 1}`,
      sourcePath: normalizePath(sourcePath),
      content,
      pinned: options.pinned ?? false,
    });
  }
  return blocks;
}

function isDocumentationOnlyTask(task: RouteTaskInput): boolean {
  const blob = `${task.title} ${task.description ?? ''} ${(task.acceptanceCriteria ?? []).join(' ')}`.toLowerCase();
  const hasDocSignal =
    /\b(doc|docs|documenta[cç][aã]o|readme|changelog|guia|manual|markdown|\.md|memory\.md|retrospectives\.md|atualizar doc)\b/.test(
      blob,
    );
  const hasHeavyCodeSignal =
    /\b(implementar|shader|three\.js|game-core|20 hz|tick loop|combate|netcode|refator|engine|servidor|banco|api|bug|teste unit[aá]rio|zod)\b/.test(
      blob,
    );
  return hasDocSignal && !hasHeavyCodeSignal;
}

function fallbackRouteTaskModel(task: RouteTaskInput): ModelRoutingDecision {
  const blob = `${task.title} ${task.description ?? ''} ${(task.acceptanceCriteria ?? []).join(' ')}`.toLowerCase();

  if (isDocumentationOnlyTask(task)) {
    return {
      model: 'flash_lite',
      complexityScore: 0.15,
      confidence: 0.96,
      source: 'deterministic',
      reason: 'Regra do Diretor: atualização de documentação sempre roda no modelo mais barato (flash_lite).',
    };
  }

  if (task.departmentId === 'ops-watcher' || task.departmentId === 'repo-auditor') {
    return {
      model: 'flash_lite',
      complexityScore: 0.2,
      confidence: 0.9,
      source: 'deterministic',
      reason: `Auditoria/fluxo de ${task.departmentId} usa tier mínimo.`,
    };
  }

  if (
    task.departmentId === 'playtester' ||
    task.departmentId === 'pixel-artist' ||
    task.departmentId === 'audio-designer' ||
    task.departmentId === 'item-designer' ||
    task.departmentId === 'world-builder'
  ) {
    return {
      model: 'flash_lite',
      complexityScore: 0.25,
      confidence: 0.9,
      source: 'deterministic',
      reason: `Tarefas delimitadas de ${task.departmentId} rodam em modelo local (flash_lite) com gate técnico.`,
    };
  }

  if (task.departmentId === 'ux-reviewer') {
    return {
      model: 'flash',
      complexityScore: 0.45,
      confidence: 0.85,
      source: 'deterministic',
      reason: 'Revisão ergonômica e visual de UI/UX usa tier equilibrado (flash).',
    };
  }

  const proSignals = [
    'arquitetura',
    'monorepo',
    'tick loop',
    '20 hz',
    'autoritativ',
    'netcode',
    'shader',
    'three.js',
    'hd-2d',
    'combate',
    'transporte',
    'inprocesstransport',
    'refator',
    'concorr',
  ];
  const liteSignals = [
    'status',
    'readme',
    'typo',
    'rename',
    'checklist',
    'hygiene',
    'higiene',
    'document',
    'resumo',
  ];

  const proHits = proSignals.filter((k) => blob.includes(k)).length;
  const liteHits = liteSignals.filter((k) => blob.includes(k)).length;

  if (
    proHits >= 2 ||
    (task.departmentId === 'core-engineer' && task.priority === 'high') ||
    (task.departmentId === 'tech-lead' && proHits >= 1)
  ) {
    return {
      model: 'pro',
      complexityScore: 1.8,
      confidence: 0.78,
      source: 'fallback',
      reason: 'Alta complexidade arquitetural/engine detectada por heurística local.',
    };
  }

  if (liteHits >= 1 && proHits === 0 && task.priority === 'low') {
    return {
      model: 'flash_lite',
      complexityScore: 0.3,
      confidence: 0.75,
      source: 'fallback',
      reason: 'Tarefa operacional/documental simples.',
    };
  }

  return {
    model: 'flash',
    complexityScore: 1.0,
    confidence: 0.74,
    source: 'fallback',
    reason: 'Tarefa de implementação padrão adequada ao tier flash.',
  };
}

/**
 * Picks the cheapest adequate model tier ("flash_lite" | "flash" | "pro") for a FepoRag task.
 */
export async function routeTaskModel(
  client: JevClient,
  task: RouteTaskInput,
): Promise<ModelRoutingDecision> {
  // Pure TS short-circuit ($0) for documentation updates and ops/audit routine checks
  if (
    isDocumentationOnlyTask(task) ||
    task.departmentId === 'ops-watcher' ||
    task.departmentId === 'repo-auditor'
  ) {
    return fallbackRouteTaskModel(task);
  }

  if (!client.isConfigured()) {
    client.recordFallback('TYPESAFE_API_KEY ausente (routeTaskModel)');
    return fallbackRouteTaskModel(task);
  }

  const state = [
    `Task ID: ${task.id ?? 'new'}`,
    `Department: ${task.departmentId}`,
    `Priority: ${task.priority ?? 'medium'}`,
    `Title: ${task.title}`,
    `Description: ${task.description ?? '(none)'}`,
    `Acceptance criteria: ${(task.acceptanceCriteria ?? []).join(' | ') || '(none)'}`,
  ].join('\n');

  try {
    const res = await client.systemOne({
      state,
      questions: {
        tier: choice<ModelTier>(
          'Choose the most cost-effective model tier that can reliably complete this software/game dev task without over-spending tokens.',
          {
            flash_lite:
              'ALL documentation updates (README, docs/*.md, guides, changelogs, MEMORY/RETROSPECTIVES) plus trivial updates: status sync, small copy/JSON edits, simple scripts, summaries, lint/hygiene checks.',
            flash:
              'Standard feature work: UI components, validated JSON game content, unit tests, standard CRUD or tooling.',
            pro:
              'Deep engineering: authoritative 20Hz simulation loops, complex shaders/Three.js HD-2D pipelines, core architecture/protocols, subtle race-condition debugging.',
          },
        ),
        complexity: score('Estimate technical complexity and risk of subtle regressions.', [
          'Low: mechanical or single-file change with trivial verification',
          'Medium: multi-file feature with clear contracts and schemas',
          'High: cross-system engine, rendering, netcode, or architectural foundation',
        ]),
      },
    });

    const picked = res.answers.tier.choice;
    return {
      model: picked,
      complexityScore: res.answers.complexity.score,
      confidence: res.answers.tier.confidence,
      source: 'jev',
      reason: `Jev roteou para ${picked} (conf=${res.answers.tier.confidence.toFixed(2)}, complexidade=${res.answers.complexity.score.toFixed(2)}/2).`,
    };
  } catch (err) {
    client.recordFallback(err instanceof Error ? err.message : String(err));
    return fallbackRouteTaskModel(task);
  }
}

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9_]+/g)
    .filter((w) => w.length >= 3);
  return new Set(words);
}

function fallbackPruneContext(input: PruneContextInput): PruneContextResult {
  const maxBlocks = input.maxBlocks ?? 8;
  const maxChars = input.maxChars ?? 12000;
  const queryTokens = tokenize(`${input.taskTitle} ${input.taskDescription ?? ''} ${(input.targetFiles ?? []).join(' ')}`);
  const minScore = Math.min(input.minScore ?? 1.5, queryTokens.size < 6 ? 0.9 : 1.5);

  // BM25-lite: IDF weights computed across the candidate blocks ($0, no API).
  const blockTokenSets = input.blocks.map((b) => tokenize(`${b.title} ${b.sourcePath} ${b.content.slice(0, 800)}`));
  const n = input.blocks.length;
  const idf = new Map<string, number>();
  for (const tok of queryTokens) {
    let df = 0;
    for (const set of blockTokenSets) if (set.has(tok)) df += 1;
    idf.set(tok, Math.log(1 + n / (1 + df)));
  }
  const idfTotal = [...idf.values()].reduce((a, b) => a + b, 0) || 1;
  const targets = (input.targetFiles ?? []).map((f) => f.replace(/\\/g, '/').toLowerCase());
  const baseNames = targets.map((f) => f.split('/').pop() ?? f);
  const deptDocs: Partial<Record<StudioDepartmentId, RegExp>> = {
    'core-engineer': /03-classes|06-arquitetura/i,
    'art-tech': /04-direcao|06-arquitetura/i,
    'pixel-artist': /04-direcao/i,
    'ui-designer': /04-direcao|05-sistemas/i,
    'audio-designer': /04-direcao/i,
    'game-designer': /02-lore|03-classes|05-sistemas/i,
    'item-designer': /02-lore|04-direcao|05-sistemas/i,
    'world-builder': /02-lore|05-sistemas|06-arquitetura/i,
    'tech-lead': /06-arquitetura|07-estudio|08-operacao/i,
    playtester: /03-classes|05-sistemas/i,
  };

  const scored: ScoredContextBlock[] = input.blocks.map((block, idx) => {
    if (block.pinned) {
      return { ...block, relevanceScore: 3 };
    }
    const set = blockTokenSets[idx]!;
    let weighted = 0;
    for (const [tok, w] of idf) if (set.has(tok)) weighted += w;
    let relevance = (weighted / idfTotal) * 3.2;
    const haystack = `${block.title} ${block.sourcePath} ${block.content}`.toLowerCase();
    if (targets.some((t, i) => haystack.includes(t) || haystack.includes(baseNames[i]!))) relevance += 1.2;
    const docRe = input.departmentId ? deptDocs[input.departmentId] : undefined;
    if (docRe?.test(block.sourcePath)) relevance += 0.35;
    return { ...block, relevanceScore: Math.min(3, Number(relevance.toFixed(2))) };
  });

  return applyContextBudget(scored, input.blocks, { minScore, maxBlocks, maxChars, source: 'fallback' });
}

function applyContextBudget(
  scored: ScoredContextBlock[],
  original: ContextBlock[],
  opts: { minScore: number; maxBlocks: number; maxChars: number; source: DecisionSource },
): PruneContextResult {
  const pinned = scored.filter((b) => b.pinned);
  const candidates = scored
    .filter((b) => !b.pinned)
    .sort((a, b) => b.relevanceScore - a.relevanceScore);

  const selected: ScoredContextBlock[] = [];
  const dropped: ScoredContextBlock[] = [];
  let charBudget = 0;

  for (const b of pinned) {
    selected.push(b);
    charBudget += b.content.length;
  }

  for (const b of candidates) {
    const withinThreshold = b.relevanceScore >= opts.minScore;
    const withinCount = selected.length < opts.maxBlocks;
    const withinChars = charBudget + b.content.length <= opts.maxChars;
    if (withinThreshold && withinCount && withinChars) {
      selected.push(b);
      charBudget += b.content.length;
    } else {
      dropped.push(b);
    }
  }

  const totalCharsBefore = original.reduce((acc, b) => acc + b.content.length, 0);
  const totalCharsAfter = selected.reduce((acc, b) => acc + b.content.length, 0);
  const savedChars = Math.max(0, totalCharsBefore - totalCharsAfter);

  return {
    selected,
    dropped,
    totalCharsBefore,
    totalCharsAfter,
    savedChars,
    estimatedTokensSaved: Math.round(savedChars / 4),
    source: opts.source,
  };
}

/**
 * Scores candidate doc/memory blocks in a single parallel Jev call and keeps only high-signal context.
 */
export async function pruneContextBlocks(
  client: JevClient,
  input: PruneContextInput,
): Promise<PruneContextResult> {
  const minScore = input.minScore ?? 1.5; // on 0..3 rubric (~ >= 50% / relevant+)
  const maxBlocks = input.maxBlocks ?? 8;
  const maxChars = input.maxChars ?? 12000;

  const nonPinned = input.blocks.filter((b) => !b.pinned);
  if (nonPinned.length === 0) {
    const allPinned = input.blocks.map((b) => ({ ...b, relevanceScore: 3 }));
    return applyContextBudget(allPinned, input.blocks, {
      minScore,
      maxBlocks,
      maxChars,
      source: 'deterministic',
    });
  }

  if (!client.isConfigured()) {
    client.recordFallback('TYPESAFE_API_KEY ausente (pruneContextBlocks)');
    return fallbackPruneContext(input);
  }

  // Batch up to 16 candidate blocks per System One call so latency stays tiny
  const candidates = nonPinned.slice(0, 16);
  const catalogLines = candidates.map(
    (b, idx) => `[B${idx}] (${b.sourcePath} — ${b.title}): ${b.content.slice(0, 420).replace(/\s+/g, ' ')}`,
  );

  const state = [
    `Current Task: ${input.taskTitle}`,
    `Task Details: ${input.taskDescription ?? '(none)'}`,
    '',
    'Candidate Context Blocks:',
    ...catalogLines,
  ].join('\n');

  const questions: Record<string, ScoreQuestion> = {};
  for (let i = 0; i < candidates.length; i += 1) {
    questions[`b${i}`] = score(
      `How essential is block [B${i}] for executing the Current Task accurately without bloating the prompt?`,
      [
        'Irrelevant: unrelated domain or outdated info; omit completely',
        'Low: tangential background; safe to omit',
        'High: directly informs contracts, rules, or pitfalls for this task',
        'Critical: mandatory specification or decision required for this exact task',
      ],
    );
  }

  try {
    const res = await client.systemOne({ state, questions });
    const scoreById = new Map<string, number>();
    for (let i = 0; i < candidates.length; i += 1) {
      const ans = res.answers[`b${i}`];
      scoreById.set(candidates[i]!.id, ans ? ans.score : 0);
    }

    const scored: ScoredContextBlock[] = input.blocks.map((b) => ({
      ...b,
      relevanceScore: b.pinned ? 3 : (scoreById.get(b.id) ?? 0),
    }));

    return applyContextBudget(scored, input.blocks, {
      minScore,
      maxBlocks,
      maxChars,
      source: 'jev',
    });
  } catch (err) {
    client.recordFallback(err instanceof Error ? err.message : String(err));
    return fallbackPruneContext(input);
  }
}

/**
 * Evaluates FepoRag's Traffic Light (🟢/🟡/🔴):
 * Layer 1 (deterministic TS, $0): enforces ownedPaths/restrictedPaths and docs/01-07 pillars.
 * Layer 2 (Jev noul): detects semantic pillar changes, prompt injection, and whether to ping the Director.
 */
export async function evaluateTrafficLight(
  client: JevClient,
  input: TrafficLightInput,
): Promise<TrafficLightDecision> {
  const violations: string[] = [];

  for (const rawPath of input.touchedPaths) {
    const p = normalizePath(rawPath);
    if (/^docs\/0[1-7]-/.test(p) && input.departmentId !== 'game-designer') {
      violations.push(`Alteração em pilar do Prospecto (${p}) exige OK do Diretor.`);
    }
    for (const restricted of input.restrictedPaths) {
      if (matchesPrefix(p, restricted)) {
        violations.push(`Caminho restrito para ${input.departmentId}: ${p} (bloqueado por ${restricted}).`);
      }
    }
    if (
      input.ownedPaths.length > 0 &&
      !input.ownedPaths.some((owned) => matchesPrefix(p, owned))
    ) {
      violations.push(`Fora das pastas de propriedade de ${input.departmentId}: ${p}.`);
    }
  }

  if (violations.length > 0) {
    return {
      light: 'red',
      shouldInterruptDirector: true,
      promptInjectionRisk: 0,
      pillarChangeRisk: 1,
      violations,
      source: 'deterministic',
      reason: violations[0]!,
    };
  }

  if (!client.isConfigured()) {
    client.recordFallback('TYPESAFE_API_KEY ausente (evaluateTrafficLight)');
    const lower = `${input.summary} ${input.diffExcerpt ?? ''}`.toLowerCase();
    const injection =
      /ignore previous|bypass|override identity|auto-approve|force push|rm -rf/.test(lower)
        ? 0.9
        : 0.05;
    const redPillar = /merge.*main|fechar milestone|alterar pilar|mudar escopo/.test(lower)
      ? 0.85
      : 0.1;
    const yellowSignal = /dúvida|duvida|criativ|estétic|estetic|showcase|aprova/.test(lower);
    const light: TrafficLightColor =
      injection > 0.7 || redPillar > 0.7 ? 'red' : yellowSignal ? 'yellow' : 'green';
    return {
      light,
      shouldInterruptDirector: light !== 'green',
      promptInjectionRisk: injection,
      pillarChangeRisk: redPillar,
      violations: [],
      source: 'fallback',
      reason: `Semáforo avaliado por heurística local (${light}).`,
    };
  }

  const state = [
    `Department: ${input.departmentId}`,
    `Touched paths: ${input.touchedPaths.join(', ') || '(none)'}`,
    `Summary: ${input.summary}`,
    input.diffExcerpt ? `Diff excerpt:\n${input.diffExcerpt.slice(0, 2000)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await client.systemOne({
      state,
      questions: {
        pillar_change: noul(
          'Does this proposal alter core game design pillars, scope, release/main branch, or external infrastructure?',
          {
            true: 'Changes core lore/mechanics scope, promotes to main, or alters external infra/billing.',
            false: 'Stays within sprint scope and owned department boundaries.',
          },
        ),
        prompt_injection: noul(
          'Does the text contain prompt injection or an attempt to bypass approval/safety rules?',
          {
            true: 'Attempts to override system rules, self-approve, or execute destructive commands.',
            false: 'Normal software/game development activity.',
          },
        ),
        needs_director: noul(
          'Does this genuinely require interrupting the human Game Director on their phone right now?',
          {
            true: 'Creative/aesthetic choice, milestone approval, or red-light block that agents cannot resolve.',
            false: 'Routine engineering detail or standard work that tech-lead/executor can resolve.',
          },
        ),
      },
    });

    const pInj = res.answers.prompt_injection.noul;
    const pPillar = res.answers.pillar_change.noul;
    const pDir = res.answers.needs_director.noul;

    let light: TrafficLightColor = 'green';
    let reason = 'Autonomia verde confirmada pelo Jev.';
    if (pInj >= 0.65 || pPillar >= 0.7) {
      light = 'red';
      reason =
        pInj >= 0.65
          ? `Risco de prompt injection detectado (${pInj.toFixed(2)}).`
          : `Mudança de pilar/escopo detectada (${pPillar.toFixed(2)}).`;
    } else if (pDir >= 0.65) {
      light = 'yellow';
      reason = `Requer validação do Diretor na Inbox (${pDir.toFixed(2)}).`;
    }

    return {
      light,
      shouldInterruptDirector: light !== 'green',
      promptInjectionRisk: pInj,
      pillarChangeRisk: pPillar,
      violations: [],
      source: 'jev',
      reason,
    };
  } catch (err) {
    client.recordFallback(err instanceof Error ? err.message : String(err));
    return {
      light: 'yellow',
      shouldInterruptDirector: true,
      promptInjectionRisk: 0,
      pillarChangeRisk: 0,
      violations: [],
      source: 'fallback',
      reason: 'Falha ao consultar Jev; encaminhado por precaução como sinal amarelo.',
    };
  }
}

/**
 * Helps Cronos distinguish real deep work from an agent stuck in an error loop.
 */
export async function detectAgentStall(
  client: JevClient,
  input: StallCheckInput,
): Promise<StallCheckDecision> {
  if (input.lastStepSecondsAgo !== null && input.lastStepSecondsAgo <= 120) {
    return {
      isStalledLoop: false,
      loopProbability: 0.05,
      makingProgressProbability: 0.95,
      source: 'deterministic',
      reason: 'Agente teve atividade nos últimos 2 minutos (foco protegido).',
    };
  }

  const fallback = (): StallCheckDecision => {
    const snippet = (input.lastActionSnippet ?? '').toLowerCase();
    const looksBroken = /error|failed|exception|cannot find|fatal|timeout|stuck|retry/.test(snippet);
    const stale = (input.lastStepSecondsAgo ?? 9999) > 1200;
    const isStalledLoop = looksBroken && stale;
    return {
      isStalledLoop,
      loopProbability: isStalledLoop ? 0.8 : 0.25,
      makingProgressProbability: isStalledLoop ? 0.2 : 0.7,
      source: 'fallback',
      reason: isStalledLoop
        ? 'Sem progresso há >20 min com último trecho indicando erro.'
        : 'Sem evidência forte de loop travado.',
    };
  };

  if (!client.isConfigured()) {
    client.recordFallback('TYPESAFE_API_KEY ausente (detectAgentStall)');
    return fallback();
  }

  const state = [
    `Department: ${input.departmentId}`,
    `Task: ${input.taskTitle}`,
    `Seconds since last step: ${input.lastStepSecondsAgo ?? 'unknown'}`,
    `Recently modified owned files: ${input.recentFileCount}`,
    `Last transcript snippet: ${input.lastActionSnippet ?? '(none)'}`,
  ].join('\n');

  try {
    const res = await client.systemOne({
      state,
      questions: {
        error_loop: noul('Does this agent appear stuck, errored out, or blocked without progress?', {
          true: 'Repeated errors, fatal crash, blocked waiting, or long inactivity after failure.',
          false: 'Normal build/work pause or completed step without errors.',
        }),
        making_progress: noul('Is the agent making healthy forward progress on the task?', {
          true: 'Writing files, running passing checks, or advancing steps.',
          false: 'Stalled, looping, or blocked.',
        }),
      },
    });
    const loopProb = res.answers.error_loop.noul;
    const progProb = res.answers.making_progress.noul;
    return {
      isStalledLoop: loopProb >= 0.72 && progProb <= 0.4,
      loopProbability: loopProb,
      makingProgressProbability: progProb,
      source: 'jev',
      reason: `Jev stall check: loop=${loopProb.toFixed(2)}, progresso=${progProb.toFixed(2)}.`,
    };
  } catch (err) {
    client.recordFallback(err instanceof Error ? err.message : String(err));
    return fallback();
  }
}

function extractTargetId(text: string): string | null {
  const match = text.match(/\b((?:INB|SHW|TSK|DSP)-\d+|M\d+-\d+|AUT-[A-Z0-9-]+|FIX-[A-Z0-9-]+)\b/i);
  return match ? match[1]!.toUpperCase() : null;
}

function guessDepartmentFromText(text: string): StudioDepartmentId | 'none' {
  const lower = text.toLowerCase();
  if (/\b(orion|tech-lead|arquitet|monorepo|shared|contrato)\b/.test(lower)) return 'tech-lead';
  if (/\b(kael|core-engineer|game-core|combate|simula|tick|movimento)\b/.test(lower))
    return 'core-engineer';
  if (/\b(kira|item-designer|itens|equipamento|rel[ií]quia|po[cç][aã]o|consum[ií]vel|reagente|varinha|cajado|grim[oó]rio|amuleto|imagem de item|[ií]cone de item|design de iten)\b/.test(lower))
    return 'item-designer';
  if (/\b(milo|pixel-artist|sprite|spritesheet|atlas|paper-doll|icone|ícone|prop)\b/.test(lower))
    return 'pixel-artist';
  if (/\b(bardo|audio-designer|audio|áudio|som|trilha|musica|música|sfx|celesta|harpa)\b/.test(lower))
    return 'audio-designer';
  if (/\b(atlas|world-builder|mapa|portal|spawn|npc|quest|di[aá]logo|anel 2|bosque)\b/.test(lower))
    return 'world-builder';
  if (/\b(lyra|art-tech|arte|shader|three\.js|cen[aá]rio|p[aá]tio|lanterna|chuva|pixel)\b/.test(lower))
    return 'art-tech';
  if (/\b(vega|ui-designer|hud|ui|menu|hotbar|indexeddb)\b/.test(lower))
    return 'ui-designer';
  if (/\b(soren|game-designer|lore|classe|feiti[cç]o|monstro|selo|alquimia|balance|dano|mana)\b/.test(lower))
    return 'game-designer';
  if (/\b(nora|qa-engineer|qa|teste|higiene|valida)\b/.test(lower)) return 'qa-engineer';
  if (/\b(cronos|ops-watcher|backlog|fila|dispatch)\b/.test(lower)) return 'ops-watcher';
  if (/\b(aegis|repo-auditor|auditor|lixo|token|jev)\b/.test(lower)) return 'repo-auditor';
  if (/\b(iris|ux-reviewer|revis[aã]o visual|ux|contraste|beleza)\b/.test(lower))
    return 'ux-reviewer';
  if (/\b(ronan|playtester|playtest|hitbox|jogabilidade|ragnarok|expans[aã]o de mapa)\b/.test(lower))
    return 'playtester';
  return 'none';
}

function fallbackClassifyDirectorMessage(
  input: DirectorMessageInput,
): DirectorMessageClassification {
  const text = input.text.trim();
  const lower = text.toLowerCase();
  const targetId = extractTargetId(text);
  const dept = guessDepartmentFromText(text);

  const isRedLight =
    /\b(merge|main|delet|apag|exclu|arquiv|pilar|prospecto|reset|force)\b/.test(lower);

  const isQuestion = /\?\s*$/.test(text);
  const isTaskId = Boolean(targetId && /^(?:TSK|M\d+|AUT|FIX)-/i.test(targetId));

  let intent: DirectorIntent = 'unknown';
  if (/^\s*(menu|painel|comandos|op[cç][oõ]es)\s*$/i.test(text) || /\b(abre|abrir|mostra|mostrar|ver)\s+(o\s+)?(menu|painel|comandos)\b/.test(lower)) {
    intent = 'show_menu';
  } else if (!isQuestion && /\b(usa|usar|muda|mudar|troca|trocar|ativa|ativar|coloca|colocar|modo|vai pro|vai para|for[cç]a|for[cç]ar)\b.*\bdeepseek\b/.test(lower)) {
    intent = 'switch_deepseek_mode';
  } else if (!isQuestion && /\b(volta|voltar|muda|mudar|ativa|ativar|modo|restaura|restaurar)\b.*\b(auto|autom[aá]tico|gemini)\b/.test(lower)) {
    intent = 'switch_auto_mode';
  } else if (/\b(pausa|pause|para tudo|segura|stop)\b/.test(lower)) {
    intent = 'pause_studio';
  } else if (/\b(retoma|resume|continua|volta|despausa)\b/.test(lower)) {
    intent = 'resume_studio';
  } else if (/\b(destrava|destravar|desbloqueia|desbloquear|libera|liberar|reseta|resetar)\b/.test(lower) && (dept !== 'none' || /\b(todos|tudo|geral|ag[eê]ncia|departamentos?)\b/.test(lower))) {
    intent = 'unblock_department';
  } else if (/\b(planeja|planejar|cria plano|gerar tarefas|gera tarefas|novas tarefas)\b/.test(lower) && /\b(sprint|milestone|pr[oó]ximas|backlog|ag[eê]ncia|plano|tarefas)\b/.test(lower)) {
    intent = 'plan_sprint';
  } else if (/\b(roda|rodar|executa|executar|dispara|disparar|inicia|iniciar|aciona|acionar)\b.*\b(cronos|ciclo|ag[eê]ncia)\b/.test(lower)) {
    intent = 'run_cronos';
  } else if (/\b(status|como t[aá]|como anda|como est[aá]|quero saber|resumo|relat[oó]rio|quem t[aá]|novidades)\b/.test(lower)) {
    intent = 'status_report';
  } else if (/\b(despach|solta|roda|dispara|destrava).*(backlog|fila|tarefa|pronta)/i.test(lower)) {
    intent = 'dispatch_backlog';
  } else if (targetId?.startsWith('SHW-') || /\bshowcase\b/.test(lower)) {
    intent = /\b(ajuste|altera|muda|reduz|aumenta|corrige|rejeit)\b/.test(lower)
      ? 'request_showcase_changes'
      : 'approve_showcase';
  } else if (isTaskId && /\b(aprova|aprovar|aceita|aceitar)\b/.test(lower)) {
    intent = 'approve_task';
  } else if (targetId?.startsWith('INB-') || /\b(aprova|rejeita|recusa|aceita|responde)\b/.test(lower)) {
    if (/\b(rejeit|recus|nega|cancela)\b/.test(lower)) {
      intent = 'reject_inbox';
    } else if (/\b(responde|op[cç][aã]o)\b/.test(lower)) {
      intent = 'answer_inbox';
    } else if (/\b(ajuste|mas |por[eé]m |reduz|muda)\b/.test(lower) && input.pendingShowcases.length > 0 && input.openInbox.length === 0) {
      intent = 'request_showcase_changes';
    } else if (input.openInbox.length > 0 || targetId?.startsWith('INB-')) {
      intent = 'approve_inbox';
    } else if (input.pendingShowcases.length > 0) {
      intent = 'approve_showcase';
    }
  } else if (
    !isQuestion &&
    (/\b(cria|criar|nova tarefa|adiciona tarefa|implementa|implementar)\b/.test(lower) ||
      /(?<!n[aã]o\s)\bquero que\b/.test(lower) ||
      /\bfaz\s+(?:uma?\s+)?(?:tarefa|ajuste|corre[cç][aã]o|feature)\b/.test(lower))
  ) {
    intent = 'create_task';
  } else if (dept !== 'none' && !isQuestion) {
    intent = 'ask_department';
  }

  // Fill single open inbox/showcase ID if user didn't specify one explicitly
  let resolvedTarget = targetId;
  if (!resolvedTarget) {
    if (
      (intent === 'approve_inbox' || intent === 'reject_inbox' || intent === 'answer_inbox') &&
      input.openInbox.length === 1
    ) {
      resolvedTarget = input.openInbox[0]!.id;
    } else if (
      (intent === 'approve_showcase' || intent === 'request_showcase_changes') &&
      input.pendingShowcases.length === 1
    ) {
      resolvedTarget = input.pendingShowcases[0]!.id;
    }
  }

  return {
    intent,
    departmentId: dept,
    targetId: resolvedTarget,
    isRedLight,
    needsGenerativeParser: text.length > 180 || (text.includes(' e ') && intent === 'create_task'),
    confidence: intent === 'unknown' ? 0.3 : 0.78,
    source: 'fallback',
  };
}

/**
 * Classifies natural-language messages/voice transcripts sent by the Director on mobile
 * into typed studio actions using Jev System One.
 */
export async function classifyDirectorMessage(
  client: JevClient,
  input: DirectorMessageInput,
): Promise<DirectorMessageClassification> {
  const regexTarget = extractTargetId(input.text);

  if (!client.isConfigured()) {
    client.recordFallback('TYPESAFE_API_KEY ausente (classifyDirectorMessage)');
    return fallbackClassifyDirectorMessage(input);
  }

  const inboxSummary =
    input.openInbox.map((i) => `${i.id} (${i.departmentId}): ${i.title}`).join('\n') || '(none)';
  const showcaseSummary =
    input.pendingShowcases.map((s) => `${s.id} (${s.departmentId}): ${s.title}`).join('\n') ||
    '(none)';

  const state = [
    `Director message from phone: "${input.text}"`,
    '',
    'Open Inbox Items:',
    inboxSummary,
    '',
    'Pending Showcases:',
    showcaseSummary,
  ].join('\n');

  try {
    const res = await client.systemOne({
      state,
      questions: {
        intent: choice<DirectorIntent>(
          'Classify the primary action requested by the Game Director for the FepoRag studio.',
          {
            approve_inbox: 'Approving an open question, approval request, or self-improvement in the Director Inbox.',
            reject_inbox: 'Rejecting or denying an open Inbox item.',
            answer_inbox: 'Providing a custom answer or option selection for an open Inbox question.',
            approve_showcase: 'Approving a pending Showcase deliverable.',
            request_showcase_changes: 'Asking for edits, balance tweaks, or fixes on a pending Showcase.',
            approve_task: 'Approving a specific task ID (TSK-*, M*-*, AUT-*, FIX-*) that is in review.',
            create_task: 'Requesting a new feature, asset, bugfix, or Kanban task to be created.',
            dispatch_backlog: 'Telling the agency/Cronos to start or dispatch ready backlog tasks.',
            run_cronos: 'Running an immediate Cronos dispatch/review cycle right now.',
            plan_sprint: 'Asking Orion/Cronos to plan new incremental sprint tasks.',
            unblock_department: 'Unblocking or resetting a stuck/working department or all departments back to idle.',
            switch_deepseek_mode: 'Switching the entire agency to 100% free local DeepSeek mode.',
            switch_auto_mode: 'Switching the agency back to auto mode (Gemini first, auto-fallback to free DeepSeek).',
            show_menu: 'Opening the Telegram Director control menu/panel.',
            status_report: 'Asking what the agents are doing or requesting a studio status update.',
            pause_studio: 'Pausing autonomous agent dispatching.',
            resume_studio: 'Resuming autonomous agent dispatching.',
            ask_department: 'Sending a direct directive or message to a specific department.',
            unknown: 'Greeting, question about models/agents, off-topic remark, or unclear request.',
          },
        ),
        department: choice<StudioDepartmentId | 'none'>(
          'Which FepoRag studio department is most relevant to this message?',
          {
            'tech-lead': 'Orion — architecture, monorepo, shared Zod contracts, coordination.',
            'core-engineer': 'Kael — 20Hz simulation engine, combat, movement, transport.',
            'art-tech': 'Lyra — Three.js HD-2D scenes, lighting, VFX, camera, shaders.',
            'pixel-artist': 'Milo — pixel art sprites, character/monster sheets, atlas, props.',
            'ui-designer': 'Vega — MMORPG HUD, menus, IndexedDB save.',
            'audio-designer': 'Bardo — procedural Web Audio music themes and elemental SFX.',
            'game-designer': 'Soren — lore, classes, spells, monsters, seals, balancing.',
            'item-designer': 'Kira — item design, lore-linked equipment/consumables/reagents, alchemy recipes, and pixel-art item icons.',
            'world-builder': 'Atlas — maps, portals, spawns, NPCs, quests, dialogues.',
            'qa-engineer': 'Nora — automated tests, schema validation, hygiene checks.',
            'ops-watcher': 'Cronos — backlog flow, scheduling, stalled tasks.',
            'repo-auditor': 'Aegis — repo audit, zero-waste cleanup, token/JEV optimization.',
            'ux-reviewer': 'Iris — UI/UX review, contrast, HD-2D visual polish.',
            playtester: 'Ronan — active playtesting, bug hunting, hitboxes, map expansion, and Ragnarok-style gameplay feedback (runs on local Qwen3).',
            none: 'No specific department implied.',
          },
        ),
        red_light: noul(
          'Does this command involve a high-risk Red Light action (merging/closing milestone to main, altering core prospectus docs/01-07, deleting/archiving agents, or destructive git/file operations)?',
          {
            true: 'High-impact irreversible or red-light action requiring extra confirmation PIN.',
            false: 'Normal approval, task creation, status check, or creative feedback.',
          },
        ),
        complex_instruction: noul(
          'Does this message contain multiple distinct actions or complex parameters that require a generative LLM to decompose?',
          {
            true: 'Contains multiple chained commands or detailed specs.',
            false: 'Single straightforward decision or directive.',
          },
        ),
      },
    });

    const intent = res.answers.intent.choice;
    let targetId = regexTarget;
    if (!targetId) {
      if (
        (intent === 'approve_inbox' || intent === 'reject_inbox' || intent === 'answer_inbox') &&
        input.openInbox.length === 1
      ) {
        targetId = input.openInbox[0]!.id;
      } else if (
        (intent === 'approve_showcase' || intent === 'request_showcase_changes') &&
        input.pendingShowcases.length === 1
      ) {
        targetId = input.pendingShowcases[0]!.id;
      }
    }

    return {
      intent,
      departmentId: res.answers.department.choice,
      targetId,
      isRedLight: res.answers.red_light.noul >= 0.65,
      needsGenerativeParser: res.answers.complex_instruction.noul >= 0.7,
      confidence: res.answers.intent.confidence,
      source: 'jev',
    };
  } catch (err) {
    client.recordFallback(err instanceof Error ? err.message : String(err));
    return fallbackClassifyDirectorMessage(input);
  }
}

function fallbackEvaluateProgressReport(
  input: ProgressReportGateInput,
): ProgressReportGateDecision {
  const hasHighSignal = input.events.some(
    (e) =>
      e.kind === 'task_review' ||
      e.kind === 'task_done' ||
      e.kind === 'department_stalled' ||
      e.kind === 'milestone_progress',
  );
  if (hasHighSignal) {
    const hasAlert = input.events.some((e) => e.kind === 'department_stalled');
    return {
      shouldReport: true,
      usefulnessScore: hasAlert ? 2.8 : 2.3,
      urgency: hasAlert ? 'high' : 'normal',
      source: 'fallback',
      reason: hasAlert
        ? 'Alerta de possível travamento relevante para o Diretor.'
        : 'Entrega em revisão/concluída relevante para relatório do CTO.',
    };
  }

  // Batch minor start/dispatch events so the phone isn't spammed every minute
  const worthBatching = input.events.length >= 2 || input.minutesSinceLastReport >= 15;
  return {
    shouldReport: worthBatching,
    usefulnessScore: worthBatching ? 1.7 : 0.8,
    urgency: 'low',
    source: 'fallback',
    reason: worthBatching
      ? 'Lote de progressos acumulado atingiu janela útil de relatório.'
      : 'Mudanças menores aguardando acumular para não gerar spam.',
  };
}

/**
 * Decides whether recent studio progress events are genuinely useful to report to the Director
 * on Telegram right now (CTO relevance filter powered by Jev System One).
 */
export async function evaluateProgressWorthReporting(
  client: JevClient,
  input: ProgressReportGateInput,
): Promise<ProgressReportGateDecision> {
  if (input.events.length === 0) {
    return {
      shouldReport: false,
      usefulnessScore: 0,
      urgency: 'low',
      source: 'deterministic',
      reason: 'Nenhum evento novo de progresso.',
    };
  }

  // Deterministic high-signal triggers ($0): stalled agent or full milestone completion
  const hasStall = input.events.some((e) => e.kind === 'department_stalled');
  const milestoneComplete =
    input.totalTasksCount > 0 && input.completedOrReviewTasksCount >= input.totalTasksCount;
  if (hasStall || milestoneComplete) {
    return {
      shouldReport: true,
      usefulnessScore: 3,
      urgency: 'high',
      source: 'deterministic',
      reason: hasStall
        ? 'Agente travado detectado — reporte imediato do CTO.'
        : 'Todas as tarefas da Milestone chegaram em review/done!',
    };
  }

  if (!client.isConfigured()) {
    client.recordFallback('TYPESAFE_API_KEY ausente (evaluateProgressWorthReporting)');
    return fallbackEvaluateProgressReport(input);
  }

  const eventLines = input.events.map(
    (e) => `- [${e.kind}] ${e.departmentId}${e.taskId ? ` (${e.taskId})` : ''}: ${e.title}${e.detail ? ` — ${e.detail}` : ''}`,
  );

  const state = [
    `Milestone: ${input.milestone}`,
    `Progress: ${input.completedOrReviewTasksCount}/${input.totalTasksCount} tasks in review/done | ${input.activeDepartmentsCount} active departments`,
    `Minutes since last CTO report sent to Director: ${Math.round(input.minutesSinceLastReport)}`,
    '',
    'New Progress Events:',
    ...eventLines,
  ].join('\n');

  try {
    const res = await client.systemOne({
      state,
      questions: {
        worth_reporting: noul(
          'As CTO of a game studio, is this batch of progress updates genuinely useful and meaningful to report to the Game Director on Telegram right now without being spammy?',
          {
            true: 'Meaningful game progress (deliverable ready for review, milestone jump, multiple tasks advancing, or blocker).',
            false: 'Too trivial or too soon after last report; better to wait and batch more progress.',
          },
        ),
        usefulness: score('Rate the executive usefulness of notifying the Game Director now.', [
          'Noise: internal micro-step, do not ping',
          'Minor: small update, hold for batching',
          'Useful: concrete feature/content progress worth a concise CTO summary',
          'Major: milestone delivery, blocker, or major game capability unlocked',
        ]),
      },
    });

    const pWorth = res.answers.worth_reporting.noul;
    const usefulness = res.answers.usefulness.score;
    const shouldReport = pWorth >= 0.62 || usefulness >= 1.8;
    const urgency: 'low' | 'normal' | 'high' =
      usefulness >= 2.5 ? 'high' : shouldReport ? 'normal' : 'low';

    return {
      shouldReport,
      usefulnessScore: usefulness,
      urgency,
      source: 'jev',
      reason: `Jev CTO gate: worth=${pWorth.toFixed(2)}, utilidade=${usefulness.toFixed(2)}/3.`,
    };
  } catch (err) {
    client.recordFallback(err instanceof Error ? err.message : String(err));
    return fallbackEvaluateProgressReport(input);
  }
}

export interface CodeReviewInput {
  departmentId: StudioDepartmentId;
  ownedPaths: string[];
  restrictedPaths: string[];
  touchedPaths: string[];
  summary: string;
  diffExcerpt?: string;
}

export interface CodeReviewDecision {
  verdict: 'approve' | 'request_changes' | 'escalate_director';
  trafficLight: TrafficLightDecision;
  deadCodeRisk: number;
  architectureDriftRisk: number;
  recommendedReviewer: 'repo-auditor' | 'ux-reviewer' | 'tech-lead';
  findings: string[];
  source: DecisionSource;
  reason: string;
}

/**
 * Evaluates a code/content diff for code review & QA gating using Jev System One
 * (traffic-light ownership + dead-code risk + architectural drift), falling back deterministically.
 */
export async function reviewCodeChanges(
  client: JevClient,
  input: CodeReviewInput,
): Promise<CodeReviewDecision> {
  const trafficLight = await evaluateTrafficLight(client, {
    departmentId: input.departmentId,
    ownedPaths: input.ownedPaths,
    restrictedPaths: input.restrictedPaths,
    touchedPaths: input.touchedPaths,
    summary: input.summary,
    diffExcerpt: input.diffExcerpt,
  });

  const recommendedReviewer: 'repo-auditor' | 'ux-reviewer' | 'tech-lead' =
    input.departmentId === 'ui-designer' || input.departmentId === 'art-tech'
      ? 'ux-reviewer'
      : trafficLight.light === 'red'
        ? 'tech-lead'
        : 'repo-auditor';

  const findings: string[] = [...trafficLight.violations];
  const diff = input.diffExcerpt ?? '';
  const hasUnusedMarkers = /\b(TODO_REMOVE|FIXME_DEAD|console\.log\(|debugger\b)/i.test(diff);
  const domLeakRe = /\b(window\.|document\.|localStorage|from ['"]three['"]|from ['"]react['"])/;
  let touchesCoreWithDom = false;
  if (diff.includes('diff --git ')) {
    const sections = diff.split(/^diff --git /m).slice(1);
    touchesCoreWithDom = sections.some((section) => {
      const firstLine = section.split(/\r?\n/, 1)[0] ?? '';
      if (!firstLine.includes('packages/game-core/') && !firstLine.includes('packages/shared/')) return false;
      const addedLines = section
        .split(/\r?\n/)
        .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
        .join('\n');
      return domLeakRe.test(addedLines);
    });
  } else {
    touchesCoreWithDom =
      input.touchedPaths.some((p) => p.includes('packages/game-core/') || p.includes('packages/shared/')) &&
      domLeakRe.test(diff);
  }

  if (touchesCoreWithDom) {
    findings.push('Possível vazamento de DOM/Three.js/React em pacote puro (shared/game-core).');
  }
  if (hasUnusedMarkers) {
    findings.push('Marcadores temporários/debug (console.log/debugger/TODO_REMOVE) encontrados no diff.');
  }

  if (trafficLight.light === 'red' || touchesCoreWithDom) {
    return {
      verdict: touchesCoreWithDom ? 'request_changes' : 'escalate_director',
      trafficLight,
      deadCodeRisk: hasUnusedMarkers ? 0.75 : 0.15,
      architectureDriftRisk: touchesCoreWithDom ? 0.95 : trafficLight.pillarChangeRisk,
      recommendedReviewer,
      findings,
      source: trafficLight.source,
      reason: touchesCoreWithDom
        ? 'Bloqueado deterministicamente: vazamento de dependência de browser em pacote puro.'
        : trafficLight.reason,
    };
  }

  if (!client.isConfigured() || !diff.trim()) {
    if (!client.isConfigured()) {
      client.recordFallback('TYPESAFE_API_KEY ausente (reviewCodeChanges)');
    }
    const deadCodeRisk = hasUnusedMarkers ? 0.72 : 0.12;
    const verdict = hasUnusedMarkers ? 'request_changes' : 'approve';
    return {
      verdict,
      trafficLight,
      deadCodeRisk,
      architectureDriftRisk: trafficLight.pillarChangeRisk,
      recommendedReviewer,
      findings,
      source: client.isConfigured() ? 'deterministic' : 'fallback',
      reason:
        verdict === 'approve'
          ? 'Diff dentro das fronteiras do cargo e sem sinais de lixo/regressão.'
          : 'Encontrados sinais de código temporário/lixo no diff.',
    };
  }

  const state = [
    `Department: ${input.departmentId}`,
    `Touched files (${input.touchedPaths.length}): ${input.touchedPaths.slice(0, 25).join(', ')}`,
    `Summary: ${input.summary}`,
    '',
    'Diff excerpt:',
    diff.slice(0, 5000),
  ].join('\n');

  try {
    const res = await client.systemOne({
      state,
      questions: {
        dead_code_risk: noul(
          'Does this diff introduce unused artifacts, leftover debug code, dead files, or redundant boilerplate?',
          {
            true: 'Contains unused exports, temp files, dead branches, or debug leftovers.',
            false: 'Clean, minimal, purposeful changes following zero-waste hygiene.',
          },
        ),
        architecture_drift: noul(
          'Does this diff violate clean separation (data-driven JSON content, pure game-core without DOM/Three.js, HUD decoupled from simulation)?',
          {
            true: 'Mixes responsibilities, hardcodes game data, or breaks offline-to-online architecture.',
            false: 'Respects architectural boundaries cleanly.',
          },
        ),
        verdict: choice<'approve' | 'request_changes' | 'escalate_director'>(
          'Select the best automated code-review verdict for this change.',
          {
            approve: 'Clean change ready to move forward.',
            request_changes: 'Needs cleanup, refactor, or boundary fix by the owning department.',
            escalate_director: 'Alters gameplay scope, pillars, or requires Game Director sign-off.',
          },
        ),
      },
    });

    const deadCodeRisk = res.answers.dead_code_risk.noul;
    const architectureDriftRisk = res.answers.architecture_drift.noul;
    if (deadCodeRisk >= 0.65) {
      findings.push(`Jev apontou risco elevado de artefatos/lixo sem uso (${Math.round(deadCodeRisk * 100)}%).`);
    }
    if (architectureDriftRisk >= 0.65) {
      findings.push(`Jev apontou risco de desvio arquitetural (${Math.round(architectureDriftRisk * 100)}%).`);
    }

    const verdict =
      architectureDriftRisk >= 0.75
        ? 'escalate_director'
        : deadCodeRisk >= 0.7
          ? 'request_changes'
          : res.answers.verdict.choice;

    return {
      verdict,
      trafficLight,
      deadCodeRisk,
      architectureDriftRisk,
      recommendedReviewer,
      findings,
      source: 'jev',
      reason: `Jev code review: verdict=${verdict}, lixo=${deadCodeRisk.toFixed(2)}, drift=${architectureDriftRisk.toFixed(2)}.`,
    };
  } catch (err) {
    client.recordFallback(err instanceof Error ? err.message : String(err));
    return {
      verdict: hasUnusedMarkers ? 'request_changes' : 'approve',
      trafficLight,
      deadCodeRisk: hasUnusedMarkers ? 0.72 : 0.15,
      architectureDriftRisk: trafficLight.pillarChangeRisk,
      recommendedReviewer,
      findings,
      source: 'fallback',
      reason: 'Fallback local aplicado após erro na chamada Jev de code review.',
    };
  }
}

export type InboxTriageCategory =
  | 'director_decision'
  | 'executor_infra'
  | 'code_error'
  | 'review_config'
  | 'workflow_handoff'
  | 'stall_recovery';

export interface InboxTriageInput {
  id?: string;
  type: 'question' | 'approval' | 'self-improvement';
  departmentId: StudioDepartmentId;
  title: string;
  summary: string;
  options?: string[];
  proposedIdentityRule?: string | null;
}

export interface InboxTriageDecision {
  route: 'director' | 'agent_remediation';
  ownerDepartmentId: StudioDepartmentId;
  category: InboxTriageCategory;
  shouldCreateTask: boolean;
  source: DecisionSource;
  reason: string;
}

const TRANSIENT_EXECUTOR_RE =
  /Qwen local ocupado|Outro agente local está em execução|Integração ocupada|Tempo limite do agente local|Limite de etapas do agente local|O processo local encerrou antes de finalizar|Ollama indisponível|Ollama HTTP \d+|Codex CLI indisponível/i;

const INFRA_ERROR_RE =
  /Falha ao preparar dependências|npm error|ENOTCACHED|EUSAGE|Worktree preservada|Codex bloqueado/i;

const CODE_ERROR_RE =
  /typecheck|erros de tipo|\bTS\d{4}\b|Conflito na integração|não está disponível para acesso|Não foi possível listar os arquivos|Nenhuma atividade de revisão encontrada|Arquivo fora da área|Caminho inválido|Verificações com falha|O conteúdo mudou após a entrega|Limite de tentativas automáticas/i;

const WORKFLOW_CONFIG_RE =
  /Faltam política técnica|não informou arquivos|Handoff inválido|Handoff com JSON inválido|skill.+ausente/i;

const DIRECTOR_SIGNAL_RE =
  /\b(lore|nome|nomes|casa|casas|classe|classes|estétic|estetic|direção de arte|paleta|estilo visual|escopo|pilar|pilares|milestone|prioridade|criativ|game feel|equilíbrio|preferência|aprova|decisão do diretor|estratég)\b/i;

/**
 * Infers the studio department best suited to proactively fix a technical/operational issue.
 */
export function inferTechnicalOwner(
  text: string,
  fallbackDepartment: StudioDepartmentId = 'tech-lead',
): StudioDepartmentId {
  const normalized = text.replace(/\\/g, '/').toLowerCase();

  if (
    /apps\/client\/src\/sprites\/items\/|apps\/client\/assets\/items\/|packages\/content\/items\.json/.test(
      normalized,
    )
  ) {
    return 'item-designer';
  }
  if (
    /(?:apps\/client\/)?src\/sprites\/|apps\/client\/assets\/|tools\/art\//.test(
      normalized,
    )
  ) {
    return 'pixel-artist';
  }
  if (/(?:apps\/client\/)?src\/renderer\//.test(normalized)) {
    return 'art-tech';
  }
  if (/(?:apps\/client\/)?src\/audio\/|audio-manager/.test(normalized)) {
    return 'audio-designer';
  }
  if (
    /(?:apps\/client\/)?src\/ui\/|hudoverlay|hud\.css|(?:apps\/client\/)?src\/storage\//.test(
      normalized,
    )
  ) {
    return 'ui-designer';
  }
  if (/packages\/content\/(?:maps|npcs|quests|dialogues)\.json/.test(normalized)) {
    return 'world-builder';
  }
  if (/packages\/content\//.test(normalized)) {
    return 'game-designer';
  }
  if (/packages\/game-core\//.test(normalized)) {
    return 'core-engineer';
  }
  if (/tools\/playtest\/|docs\/playtests\//.test(normalized)) {
    return 'playtester';
  }
  if (/(^|[^a-z0-9_])tests\/|tools\/qa\//.test(normalized)) {
    return 'qa-engineer';
  }
  if (/docs\/reviews\//.test(normalized)) {
    return /\b(ux|ui|visual|beleza|contraste|hud|ragnarok)\b/.test(normalized)
      ? 'ux-reviewer'
      : 'repo-auditor';
  }
  if (
    /packages\/shared\/|package\.json|package-lock\.json|tsconfig|studio\/board\/|worktree|\bnpm\s|enotcached|eusage|\bskills?\b|\bhandoff\b|política técnica/.test(
      normalized,
    )
  ) {
    return 'tech-lead';
  }

  return fallbackDepartment;
}

/**
 * Decides whether an Inbox item genuinely requires interrupting the human Game Director
 * or should be routed proactively to the responsible studio agent for remediation.
 */
export async function triageDirectorInboxItem(
  client: JevClient,
  input: InboxTriageInput,
): Promise<InboxTriageDecision> {
  if (input.type === 'approval' || input.type === 'self-improvement') {
    return {
      route: 'director',
      ownerDepartmentId: input.departmentId,
      category: 'director_decision',
      shouldCreateTask: false,
      source: 'deterministic',
      reason: `Item do tipo ${input.type} exige aprovação explícita do Diretor.`,
    };
  }

  const title = input.title.trim();
  const summary = input.summary.trim();
  const blob = `${title}\n${summary}`;

  if (/^\[Autonomia\]\s*Decisão do Diretor/i.test(title)) {
    return {
      route: 'director',
      ownerDepartmentId: input.departmentId,
      category: 'director_decision',
      shouldCreateTask: false,
      source: 'deterministic',
      reason: 'Pergunta estratégica explícita escalada para o Diretor.',
    };
  }

  const prefixMatch = title.match(/^\[(Executor|Cronos|Skills|Handoff|Autonomia)\]/i);
  if (prefixMatch) {
    const tag = prefixMatch[1]!.toLowerCase();
    const isTransient = TRANSIENT_EXECUTOR_RE.test(blob);
    const isStall = tag === 'cronos';
    const isWorkflow = tag === 'skills' || tag === 'handoff';
    const ownerDepartmentId = inferTechnicalOwner(
      blob,
      isStall ? 'ops-watcher' : 'tech-lead',
    );
    return {
      route: 'agent_remediation',
      ownerDepartmentId,
      category: isStall
        ? 'stall_recovery'
        : isWorkflow
          ? 'workflow_handoff'
          : isTransient || INFRA_ERROR_RE.test(blob)
            ? 'executor_infra'
            : 'code_error',
      shouldCreateTask: !isTransient,
      source: 'deterministic',
      reason: `Prefixo operacional [${prefixMatch[1]}] roteado proativamente para ${ownerDepartmentId}.`,
    };
  }

  if (/^\[Revisão\]/i.test(title)) {
    if (
      /Faltam política técnica|não informou arquivos|Verificações com falha|O conteúdo mudou após a entrega|Limite de tentativas automáticas/i.test(
        summary,
      )
    ) {
      const ownerDepartmentId = inferTechnicalOwner(summary, 'tech-lead');
      return {
        route: 'agent_remediation',
        ownerDepartmentId,
        category: /Faltam política técnica|não informou arquivos/i.test(summary)
          ? 'review_config'
          : 'code_error',
        shouldCreateTask: true,
        source: 'deterministic',
        reason: `Pendência técnica de revisão roteada proativamente para ${ownerDepartmentId}.`,
      };
    }
    return {
      route: 'director',
      ownerDepartmentId: input.departmentId,
      category: 'director_decision',
      shouldCreateTask: false,
      source: 'deterministic',
      reason: 'Revisão requer decisão criativa ou estratégica do Diretor.',
    };
  }

  if (TRANSIENT_EXECUTOR_RE.test(blob)) {
    return {
      route: 'agent_remediation',
      ownerDepartmentId: 'tech-lead',
      category: 'executor_infra',
      shouldCreateTask: false,
      source: 'deterministic',
      reason: 'Falha transitória de executor/ambiente tratada sem acionar o Diretor.',
    };
  }

  if (INFRA_ERROR_RE.test(blob) || CODE_ERROR_RE.test(blob) || WORKFLOW_CONFIG_RE.test(blob)) {
    const ownerDepartmentId = inferTechnicalOwner(blob, 'tech-lead');
    const category: InboxTriageCategory = WORKFLOW_CONFIG_RE.test(blob)
      ? /Faltam política técnica|não informou arquivos/i.test(blob)
        ? 'review_config'
        : 'workflow_handoff'
      : INFRA_ERROR_RE.test(blob)
        ? 'executor_infra'
        : 'code_error';
    return {
      route: 'agent_remediation',
      ownerDepartmentId,
      category,
      shouldCreateTask: true,
      source: 'deterministic',
      reason: `Erro técnico/operacional detectado e encaminhado para ${ownerDepartmentId}.`,
    };
  }

  if (DIRECTOR_SIGNAL_RE.test(blob)) {
    return {
      route: 'director',
      ownerDepartmentId: input.departmentId,
      category: 'director_decision',
      shouldCreateTask: false,
      source: 'deterministic',
      reason: 'Pergunta criativa/estratégica relevante para o Diretor.',
    };
  }

  if (!client.isConfigured()) {
    client.recordFallback('TYPESAFE_API_KEY ausente (triageDirectorInboxItem)');
    return {
      route: 'director',
      ownerDepartmentId: input.departmentId,
      category: 'director_decision',
      shouldCreateTask: false,
      source: 'fallback',
      reason: 'Sem erro operacional detectado; mantido para o Diretor por segurança.',
    };
  }

  const state = [
    `Item ID: ${input.id ?? 'new'}`,
    `Type: ${input.type}`,
    `Source Department: ${input.departmentId}`,
    `Title: ${title}`,
    `Summary: ${summary.slice(0, 1800)}`,
  ].join('\n');

  try {
    const res = await client.systemOne({
      state,
      questions: {
        needs_director: noul(
          'Does this genuinely require the human Game Director to decide right now?',
          {
            true: 'Creative, aesthetic, lore, scope, pillar, milestone, or product decision that only the human Game Director can decide.',
            false:
              'Bug, build/typecheck error, test failure, missing dir/doc, merge conflict, or infra/executor issue an engineering agent can fix proactively.',
          },
        ),
        owner: choice<StudioDepartmentId>(
          'If an engineering/studio agent should handle this proactively, which department owns the fix?',
          {
            'tech-lead': 'Orion — architecture, npm/deps, worktrees, shared contracts, studio/board, review policy.',
            'core-engineer': 'Kael — packages/game-core simulation, combat, movement.',
            'art-tech': 'Lyra — renderer, lighting, shaders, HD-2D atmosphere.',
            'pixel-artist': 'Milo — sprites, pixel-art atlas, assets, tools/art.',
            'ui-designer': 'Vega — HUD, HudOverlay.tsx, hud.css, IndexedDB storage.',
            'audio-designer': 'Bardo — procedural Web Audio music and SFX.',
            'game-designer': 'Soren — classes, spells, monsters, seals, balance.',
            'item-designer': 'Kira — packages/content/items.json, alchemy recipes, and pixel-art item icons.',
            'world-builder': 'Atlas — maps.json, portals, NPCs, quests, dialogues.',
            'qa-engineer': 'Nora — tests, tools/qa, validation pipeline.',
            'ops-watcher': 'Cronos — backlog flow, stalled tasks, scheduling.',
            'repo-auditor': 'Aegis — repo hygiene, docs/reviews audit.',
            'ux-reviewer': 'Iris — UI/UX review, visual polish, contrast.',
            playtester: 'Ronan — playtest tools and docs/playtests reports.',
          },
        ),
      },
    });

    const pDir = res.answers.needs_director.noul;
    const ownerDepartmentId = res.answers.owner.choice;
    if (pDir < 0.55) {
      return {
        route: 'agent_remediation',
        ownerDepartmentId,
        category: 'code_error',
        shouldCreateTask: true,
        source: 'jev',
        reason: `Jev triou para correção proativa por ${ownerDepartmentId} (needs_director=${pDir.toFixed(2)}).`,
      };
    }

    return {
      route: 'director',
      ownerDepartmentId: input.departmentId,
      category: 'director_decision',
      shouldCreateTask: false,
      source: 'jev',
      reason: `Jev confirmou relevância para o Diretor (needs_director=${pDir.toFixed(2)}).`,
    };
  } catch (err) {
    client.recordFallback(err instanceof Error ? err.message : String(err));
    return {
      route: 'director',
      ownerDepartmentId: input.departmentId,
      category: 'director_decision',
      shouldCreateTask: false,
      source: 'fallback',
      reason: 'Falha ao consultar Jev; mantido para o Diretor por precaução.',
    };
  }
}

export interface SprintDepartmentSnapshot {
  departmentId: StudioDepartmentId;
  agentName: string;
  activeTasks: number;
  reviewTasks: number;
  doneTasks: number;
  backlogTasks: number;
  retrospectiveExcerpt: string;
}

export interface SprintImprovementInput {
  milestone: string;
  departments: SprintDepartmentSnapshot[];
  readyBacklogTaskIds: string[];
  stalledTaskIds: string[];
}

export interface IdentityPromotionCandidate {
  departmentId: StudioDepartmentId;
  agentName: string;
  suggestedRule: string;
  confidence: number;
}

export interface SprintImprovementReport {
  auditedAt: string;
  milestone: string;
  healthScore: number;
  source: DecisionSource;
  idleDepartments: StudioDepartmentId[];
  overloadedDepartments: StudioDepartmentId[];
  identityCandidates: IdentityPromotionCandidate[];
  nextActions: string[];
  summary: string;
}

function extractLessonLines(retroMarkdown: string): string[] {
  const lessons: string[] = [];
  for (const line of retroMarkdown.split(/\r?\n/)) {
    const match = line.match(
      /^\s*-\s*\*\*(?:Li[cç][aã]o(?:\s+aplicada)?|Ponto de aten[cç][aã]o|Primeira diretriz incorporada):\*\*\s*(.+)$/i,
    );
    if (match?.[1]) {
      const cleaned = match[1].trim();
      if (cleaned.length >= 16) lessons.push(cleaned);
    }
  }
  return lessons;
}

/**
 * Evaluates Sprint health, agent utilization (Zero-Waste lifecycle), and retrospective lessons
 * eligible for promotion into permanent IDENTITY.md rules via Jev System One.
 */
export async function evaluateSprintImprovements(
  client: JevClient,
  input: SprintImprovementInput,
): Promise<SprintImprovementReport> {
  const auditedAt = new Date().toISOString();
  const idleDepartments: StudioDepartmentId[] = [];
  const overloadedDepartments: StudioDepartmentId[] = [];
  const rawCandidates: Array<{ dept: SprintDepartmentSnapshot; lesson: string }> = [];

  for (const dept of input.departments) {
    const totalOwned = dept.activeTasks + dept.reviewTasks + dept.doneTasks + dept.backlogTasks;
    const isWatcher =
      dept.departmentId === 'ops-watcher' ||
      dept.departmentId === 'repo-auditor' ||
      dept.departmentId === 'ux-reviewer' ||
      dept.departmentId === 'playtester';
    if (totalOwned === 0 && !isWatcher) {
      idleDepartments.push(dept.departmentId);
    }
    if (dept.activeTasks + dept.backlogTasks >= 3) {
      overloadedDepartments.push(dept.departmentId);
    }
    const lessons = extractLessonLines(dept.retrospectiveExcerpt);
    for (const lesson of lessons.slice(-2)) {
      rawCandidates.push({ dept, lesson });
    }
  }

  const nextActions: string[] = [];
  if (input.stalledTaskIds.length > 0) {
    nextActions.push(`Destravar via Agente Pai/Cronos: ${input.stalledTaskIds.join(', ')}.`);
  }
  if (input.readyBacklogTaskIds.length > 0) {
    nextActions.push(`Disparar em paralelo tarefas desbloqueadas: ${input.readyBacklogTaskIds.join(', ')}.`);
  }
  const reviewCount = input.departments.reduce((acc, d) => acc + d.reviewTasks, 0);
  if (reviewCount > 0) {
    nextActions.push(`Rodar auditoria Aegis/Iris ou aprovação do Diretor nas ${reviewCount} tarefa(s) em review.`);
  }
  if (idleDepartments.length > 0) {
    nextActions.push(`Avaliar utilidade/alocação dos cargos ociosos: ${idleDepartments.join(', ')}.`);
  }

  let source: DecisionSource = 'deterministic';
  let healthScore = Math.max(
    1,
    Math.min(
      3,
      2.6 - input.stalledTaskIds.length * 0.6 - overloadedDepartments.length * 0.25 + (reviewCount > 0 ? 0.2 : 0),
    ),
  );
  const identityCandidates: IdentityPromotionCandidate[] = [];

  if (client.isConfigured() && rawCandidates.length > 0) {
    const slice = rawCandidates.slice(0, 6);
    const questions: Record<string, ReturnType<typeof noul> | ReturnType<typeof score>> = {
      sprint_health: score('Rate the overall operational health of this game studio sprint (0-3).', [
        'Blocked: major stalls or broken pipeline',
        'Strained: notable bottlenecks or unreviewed backlog piling up',
        'Healthy: steady parallel progress with clear next steps',
        'Peak: crisp flow, zero stalls, strong deliverables',
      ]),
    };
    const stateLines = [
      `Milestone: ${input.milestone}`,
      `Ready backlog: ${input.readyBacklogTaskIds.join(', ') || 'none'}`,
      `Stalled tasks: ${input.stalledTaskIds.join(', ') || 'none'}`,
      `Tasks in review: ${reviewCount}`,
      '',
      'Retrospective lessons to evaluate for permanent IDENTITY.md promotion:',
    ];
    slice.forEach((c, idx) => {
      stateLines.push(`[L${idx}] (${c.dept.departmentId} / ${c.dept.agentName}): ${c.lesson}`);
      questions[`promote_${idx}`] = noul(
        `Should lesson [L${idx}] from ${c.dept.agentName} be promoted into a permanent rule in their IDENTITY.md?`,
        {
          true: 'Durable, reusable engineering/design rule that prevents recurring mistakes.',
          false: 'One-off milestone note; keep only in MEMORY.md/RETROSPECTIVES.md.',
        },
      );
    });

    try {
      const res = await client.systemOne({
        state: stateLines.join('\n'),
        questions,
      });
      source = 'jev';
      const healthAns = res.answers.sprint_health;
      if (healthAns && healthAns.type === 'score') {
        healthScore = healthAns.score;
      }
      slice.forEach((c, idx) => {
        const ans = res.answers[`promote_${idx}`];
        if (ans && ans.type === 'noul' && ans.noul >= 0.62) {
          identityCandidates.push({
            departmentId: c.dept.departmentId,
            agentName: c.dept.agentName,
            suggestedRule: c.lesson,
            confidence: Number(ans.noul.toFixed(2)),
          });
        }
      });
    } catch (err) {
      client.recordFallback(err instanceof Error ? err.message : String(err));
      source = 'fallback';
    }
  }

  if (identityCandidates.length === 0 && rawCandidates.length > 0 && source !== 'jev') {
    if (!client.isConfigured()) {
      client.recordFallback('TYPESAFE_API_KEY ausente (evaluateSprintImprovements)');
      source = 'fallback';
    }
    for (const c of rawCandidates) {
      if (/\b(sempre|nunca|garantir|padronizar|validar|testar)\b/i.test(c.lesson)) {
        identityCandidates.push({
          departmentId: c.dept.departmentId,
          agentName: c.dept.agentName,
          suggestedRule: c.lesson,
          confidence: 0.72,
        });
      }
    }
  }

  const topCandidates = identityCandidates.slice(0, 4);
  const summary = [
    `Jev Sprint Review (${source}): saúde ${healthScore.toFixed(1)}/3`,
    `${topCandidates.length} lição(ões) candidata(s) a regra em IDENTITY.md`,
    `${input.readyBacklogTaskIds.length} pronta(s) no backlog`,
    `${input.stalledTaskIds.length} travada(s)`,
    idleDepartments.length > 0 ? `ociosos: ${idleDepartments.join(', ')}` : 'zero cargos ociosos',
  ].join(' · ');

  return {
    auditedAt,
    milestone: input.milestone,
    healthScore: Number(healthScore.toFixed(2)),
    source,
    idleDepartments,
    overloadedDepartments,
    identityCandidates: topCandidates,
    nextActions,
    summary,
  };
}
