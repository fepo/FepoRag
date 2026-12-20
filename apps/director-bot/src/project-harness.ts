import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createGameLinkService,
  type GameLinkService,
  type GameLinkStatus,
} from './game-link.js';
import { DEFAULT_DEEPSEEK_MODEL, isDeepSeekReasoningModel } from './runtime-config.js';

type ToolCall = {
  function?: {
    name?: unknown;
    arguments?: unknown;
  };
};

type HarnessMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
};

export interface ProjectHarnessExtraTool {
  schema: {
    type: 'function';
    function: {
      name: string;
      description: string;
      parameters: Record<string, unknown>;
    };
  };
  run: (args: Record<string, unknown>, question: string) => Promise<string>;
}

export interface ProjectHarnessOptions {
  repoRoot: string;
  extraContext?: string;
  extraTools?: ProjectHarnessExtraTool[];
  model?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  maxSteps?: number;
  timeoutMs?: number;
  numCtx?: number;
  gameLink?: GameLinkService;
  now?: () => Date;
}

const DEFAULT_MODEL = DEFAULT_DEEPSEEK_MODEL;
const DEFAULT_NUM_CTX = 16384;
const MAX_STEPS = 6;
const TOTAL_TIMEOUT_MS = 600_000;
const REQUEST_TIMEOUT_MS = 240_000;
const MAX_EXTRA_CONTEXT_CHARS = 6000;
const DEFAULT_READ_LINES = 140;
const MAX_READ_LINES = 220;
const MAX_READ_CHARS = 11000;
const MAX_SEARCH_MATCHES = 24;
const MAX_SEARCH_FILE_BYTES = 1_500_000;
const MAX_MESSAGE_CHARS = 34_000;

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'tmp',
  'temp',
]);
const ROOT_DIRS = new Set(['apps', 'docs', 'packages', 'studio', 'tools', 'tests']);
const ROOT_FILES = new Set([
  'readme.md',
  'agents.md',
  'task.md',
  'package.json',
  'tsconfig.base.json',
]);
const TEXT_FILE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|jsx|json|jsonc|md|mdx|css|html|svg|txt|yml|yaml|toml|ps1|cs|sh|sql)$/i;

const HARNESS_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'game_status',
      description:
        'Retorna a URL local do jogo FepoRag e se o servidor está no ar agora. Use antes de responder qualquer pergunta sobre link, URL, porta ou como jogar localmente.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_text',
      description:
        'Busca texto literal (sem diferenciar maiúsculas) nos arquivos de texto do projeto. Retorna caminho:linha: trecho. Use termos curtos.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Texto literal a procurar, com pelo menos 2 caracteres.' },
          path: { type: 'string', description: 'Pasta ou arquivo relativo ao projeto. Opcional; padrão: raiz do projeto.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Lê um arquivo de texto do projeto por faixa de linhas (até 220 linhas por chamada). Use caminho relativo ao projeto.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Caminho relativo do arquivo, por exemplo docs/06-arquitetura-tecnica.md.' },
          startLine: { type: 'number', description: 'Linha inicial (base 1). Opcional.' },
          endLine: { type: 'number', description: 'Linha final inclusiva. Opcional.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'Lista arquivos de texto do projeto dentro de uma pasta relativa.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Pasta relativa ao projeto. Opcional; padrão: raiz.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'start_game_server',
      description:
        'Sobe o servidor de desenvolvimento do jogo (npm run dev) no PC e retorna a URL quando fica online. Use SOMENTE quando o Diretor pedir explicitamente para iniciar, abrir ou subir o jogo. Nunca use para responder apenas qual é o link.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTextProjectFile(relativePath: string): boolean {
  const lower = relativePath.toLowerCase();
  const name = lower.split('/').at(-1) ?? '';
  if (name === 'package-lock.json' || name.endsWith('.min.js') || name.endsWith('.min.css')) {
    return false;
  }
  return TEXT_FILE.test(relativePath);
}

function normalizeProjectPath(
  root: string,
  input: unknown,
): { absolute: string; relative: string } {
  if (input !== undefined && typeof input !== 'string') {
    throw new Error('Caminho precisa ser texto.');
  }
  const raw = (typeof input === 'string' ? input.trim() : '').replace(/\\/g, '/');
  if (raw.includes('\0')) throw new Error('Caminho inválido.');
  if (/^[a-zA-Z]:/.test(raw) || raw.startsWith('/')) {
    throw new Error('Use um caminho relativo ao projeto.');
  }

  const absolute = path.resolve(root, raw || '.');
  const relativeFromRoot = path.relative(root, absolute).replace(/\\/g, '/');
  if (
    relativeFromRoot === '..' ||
    relativeFromRoot.startsWith('../') ||
    path.isAbsolute(relativeFromRoot)
  ) {
    throw new Error('Caminho fora do projeto.');
  }
  const relative = relativeFromRoot || '.';

  if (relative !== '.') {
    const segments = relative.split('/');
    if (
      segments.some(
        (segment) =>
          segment === '..' ||
          segment.startsWith('.') ||
          IGNORED_DIRS.has(segment.toLowerCase()),
      )
    ) {
      throw new Error('Caminho não disponível para consulta.');
    }
    const top = segments[0]!.toLowerCase();
    const allowedRootFile = segments.length === 1 && ROOT_FILES.has(top);
    const allowedDirectory = ROOT_DIRS.has(top);
    if (!allowedRootFile && !allowedDirectory) {
      throw new Error('Caminho não exposto ao assistente de projeto.');
    }
    if (/(?:^|\/)(?:package-lock\.json|.*\.(?:pem|key|pfx))$/i.test(relative)) {
      throw new Error('Arquivo não disponível para consulta.');
    }
  }

  return { absolute, relative };
}

async function assertNoSymlink(root: string, relative: string): Promise<void> {
  if (relative === '.') return;
  let current = root;
  for (const segment of relative.split('/')) {
    current = path.join(current, segment);
    const stat = await fs.lstat(current).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (!stat) return; // O erro de arquivo ausente aparece na operação real.
    if (stat.isSymbolicLink()) throw new Error('Links simbólicos não são consultáveis.');
  }
}

async function resolveProjectPath(
  root: string,
  input: unknown,
): Promise<{ absolute: string; relative: string }> {
  const resolved = normalizeProjectPath(root, input);
  await assertNoSymlink(root, resolved.relative);
  return resolved;
}

async function collectProjectFiles(
  root: string,
  relativeInput: string,
  limit = 120,
): Promise<string[]> {
  const start = await resolveProjectPath(root, relativeInput);
  const startStat = await fs.stat(start.absolute).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (!startStat) return [];
  if (startStat.isFile()) {
    return isTextProjectFile(start.relative) ? [start.relative] : [];
  }
  if (!startStat.isDirectory()) return [];

  const files: string[] = [];
  async function visit(relative: string, depth: number): Promise<void> {
    if (files.length >= limit || depth > 6) return;
    const { absolute } = await resolveProjectPath(root, relative);
    const entries = await fs
      .readdir(absolute, { withFileTypes: true })
      .catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return [];
        throw err;
      });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (files.length >= limit) break;
      if (
        entry.name.startsWith('.') ||
        IGNORED_DIRS.has(entry.name.toLowerCase()) ||
        entry.isSymbolicLink()
      ) {
        continue;
      }
      const child = relative === '.' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (relative === '.' && !ROOT_DIRS.has(entry.name.toLowerCase())) continue;
        await visit(child, depth + 1);
      } else if (entry.isFile()) {
        if (relative === '.' && !ROOT_FILES.has(entry.name.toLowerCase())) continue;
        if (isTextProjectFile(child)) files.push(child);
      }
    }
  }

  await visit(start.relative, 0);
  return files;
}

async function searchProjectText(
  root: string,
  query: string,
  relativeInput: string,
): Promise<string> {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) throw new Error('Informe ao menos 2 caracteres para buscar.');
  const target = await resolveProjectPath(root, relativeInput);
  const stat = await fs.stat(target.absolute).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (!stat) return '(caminho não encontrado)';

  let files: string[];
  if (stat.isFile()) {
    if (!isTextProjectFile(target.relative)) throw new Error('Somente arquivos de texto do projeto.');
    files = [target.relative];
  } else if (stat.isDirectory()) {
    files = await collectProjectFiles(root, target.relative, 400);
  } else {
    return '(caminho não é arquivo nem pasta)';
  }

  const matches: string[] = [];
  for (const file of files) {
    if (matches.length >= MAX_SEARCH_MATCHES) break;
    const { absolute } = await resolveProjectPath(root, file);
    const fileStat = await fs.stat(absolute).catch(() => null);
    if (!fileStat || fileStat.size > MAX_SEARCH_FILE_BYTES) continue;
    const content = await fs.readFile(absolute, 'utf8').catch(() => null);
    if (content === null || content.includes('\0')) continue;
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      if (matches.length >= MAX_SEARCH_MATCHES) break;
      const line = lines[index]!;
      if (line.toLowerCase().includes(needle)) {
        matches.push(`${file}:${index + 1}: ${line.trim().slice(0, 240)}`);
      }
    }
  }
  return matches.length > 0 ? matches.join('\n') : '(nenhuma ocorrência encontrada)';
}

async function readProjectFile(
  root: string,
  relativeInput: string,
  startLineArg: unknown,
  endLineArg: unknown,
): Promise<string> {
  if (!relativeInput.trim()) throw new Error('Informe o caminho relativo do arquivo.');
  const { absolute, relative } = await resolveProjectPath(root, relativeInput);
  const stat = await fs.stat(absolute).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (!stat) throw new Error(`Arquivo não encontrado: ${relative}`);
  if (!stat.isFile() || !isTextProjectFile(relative)) {
    throw new Error('Somente arquivos de texto do projeto podem ser lidos.');
  }
  if (stat.size > MAX_SEARCH_FILE_BYTES) throw new Error('Arquivo grande demais para esta consulta.');
  const content = await fs.readFile(absolute, 'utf8');
  if (content.includes('\0')) throw new Error('Arquivo binário não disponível.');

  const lines = content.split(/\r?\n/);
  const total = lines.length;
  const startRaw = Number.isFinite(Number(startLineArg)) ? Math.floor(Number(startLineArg)) : 1;
  const startLine = Math.max(1, Math.min(startRaw, Math.max(1, total)));
  const endRaw = Number.isFinite(Number(endLineArg))
    ? Math.floor(Number(endLineArg))
    : startLine + DEFAULT_READ_LINES - 1;
  const endLine = Math.max(
    startLine,
    Math.min(endRaw, startLine + MAX_READ_LINES - 1, total),
  );
  const slice = lines
    .slice(startLine - 1, endLine)
    .map((line, index) => `${startLine + index}: ${line}`);
  let text = slice.join('\n');
  if (text.length > MAX_READ_CHARS) {
    text = `${text.slice(0, MAX_READ_CHARS)}\n...[truncado; peça outra faixa de linhas com startLine/endLine]`;
  }
  return `${text}\n--- (linhas ${startLine}-${endLine} de ${total}) ---`;
}

function describeGameStatus(status: GameLinkStatus): string {
  return [
    `URL do jogo local: ${status.url}`,
    `Servidor: ${status.running ? 'online (a porta está aceitando conexões)' : status.starting ? 'iniciando' : 'offline'}`,
    'A URL localhost só funciona no PC onde o servidor está rodando.',
  ].join('\n');
}

/**
 * A ferramenta que inicia o servidor só é liberada quando a mensagem do Diretor
 * pede isso de forma explícita, e não quando é apenas uma pergunta sobre o link
 * ou sobre como iniciar.
 */
export function requestsGameStart(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^(?:como|qual|quais|quando|onde|quem|por que|porque|o que)\b/i.test(trimmed)) return false;
  if (
    /\b(?:como|qual|quais|onde|quando)\b[^.?!]{0,80}\b(?:subir|sobe|iniciar|inicia|abrir|abre|rodar|roda|jogar|jogo)\b/i.test(
      trimmed,
    )
  ) {
    return false;
  }

  const startVerb = /\b(?:sobe|suba|subir|inici[ae]|iniciar|abre|abra|abrir|liga|ligue|ligar|roda|rode|rodar|reinicia|reinicie|reiniciar|start)\b/i;
  const target = /\b(?:jogo|game|servidor|vite|dev|projeto|ambiente)\b/i;
  if (startVerb.test(trimmed) && target.test(trimmed)) return true;

  if (
    /\b(?:coloca|coloque|poe|ponha|deixa|deixe)\b[^.?!]{0,60}\b(?:jogo|servidor)\b[^.?!]{0,30}\b(?:no ar|rodando|funcionando|online|pra rodar|para rodar)\b/i.test(
      trimmed,
    )
  ) {
    return true;
  }

  return /^(?:sobe|inicia|abre|liga|roda|reinicia|start)\b(?:[^.!?]*)?[.!]?\s*$/i.test(trimmed);
}

function parseToolArguments(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null || raw === '') return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      throw new Error('formato inválido');
    } catch {
      throw new Error('Argumentos da ferramenta não são um objeto JSON válido.');
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  return {};
}

async function executeHarnessTool(
  name: string,
  args: Record<string, unknown>,
  context: { root: string; question: string; gameLink: GameLinkService },
): Promise<string> {
  switch (name) {
    case 'game_status':
      return describeGameStatus(await context.gameLink.status());
    case 'start_game_server': {
      if (!requestsGameStart(context.question)) {
        return [
          'Ação negada: o Diretor não pediu explicitamente para iniciar o jogo nesta mensagem.',
          'Apenas informe o link e o status, e diga que ele pode pedir "sobe o jogo" ou usar /jogar.',
        ].join('\n');
      }
      const status = await context.gameLink.start();
      return `${describeGameStatus(status)}\nServidor iniciado a pedido do Diretor.`;
    }
    case 'search_text':
      return searchProjectText(
        context.root,
        String(args.query ?? ''),
        typeof args.path === 'string' && args.path.trim() ? args.path : '.',
      );
    case 'read_file':
      return readProjectFile(
        context.root,
        typeof args.path === 'string' ? args.path : '',
        args.startLine,
        args.endLine,
      );
    case 'list_files': {
      const target = typeof args.path === 'string' && args.path.trim() ? args.path : '.';
      const files = await collectProjectFiles(context.root, target, 120);
      if (files.length === 0) return '(nenhum arquivo de texto encontrado)';
      const shown = files.slice(0, 80);
      return shown.join('\n') + (files.length > shown.length ? '\n... (lista limitada)' : '');
    }
    default:
      throw new Error(`Ferramenta desconhecida: ${name}`);
  }
}

function buildSystemPrompt(
  extraContext: string | undefined,
  now: Date,
  extraToolNames: string[],
  isDeepSeek: boolean,
): string {
  const context = (extraContext ?? '').trim().slice(0, MAX_EXTRA_CONTEXT_CHARS);
  const hasExtraTools = extraToolNames.length > 0;
  const lines = [
    'Você é o Assistente de Projeto do FepoRag Studio, rodando localmente e de graça via Ollama e respondendo ao Diretor pelo Telegram.',
    '',
    'Regras:',
    '- Responda em português do Brasil, curto e objetivo, adequado ao Telegram.',
    '- REGRA DE ESCOPO (IA LOCAL): Trabalhe SEMPRE em tarefas pequenas e blocadas (1 arquivo ou 1 mudança isolada por vez). Se uma tarefa for grande ou cruzar várias áreas, NÃO tente resolver tudo de uma vez: quebre em subtarefas pequenas e delegue para subagentes/departamentos específicos.',
    '- Para fatos específicos do projeto (documentação, código, conteúdo, scripts, estado), use as ferramentas antes de responder. Não invente e não trate conhecimento geral como se fosse fato do FepoRag.',
    '- Cite caminhos relativos de arquivos que embasaram a resposta, quando houver.',
    '- Para link, URL, porta ou status do jogo, use game_status. A URL local só funciona no PC que está rodando o jogo.',
    hasExtraTools
      ? `- Você tem ferramentas da agência (${extraToolNames.join(', ')}). Só execute ações de escrita/comando quando o Diretor pedir explicitamente; para perguntas de consulta, use apenas ferramentas de leitura.`
      : '- Você é somente leitura: não altera arquivos, não aprova Inbox/Showcase e não pausa a agência. A única ação permitida é start_game_server, SOMENTE quando o Diretor pedir explicitamente para iniciar, abrir ou subir o jogo (ex.: "sobe o jogo", "inicia o jogo"). Nunca a chame para responder apenas qual é o link ou como rodar.',
    '- Ao usar start_game_server, aguarde o resultado e informe a URL. Se falhar, diga o motivo resumido e oriente a rodar "npm run dev" na raiz.',
    '- Se as ferramentas não trouxerem a informação, diga o que não encontrou e o que tentou consultar. Não complete lacunas com suposições.',
    isDeepSeek
      ? '- Na resposta final ao Diretor (fora do raciocínio interno), seja direto, preciso e em português do Brasil.'
      : '- Não mostre raciocínio interno; devolva apenas a resposta final.',
    `Data/hora UTC atual: ${now.toISOString()}`,
  ];
  if (isDeepSeek) {
    lines.push(
      '- Se precisar chamar uma ferramenta e não emitir tool_call nativa, responda APENAS com um objeto JSON: {"tool":"<nome>","arguments":{...}}.',
    );
  }
  if (context) {
    lines.push(
      '',
      '--- Contexto inicial do projeto (snapshot; confirme fatos atuais com as ferramentas) ---',
      context,
    );
  }
  return lines.join('\n');
}

function parseFallbackHarnessToolCall(
  cleanedContent: string,
  knownToolNames: ReadonlySet<string>,
): { name: string; arguments: Record<string, unknown> } | null {
  const trimmed = cleanedContent.trim();
  if (!trimmed) return null;
  if (knownToolNames.has(trimmed)) {
    return { name: trimmed, arguments: {} };
  }
  let candidate = trimmed;
  const fenced = candidate.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) candidate = fenced[1].trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const name = typeof parsed.tool === 'string' ? parsed.tool : typeof parsed.name === 'string' ? parsed.name : '';
    if (!knownToolNames.has(name)) return null;
    const args = parsed.arguments && typeof parsed.arguments === 'object' && !Array.isArray(parsed.arguments)
      ? (parsed.arguments as Record<string, unknown>)
      : {};
    return { name, arguments: args };
  } catch {
    return null;
  }
}

function cleanAnswer(raw: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const unfinishedThink = text.indexOf('<think>');
  if (unfinishedThink >= 0) text = text.slice(0, unfinishedThink);
  return text.trim();
}

function pruneHarnessHistory(messages: HarnessMessage[]): void {
  const totalChars = () => messages.reduce((total, message) => total + message.content.length, 0);
  if (totalChars() <= MAX_MESSAGE_CHARS) return;
  const lastProtected = messages.length - 4;
  for (let index = 1; index < lastProtected && totalChars() > MAX_MESSAGE_CHARS; index += 1) {
    const message = messages[index]!;
    if (message.role === 'tool' && message.content.length > 700) {
      message.content = `${message.content.slice(0, 600)}\n...[saída antiga resumida: ${message.content.length} caracteres]`;
    }
  }
}

/**
 * Harness local de perguntas sobre o projeto: um loop de tool calling no Ollama,
 * com leitura confinada ao repositório, consulta de documentação/código e
 * verificação do link real do jogo local.
 */
export async function askProjectQuestion(
  question: string,
  options: ProjectHarnessOptions,
): Promise<string> {
  const cleanQuestion = question.trim();
  if (!cleanQuestion) throw new Error('Pergunta vazia.');
  const root = path.resolve(options.repoRoot);
  const baseUrl = (
    options.baseUrl ??
    process.env.OLLAMA_BASE_URL?.trim() ??
    'http://127.0.0.1:11434'
  ).replace(/\/+$/, '');
  const model =
    options.model ??
    (process.env.OLLAMA_CHAT_MODEL?.trim() ||
      process.env.DEEPSEEK_MODEL?.trim() ||
      process.env.OLLAMA_MODEL?.trim() ||
      DEFAULT_MODEL);
  const isDeepSeek = isDeepSeekReasoningModel(model);
  const extraTools = options.extraTools ?? [];
  const extraToolMap = new Map(extraTools.map((t) => [t.schema.function.name, t]));
  const allToolSchemas = [...HARNESS_TOOLS, ...extraTools.map((t) => t.schema)];
  const knownToolNames = new Set(allToolSchemas.map((t) => t.function.name));
  const configuredNumCtx = Number(
    process.env.OLLAMA_CHAT_NUM_CTX ?? process.env.OLLAMA_NUM_CTX ?? '',
  );
  const numCtx =
    options.numCtx ??
    (Number.isInteger(configuredNumCtx) && configuredNumCtx >= 4096
      ? configuredNumCtx
      : DEFAULT_NUM_CTX);
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  const timeoutMs = options.timeoutMs ?? TOTAL_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? fetch;
  const gameLink = options.gameLink ?? createGameLinkService(root);
  const now = options.now ?? (() => new Date());
  const messages: HarnessMessage[] = [
    {
      role: 'system',
      content: buildSystemPrompt(
        options.extraContext,
        now(),
        extraTools.map((t) => t.schema.function.name),
        isDeepSeek,
      ),
    },
    { role: 'user', content: cleanQuestion },
  ];

  const askModel = async (withTools: boolean, remainingMs: number): Promise<HarnessMessage> => {
    const payload: Record<string, unknown> = {
      model,
      messages,
      stream: false,
      think: isDeepSeek ? true : false,
      options: isDeepSeek
        ? { num_ctx: numCtx, num_predict: 3072, temperature: 0.6, top_p: 0.95 }
        : { num_ctx: numCtx, num_predict: 900, temperature: 0.15 },
    };
    if (withTools) payload.tools = allToolSchemas;
    const res = await fetchFn(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(Math.max(1000, Math.min(REQUEST_TIMEOUT_MS, remainingMs))),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Ollama HTTP ${res.status}${body ? `: ${body.slice(0, 240)}` : ''}`);
    }
    const data = (await res.json()) as { message?: Partial<HarnessMessage>; error?: string };
    if (!data.message) {
      throw new Error(data.error?.slice(0, 300) ?? 'Ollama não retornou mensagem.');
    }
    const message: HarnessMessage = {
      role: 'assistant',
      content: typeof data.message.content === 'string' ? data.message.content : '',
    };
    if (Array.isArray(data.message.tool_calls) && data.message.tool_calls.length > 0) {
      message.tool_calls = data.message.tool_calls;
    }
    return message;
  };

  const deadline = Date.now() + timeoutMs;
  const toolContext = { root, question: cleanQuestion, gameLink };
  for (let step = 0; step < maxSteps; step += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 1000) break;
    const message = await askModel(true, remaining);
    const calls = message.tool_calls ?? [];
    const cleanedContent = cleanAnswer(message.content);
    messages.push({
      role: 'assistant',
      content: cleanedContent,
      ...(calls.length > 0 ? { tool_calls: calls } : {}),
    });

    if (calls.length === 0) {
      const answer = cleanedContent;
      const fallbackCall = parseFallbackHarnessToolCall(answer, knownToolNames);
      if (fallbackCall) {
        let output: string;
        try {
          const custom = extraToolMap.get(fallbackCall.name);
          output = custom
            ? await custom.run(fallbackCall.arguments, cleanQuestion)
            : await executeHarnessTool(fallbackCall.name, fallbackCall.arguments, toolContext);
        } catch (error) {
          output = `Erro: ${errorMessage(error)}`;
        }
        messages.push({
          role: 'user',
          content: `Resultado da ferramenta ${fallbackCall.name}:\n${output}\nAgora responda ao Diretor em português ou chame outra ferramenta se necessário.`,
        });
        pruneHarnessHistory(messages);
        continue;
      }
      if (answer) return answer.slice(0, 3900);
      messages.push({
        role: 'user',
        content:
          'Sua resposta veio vazia. Responda à pergunta do Diretor em português, de forma curta. Se ainda faltar informação, use uma ferramenta.',
      });
      continue;
    }

    for (const call of calls) {
      const name = typeof call.function?.name === 'string' ? call.function.name : 'desconhecida';
      let output: string;
      try {
        const args = parseToolArguments(call.function?.arguments);
        const custom = extraToolMap.get(name);
        output = custom
          ? await custom.run(args, cleanQuestion)
          : await executeHarnessTool(name, args, toolContext);
      } catch (error) {
        output = `Erro: ${errorMessage(error)}`;
      }
      messages.push({ role: 'tool', tool_name: name, content: output });
    }
    pruneHarnessHistory(messages);
  }

  const lastAssistant = [...messages]
    .reverse()
    .find((message) => message.role === 'assistant' && cleanAnswer(message.content).length > 0);
  if (Date.now() + 1000 < deadline) {
    try {
      messages.push({
        role: 'user',
        content:
          'Responda agora ao Diretor, em português, com o que já descobriu. Não chame ferramentas.',
      });
      const finalMessage = await askModel(false, deadline - Date.now());
      messages.push(finalMessage);
      const answer = cleanAnswer(finalMessage.content);
      if (answer) return answer.slice(0, 3900);
    } catch (error) {
      console.error('[project-harness] resposta final falhou:', error);
    }
  }
  if (lastAssistant) return cleanAnswer(lastAssistant.content).slice(0, 3900);
  return 'Não consegui concluir a consulta ao projeto dentro do tempo limite. Tente uma pergunta mais específica.';
}
