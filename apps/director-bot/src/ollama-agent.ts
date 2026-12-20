import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import os from 'node:os';
import type { DepartmentConfig } from '../../../packages/studio-core/dist/src/index.js';
import { DEFAULT_DEEPSEEK_MODEL, isDeepSeekReasoningModel } from './runtime-config.js';
import {
  callDeepSeekWithCascade,
  callLocalModelsWithFallback,
  resolveCloudDeepSeekProviders,
  type NormalizedChatMessage,
} from './deepseek-provider.js';

const execFileAsync = promisify(execFile);
const checks = ['typecheck', 'test', 'validate:content', 'playtest'] as const;
const textFile = /\.(?:ts|tsx|js|mjs|cjs|jsx|json|md|css|html|svg|txt|yml|yaml)$/i;
const ignored = new Set(['node_modules', 'dist', 'build', 'coverage']);

type ToolCall = { function: { name: string; arguments: Record<string, unknown> | string } };
type Message = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; thinking?: string; tool_calls?: ToolCall[]; tool_name?: string };

export interface LocalAgentOptions {
  repoRoot: string;
  department: DepartmentConfig;
  prompt: string;
  model?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  maxSteps?: number;
  requiredChecks?: string[];
  think?: boolean;
  preloadFiles?: string[];
  allowCloud?: boolean;
  onPostMessage?: (msg: { to: string; kind: string; title: string; body: string; files?: string[] }) => Promise<string>;
  onResolveMessage?: (id: string, reply: string) => Promise<string>;
}

export interface LocalAgentResult {
  summary: string;
  files: string[];
  checks: string[];
  promptTokens?: number;
  completionTokens?: number;
  stepsUsed?: number;
  model?: string;
}

export async function ensureOllamaModel(model = DEFAULT_DEEPSEEK_MODEL, baseUrl = 'http://127.0.0.1:11434'): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new Error('Ollama indisponível. Inicie o serviço local.');
  }
  if (!response.ok) throw new Error(`Ollama HTTP ${response.status}.`);
  const data = await response.json() as { models?: Array<{ name: string }> };
  const name = model.includes(':') ? model : `${model}:latest`;
  if (!data.models?.some((entry) => entry.name === name)) throw new Error(`Modelo ${name} ausente no Ollama.`);
}

function leasePath(root: string): string {
  const id = createHash('sha256').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 20);
  return path.join(os.tmpdir(), `feporag-ollama-${id}.lock`);
}

export async function isOllamaLeaseActive(root: string): Promise<boolean> {
  const contents = await fs.readFile(leasePath(root), 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (contents === null) return false;
  const pid = Number(contents);
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
    return true;
  }
}

export async function withOllamaLease<T>(root: string, work: () => Promise<T>): Promise<T | null> {
  const lockPath = leasePath(root);
  let handle;
  try {
    handle = await fs.open(lockPath, 'wx');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    if (await isOllamaLeaseActive(root)) return null;
    const cleanupPath = `${lockPath}.cleanup`;
    const cleanup = await fs.open(cleanupPath, 'wx').catch((openErr: NodeJS.ErrnoException) => {
      if (openErr.code === 'EEXIST') return null;
      throw openErr;
    });
    if (!cleanup) return null;
    try {
      if (await isOllamaLeaseActive(root)) return null;
      await fs.unlink(lockPath).catch((unlinkErr: NodeJS.ErrnoException) => {
        if (unlinkErr.code !== 'ENOENT') throw unlinkErr;
      });
      handle = await fs.open(lockPath, 'wx').catch((openErr: NodeJS.ErrnoException) => {
        if (openErr.code === 'EEXIST') return null;
        throw openErr;
      });
    } finally {
      await cleanup.close();
      await fs.unlink(cleanupPath);
    }
    if (!handle) return null;
  }
  try {
    await handle.writeFile(String(process.pid));
    return await work();
  } finally {
    await handle.close();
    await fs.unlink(lockPath);
  }
}

function tool(name: string, description: string, properties: Record<string, { type: string; description?: string; enum?: readonly string[] }>, required: string[]) {
  return { type: 'function' as const, function: { name, description, parameters: { type: 'object', properties, required } } };
}

const tools = [
  tool('list_files', 'Lista arquivos de texto em uma pasta do projeto.', { path: { type: 'string' } }, ['path']),
  tool('search_text', 'Busca texto literal (case-insensitive) em arquivos de uma pasta ou arquivo.', {
    path: { type: 'string', description: 'Pasta ou arquivo relativo ao projeto.' },
    query: { type: 'string', description: 'Trecho literal a buscar.' },
  }, ['path', 'query']),
  tool('read_file', 'Lê um arquivo de texto com números de linha. Use startLine/endLine para arquivos grandes.', {
    path: { type: 'string' },
    startLine: { type: 'number', description: 'Linha inicial (base 1).' },
    endLine: { type: 'number', description: 'Linha final inclusiva.' },
  }, ['path']),
  tool('replace_text', 'Substitui uma ocorrência exata em arquivo existente de sua área.', {
    path: { type: 'string' }, oldText: { type: 'string' }, newText: { type: 'string' },
  }, ['path', 'oldText', 'newText']),
  tool('replace_lines', 'Substitui um intervalo de linhas inclusivo (base 1) em arquivo existente de sua área. Ideal para blocos multi-linha lidos com read_file.', {
    path: { type: 'string' },
    startLine: { type: 'number', description: 'Linha inicial (base 1).' },
    endLine: { type: 'number', description: 'Linha final inclusiva (base 1).' },
    newText: { type: 'string', description: 'Novo conteúdo para substituir o intervalo.' },
  }, ['path', 'startLine', 'endLine', 'newText']),
  tool('read_diff', 'Mostra o git diff atual (opcionalmente filtrado por arquivo) para revisar suas próprias alterações.', {
    path: { type: 'string', description: 'Caminho relativo opcional.' },
  }, []),
  tool('create_file', 'Cria um novo arquivo de texto em sua área.', { path: { type: 'string' }, content: { type: 'string' } }, ['path', 'content']),
  tool('run_check', 'Executa uma verificação do projeto.', { check: { type: 'string', enum: checks } }, ['check']),
  tool('finish_task', 'Encerra quando os critérios foram atendidos e as verificações obrigatórias passaram.', { summary: { type: 'string' } }, ['summary']),
  tool('report_blocked', 'Informa por que a tarefa não pôde ser concluída.', { reason: { type: 'string' } }, ['reason']),
];

const STUB_PATTERNS = [
  /\/\/\s*Aqui você colocaria/i,
  /\/\/\s*Lógica de teste/i,
  /\/\/\s*TODO:\s*implement/i,
];

const DEFAULT_READ_LINES = 220;
const MAX_READ_CHARS = 16000;
const MAX_HISTORY_CHARS = 38000;

async function searchText(root: string, relative: string, query: string): Promise<string> {
  if (!query.trim()) throw new Error('Parâmetro query obrigatório.');
  const needle = query.toLowerCase();
  const absolute = await checkPath(root, relative);
  const stat = await fs.stat(absolute).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (!stat) return '(caminho não encontrado)';
  const targets = stat.isFile() ? [relative] : await listFiles(root, relative);
  const matches: string[] = [];
  for (const file of targets) {
    if (matches.length >= 40) break;
    const fileAbs = await checkPath(root, file);
    const content = await fs.readFile(fileAbs, 'utf8').catch(() => null);
    if (content === null) continue;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (matches.length >= 40) break;
      const line = lines[i]!;
      if (line.toLowerCase().includes(needle)) {
        matches.push(`${file}:${i + 1}: ${line.slice(0, 200)}`);
      }
    }
  }
  return matches.length ? matches.join('\n') : '(nenhuma ocorrência encontrada)';
}

function readFileLines(content: string, startLineArg: unknown, endLineArg: unknown): string {
  const lines = content.split(/\r?\n/);
  const total = lines.length;
  const startRaw = Number.isFinite(Number(startLineArg)) ? Math.floor(Number(startLineArg)) : 1;
  const startLine = Math.max(1, Math.min(startRaw, Math.max(1, total)));
  const endRaw = Number.isFinite(Number(endLineArg))
    ? Math.floor(Number(endLineArg))
    : startLine + DEFAULT_READ_LINES - 1;
  const endLine = Math.max(startLine, Math.min(endRaw, total));
  const slice = lines.slice(startLine - 1, endLine).map((line, idx) => `${startLine + idx}: ${line}`);
  let text = slice.join('\n');
  if (text.length > MAX_READ_CHARS) {
    text = text.slice(0, MAX_READ_CHARS) + '\n...[conteúdo truncado por limite de tamanho]';
  }
  return `${text}\n--- (linhas ${startLine}-${endLine} de ${total}) ---`;
}

function normalizeMessagesForOllama(rawMessages: Message[]): Message[] {
  return rawMessages.map((msg) => {
    if (!msg.tool_calls?.length) return msg;
    const normalizedCalls: ToolCall[] = msg.tool_calls.map((tc) => {
      let args: Record<string, unknown> = {};
      if (typeof tc.function.arguments === 'string') {
        try {
          const parsed = JSON.parse(tc.function.arguments);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>;
          }
        } catch {
          args = {};
        }
      } else if (tc.function.arguments && typeof tc.function.arguments === 'object') {
        args = tc.function.arguments;
      }
      return { function: { name: tc.function.name, arguments: args } };
    });
    return { ...msg, tool_calls: normalizedCalls };
  });
}

function pruneMessageHistory(messages: Message[]): void {
  const totalChars = () => messages.reduce((acc, m) => acc + (m.content?.length ?? 0), 0);
  if (totalChars() <= MAX_HISTORY_CHARS) return;
  const protectTail = 6;
  const lastIndex = Math.max(2, messages.length - protectTail);
  for (let i = 2; i < lastIndex; i += 1) {
    const msg = messages[i]!;
    if (msg.role === 'tool' && msg.content.length > 400) {
      msg.content = msg.content.slice(0, 260) + `\n...[saída antiga resumida: ${msg.content.length} chars]`;
      if (totalChars() <= MAX_HISTORY_CHARS) return;
    }
  }
}

async function detectStubInEditedFiles(root: string, files: Iterable<string>): Promise<string | null> {
  for (const rel of files) {
    const content = await fs.readFile(path.join(root, rel), 'utf8').catch(() => null);
    if (content === null) continue;
    for (const pattern of STUB_PATTERNS) {
      const match = content.match(pattern);
      if (match) return `${rel}: encontrado marcador de stub/placeholder ("${match[0].trim()}"). Implemente lógica real antes de finalizar.`;
    }
  }
  return null;
}

function relativePath(root: string, input: unknown): string {
  if (typeof input !== 'string' || !input.trim() || path.isAbsolute(input)) throw new Error('Caminho relativo inválido.');
  const relative = path.relative(root, path.resolve(root, input)).replace(/\\/g, '/');
  if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('Caminho fora do projeto.');
  if (relative.split('/').some((part) => part.startsWith('.') || ignored.has(part))) throw new Error('Pasta não disponível.');
  return relative;
}

function matchesPath(file: string, entry: string): boolean {
  const normalized = entry.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const candidate = file.toLowerCase();
  return Boolean(normalized) && (candidate === normalized || candidate.startsWith(`${normalized}/`));
}

async function checkPath(root: string, relative: string): Promise<string> {
  let current = root;
  for (const part of relative.split('/').filter(Boolean)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (stat?.isSymbolicLink()) throw new Error('Links não estão disponíveis para esta tarefa.');
  }
  return current;
}

function canWrite(file: string, dept: DepartmentConfig): boolean {
  if (/(^|\/)(?:IDENTITY|AGENTS)\.md$/i.test(file) || /^docs\/0[1-7]-/i.test(file)) return false;
  return dept.ownedPaths.some((entry) => matchesPath(file, entry)) &&
    !dept.restrictedPaths.some((entry) => matchesPath(file, entry));
}

async function listFiles(root: string, relative: string): Promise<string[]> {
  const files: string[] = [];
  async function visit(dir: string, depth: number): Promise<void> {
    if (depth > 5 || files.length >= 150) return;
    const absolute = await checkPath(root, dir);
    const entries = await fs.readdir(absolute, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    for (const entry of entries) {
      if (files.length >= 150) break;
      if (entry.name.startsWith('.') || ignored.has(entry.name) || entry.isSymbolicLink()) continue;
      const child = [dir, entry.name].filter(Boolean).join('/');
      if (entry.isDirectory()) await visit(child, depth + 1);
      else if (entry.isFile() && textFile.test(child)) files.push(child);
    }
  }
  await visit(relative, 0);
  return files;
}

async function runCheck(check: unknown, root: string): Promise<string> {
  if (!checks.includes(check as typeof checks[number])) throw new Error('Verificação desconhecida.');
  const args = ['run', check as string];
  const executable = process.platform === 'win32' ? 'cmd.exe' : 'npm';
  const commandArgs = process.platform === 'win32' ? ['/d', '/s', '/c', 'npm', ...args] : args;
  try {
    const { stdout, stderr } = await execFileAsync(executable, commandArgs, { cwd: root, timeout: 180000, maxBuffer: 2_000_000, windowsHide: true });
    return `PASSOU ${String(check)}\n${(stdout + stderr).slice(-4000)}`;
  } catch (err) {
    const e = err as Error & { stdout?: string; stderr?: string };
    throw new Error(`FALHOU ${String(check)}: ${((e.stdout ?? '') + (e.stderr ?? '') || e.message).slice(-4000)}`);
  }
}

function stripThinkBlocks(text: string): string {
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const unclosed = cleaned.indexOf('<think>');
  if (unclosed >= 0) cleaned = cleaned.slice(0, unclosed);
  return cleaned.trim();
}

function extractJsonToolCalls(rawContent: string): ToolCall[] {
  const cleaned = stripThinkBlocks(rawContent);
  if (!cleaned) return [];
  let candidate = cleaned;
  const fenced = candidate.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) candidate = fenced[1].trim();
  const tryParse = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(text.slice(start, end + 1));
        } catch {
          return null;
        }
      }
      return null;
    }
  };
  const parsed = tryParse(candidate);
  if (!parsed || typeof parsed !== 'object') return [];
  const obj = parsed as Record<string, unknown>;
  if (Array.isArray(obj.tool_calls)) {
    const calls: ToolCall[] = [];
    for (const item of obj.tool_calls) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const fn = entry.function && typeof entry.function === 'object' ? (entry.function as Record<string, unknown>) : entry;
      const name = typeof fn.name === 'string' ? fn.name : typeof fn.tool === 'string' ? fn.tool : '';
      if (!name) continue;
      const args = (fn.arguments ?? fn.args ?? {}) as Record<string, unknown> | string;
      calls.push({ function: { name, arguments: args } });
    }
    return calls;
  }
  const singleName = typeof obj.tool === 'string' ? obj.tool : typeof obj.name === 'string' ? obj.name : '';
  if (!singleName) return [];
  const singleArgs = (obj.arguments ?? obj.args ?? {}) as Record<string, unknown> | string;
  return [{ function: { name: singleName, arguments: singleArgs } }];
}

const DEEPSEEK_JSON_TOOLS_GUIDE = [
  'IMPORTANTE: Quando não houver tool_call nativa, responda (após raciocinar) com um objeto JSON válido contendo exatamente uma chamada de ferramenta no formato {"tool":"<nome>","arguments":{...}}.',
  'Ferramentas disponíveis:',
  '- list_files: {"path":"pasta/relativa"}',
  '- search_text: {"path":"pasta_ou_arquivo","query":"texto"}',
  '- read_file: {"path":"arquivo","startLine":1,"endLine":220}',
  '- replace_text: {"path":"arquivo","oldText":"trecho exato","newText":"novo trecho"}',
  '- replace_lines: {"path":"arquivo","startLine":10,"endLine":20,"newText":"novo bloco"}',
  '- read_diff: {"path":"arquivo_opcional"}',
  '- create_file: {"path":"arquivo","content":"conteudo"}',
  '- post_message: {"to":"departamento","kind":"contract_request|bug_report|asset_request|handoff_note|tech_escalation|answer","title":"...","body":"..."}',
  '- resolve_message: {"id":"MSG-XXX","reply":"resumo do que foi resolvido"}',
  '- run_check: {"check":"typecheck|test|validate:content|playtest"}',
  '- finish_task: {"summary":"resumo curto das alteracoes e checks"}',
  '- report_blocked: {"reason":"motivo objetivo e caminho completo"}',
  '',
  'Regras cirúrgicas (modelos locais 7B/8B):',
  '- Foque em 1 arquivo por etapa; nunca copie prefixos numéricos de linha do read_file (ex.: "182: ").',
  '- Respeite as áreas permitidas (ownedPaths): se precisar de mudança fora da sua pasta, NÃO tente editar — use post_message (contract_request, asset_request ou bug_report).',
  '- Antes de chamar finish_task, se criou ou alterou IDs, feitiços, mapas, itens ou contratos usados por outro departamento, chame post_message com kind: "handoff_note" avisando o próximo responsável.',
].join('\n');

function findOccurrenceLines(content: string, needle: string): number[] {
  const lines: number[] = [];
  let pos = 0;
  while (lines.length < 10) {
    const idx = content.indexOf(needle, pos);
    if (idx < 0) break;
    const lineNum = content.slice(0, idx).split(/\r?\n/).length;
    lines.push(lineNum);
    pos = idx + needle.length;
  }
  return lines;
}

async function buildPreloadedFilesSection(root: string, preloadFiles?: string[]): Promise<string> {
  if (!preloadFiles?.length) return '';
  const maxTotalChars = 8000;
  let usedChars = 0;
  const sections: string[] = [];
  const unique = [...new Set(preloadFiles)].slice(0, 3);
  for (const rawPath of unique) {
    if (usedChars >= maxTotalChars) break;
    let rel: string;
    try {
      rel = relativePath(root, rawPath);
    } catch {
      continue;
    }
    if (!textFile.test(rel)) continue;
    const abs = await checkPath(root, rel).catch(() => null);
    if (!abs) continue;
    const content = await fs.readFile(abs, 'utf8').catch(() => null);
    if (content === null) continue;
    const remaining = maxTotalChars - usedChars;
    let snippet = readFileLines(content, 1, 180);
    if (snippet.length > remaining) {
      snippet = snippet.slice(0, Math.max(200, remaining)) + '\n...[pré-carga truncada]';
    }
    sections.push(`#### ${rel}\n\`\`\`\n${snippet}\n\`\`\``);
    usedChars += snippet.length;
  }
  if (!sections.length) return '';
  return `\n\n### Arquivos-alvo pré-carregados (números de linha prontos para replace_lines)\n${sections.join('\n\n')}`;
}

function validateBeforeWrite(relative: string, previousContent: string | null, nextContent: string): void {
  // Block accidental pasting of read_file line-number prefixes (e.g. "182: \"id\": ...")
  const lines = nextContent.split(/\r?\n/);
  let prefixedRun = 0;
  for (const line of lines) {
    if (/^\d{1,5}:\s/.test(line)) {
      prefixedRun += 1;
      if (prefixedRun >= 3) {
        throw new Error(`Edição bloqueada em ${relative}: detectados números de linha copiados do read_file (ex: "182: ..."). Envie apenas o conteúdo real do arquivo, sem prefixos numéricos.`);
      }
    } else {
      prefixedRun = 0;
    }
  }
  // Block catastrophic deletion / file wipe on existing source files
  if (previousContent !== null) {
    const prevLines = previousContent.split(/\r?\n/).length;
    if (prevLines > 80 && lines.length < Math.floor(prevLines * 0.4)) {
      throw new Error(`Edição bloqueada em ${relative}: tentativa de reduzir o arquivo de ${prevLines} para ${lines.length} linhas (>60% removido). Faça apenas a mudança mínima necessária.`);
    }
  }
  // Validate JSON syntax before touching disk so broken JSON can never poison other agents
  if (/\.json$/i.test(relative)) {
    try {
      JSON.parse(nextContent);
    } catch (err) {
      throw new Error(`JSON inválido em ${relative}: ${err instanceof Error ? err.message : String(err)}. Corrija a sintaxe antes de salvar.`);
    }
  }
}

export async function runOllamaAgent(options: LocalAgentOptions): Promise<LocalAgentResult> {
  const root = path.resolve(options.repoRoot);
  const deadline = Date.now() + 8 * 60 * 1000;
  const dept = options.department;
  const files = new Set<string>();
  const fileSnapshots = new Map<string, string | null>();
  const passedChecks = new Set<string>();
  let completedSuccessfully = false;
  const rollbackUnverifiedEdits = async () => {
    for (const [rel, original] of fileSnapshots.entries()) {
      const abs = path.join(root, rel);
      try {
        if (original === null) await fs.unlink(abs).catch(() => {});
        else await fs.writeFile(abs, original, 'utf8');
      } catch {
        // best-effort rollback
      }
    }
  };
  const passedChecksSinceLastEdit = new Set<string>();
  const requiredChecks = (options.requiredChecks ?? []).filter((c) => checks.includes(c as typeof checks[number]));
  const envNumCtx = Number(process.env.OLLAMA_NUM_CTX);
  const modelName =
    options.model ??
    (process.env.DEEPSEEK_MODEL?.trim() || process.env.OLLAMA_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL);
  const isDeepSeek = isDeepSeekReasoningModel(modelName);
  const numCtx = Number.isInteger(envNumCtx) && envNumCtx >= 4096 ? envNumCtx : isDeepSeek ? 8192 : 16384;
  const activeTools = [
    ...tools,
    ...(options.onPostMessage
      ? [tool('post_message', 'Envia uma mensagem interna direta para outro departamento (sem interromper o Diretor).', {
          to: { type: 'string', description: 'ID do departamento destinatário (ex: tech-lead, core-engineer, qa-engineer).' },
          kind: { type: 'string', enum: ['contract_request', 'bug_report', 'asset_request', 'handoff_note', 'tech_escalation', 'answer'] },
          title: { type: 'string', description: 'Título curto e objetivo.' },
          body: { type: 'string', description: 'Contexto, arquivo/linha e ação esperada.' },
        }, ['to', 'kind', 'title', 'body'])]
      : []),
    ...(options.onResolveMessage
      ? [tool('resolve_message', 'Marca uma mensagem interna recebida como resolvida após responder ou corrigir.', {
          id: { type: 'string', description: 'ID da mensagem (ex: MSG-017).' },
          reply: { type: 'string', description: 'Resposta objetiva com o que foi feito ou encaminhado.' },
        }, ['id', 'reply'])]
      : []),
  ];
  let verifiedAfterEdit = false;
  let promptTokens = 0;
  let completionTokens = 0;
  let useNativeTools = true;
  let guideInjected = false;
  const recentCalls: string[] = [];
  const consecutiveErrors = new Map<string, number>();
  const maxSteps = options.maxSteps ?? 24;
  const requiredChecksLabel = requiredChecks.join(', ') || 'ao menos um aplicável';

  const baseSystemPrompt = [
    `Você é ${dept.agentName}, especialista do departamento ${dept.id} no FepoRag Studio.`,
    `Áreas de edição permitidas: ${dept.ownedPaths.join(', ')}.`,
    `Áreas restritas (proibido editar): ${dept.restrictedPaths.join(', ') || '(nenhuma)'}.`,
    '',
    'Protocolo de execução (4 fases):',
    '1. Entender: leia os critérios de aceitação e localize os trechos exatos com search_text e read_file (use startLine/endLine). Aproveite arquivos pré-carregados se presentes.',
    '2. Editar: planeje a mudança mínima e segura. Para blocos multi-linha use replace_lines com os números de linha de read_file; para trechos curtos únicos use replace_text.',
    `3. Verificar: use read_diff se quiser conferir suas edições e rode todos os checks exigidos com run_check (${requiredChecksLabel}). Se um check falhar, leia a linha exata do erro e corrija a causa raiz. Nunca deixe stubs, TODOs ou variáveis mortas.`,
    '4. Concluir: chame finish_task com resumo objetivo em português listando arquivos alterados e checks que passaram.',
    '',
    'Regras adicionais:',
    '- Corrija problemas técnicos na sua área proativamente e não aborte por pastas opcionais ausentes.',
    '- Foque em 1 arquivo por etapa e nunca copie prefixos numéricos de linha do read_file (ex.: "182: ").',
    '- Respeite ownedPaths: para mudanças fora da sua pasta, NÃO edite — use post_message (contract_request, asset_request ou bug_report); se bloquear a tarefa, cite o caminho completo em report_blocked.',
    '- Antes de finish_task, se criou/alterou IDs, feitiços, mapas, itens ou contratos de outro departamento, chame post_message com kind: "handoff_note".',
    '- Preserve alterações existentes não relacionadas à tarefa.',
  ].join('\n');

  const preloaded = await buildPreloadedFilesSection(root, options.preloadFiles);
  const messages: Message[] = [
    { role: 'system', content: baseSystemPrompt },
    { role: 'user', content: `${options.prompt}${preloaded}` },
  ];

  const injectJsonGuide = () => {
    if (guideInjected) return;
    guideInjected = true;
    messages[0] = { role: 'system', content: `${baseSystemPrompt}\n\n${DEEPSEEK_JSON_TOOLS_GUIDE}` };
  };

  try {
  for (let step = 0; step < maxSteps; step += 1) {
    pruneMessageHistory(messages);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new AgentBlockedError('Tempo limite do agente local atingido.');

    const buildPayload = (targetModel: string): Record<string, unknown> => {
      const thinkEnabled = options.think ?? (process.env.OLLAMA_THINK !== '0');
      const ollamaMessages = normalizeMessagesForOllama(messages);
      const targetIsDeepSeek = isDeepSeekReasoningModel(targetModel);
      const payload: Record<string, unknown> = targetIsDeepSeek
        ? {
            model: targetModel,
            messages: ollamaMessages,
            stream: false,
            think: thinkEnabled,
            options: { num_ctx: numCtx, num_predict: thinkEnabled ? 3072 : 1536, temperature: thinkEnabled ? 0.6 : 0.15, top_p: 0.95 },
          }
        : {
            model: targetModel,
            messages: ollamaMessages,
            stream: false,
            think: options.think ?? false,
            options: { num_ctx: numCtx, temperature: 0.1 },
          };
      if (useNativeTools) {
        payload.tools = activeTools;
      }
      return payload;
    };

    const cloudProviders = resolveCloudDeepSeekProviders();
    const ollamaBaseUrl = (options.baseUrl ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
    const callSingleOllama = async (targetModel: string) => {
      const send = async () =>
        (options.fetchFn ?? fetch)(`${ollamaBaseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildPayload(targetModel)),
          signal: AbortSignal.timeout(Math.min(180000, remaining)),
        });
      let res = await send();
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 400 && useNativeTools && /does not support tools/i.test(errBody)) {
          useNativeTools = false;
          injectJsonGuide();
          res = await send();
          if (!res.ok) throw new Error(`Ollama HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
        } else {
          throw new Error(`Ollama HTTP ${res.status}: ${errBody.slice(0, 300)}`);
        }
      }
      const localData = (await res.json()) as { message?: Message; prompt_eval_count?: number; eval_count?: number };
      if (!localData.message) throw new Error('Ollama não retornou mensagem.');
      return {
        message: localData.message as NormalizedChatMessage,
        promptTokens: localData.prompt_eval_count,
        completionTokens: localData.eval_count,
        model: targetModel,
      };
    };

    const cascaded = await callDeepSeekWithCascade({
      cloudProviders,
      allowCloud: (options.allowCloud ?? true) && cloudProviders.length > 0,
      messages: messages as NormalizedChatMessage[],
      tools: useNativeTools ? activeTools : undefined,
      temperature: 0.15,
      maxTokens: 3072,
      timeoutMs: Math.min(120000, remaining),
      fetchFn: options.fetchFn,
      localCall: () =>
        callLocalModelsWithFallback(modelName, ollamaBaseUrl, callSingleOllama, {
          fetchFn: options.fetchFn,
        }),
    });
    const activeModelUsed = cascaded.model;
    const data: { message?: Message; prompt_eval_count?: number; eval_count?: number } = {
      message: cascaded.message as Message,
      prompt_eval_count: cascaded.promptTokens,
      eval_count: cascaded.completionTokens,
    };
    promptTokens += Number(data.prompt_eval_count) || 0;
    completionTokens += Number(data.eval_count) || 0;
    if (!data.message) throw new Error('Ollama não retornou mensagem.');
    const rawMessage = data.message;
    const rawContent = typeof rawMessage.content === 'string' ? rawMessage.content : '';
    const hasNativeCalls = Boolean(rawMessage.tool_calls?.length);
    const effectiveCalls = hasNativeCalls
      ? rawMessage.tool_calls!
      : extractJsonToolCalls(rawContent);

    // Strip <think> blocks and omit thinking field from history to prevent VRAM/context bloat
    const cleanAssistantMsg: Message = {
      role: 'assistant',
      content: stripThinkBlocks(rawContent),
      ...(hasNativeCalls ? { tool_calls: rawMessage.tool_calls } : {}),
    };
    messages.push(cleanAssistantMsg);

    if (!effectiveCalls.length) {
      messages.push({
        role: 'user',
        content: useNativeTools
          ? 'Use uma ferramenta para continuar ou finalizar a tarefa (se estiver pronto, chame finish_task).'
          : 'Responda com um objeto JSON válido no formato {"tool":"<nome>","arguments":{...}} para continuar ou finalizar a tarefa.',
      });
      continue;
    }

    const nearEndWarning =
      step >= maxSteps - 3 && files.size > 0
        ? `\n[AVISO DE ORÇAMENTO: restam ${maxSteps - step - 1} etapa(s). Conclua os run_check obrigatórios (${requiredChecksLabel}) e chame finish_task.]`
        : '';

    for (const call of effectiveCalls) {
      const name = call.function.name;
      let output: string;
      let hadError = false;
      let callSig = `${name}:{}`;
      try {
        const args = typeof call.function.arguments === 'string'
          ? (JSON.parse(call.function.arguments) as Record<string, unknown>)
          : (call.function.arguments ?? {});
        callSig = `${name}:${JSON.stringify(args)}`;

        if (name === 'finish_task') {
          const cleanSummary = typeof args.summary === 'string' ? stripThinkBlocks(args.summary) : '';
          if (!cleanSummary) throw new Error('Resumo obrigatório.');
          if (files.size) {
            if (!verifiedAfterEdit) throw new Error('Execute uma verificação bem-sucedida após a última alteração.');
            if (requiredChecks.length) {
              const missing = requiredChecks.filter((c) => !passedChecksSinceLastEdit.has(c));
              if (missing.length) throw new Error(`Verificações obrigatórias pendentes após a última edição: ${missing.join(', ')}. Execute run_check para cada uma.`);
            }
            const stubError = await detectStubInEditedFiles(root, files);
            if (stubError) throw new Error(stubError);
          }
          completedSuccessfully = true;
          return {
            summary: cleanSummary.slice(0, 4000), files: [...files], checks: [...passedChecks],
            promptTokens, completionTokens, stepsUsed: step + 1, model: activeModelUsed,
          };
        }
        if (name === 'report_blocked') {
          throw new AgentBlockedError(stripThinkBlocks(String(args.reason ?? 'Motivo não informado.')) || 'Motivo não informado.');
        }
        if (name === 'post_message') {
          if (!options.onPostMessage) throw new Error('Ferramenta post_message indisponível nesta execução.');
          output = await options.onPostMessage({
            to: String(args.to ?? ''),
            kind: String(args.kind ?? ''),
            title: String(args.title ?? ''),
            body: String(args.body ?? ''),
            files: Array.isArray(args.files) ? args.files.filter((f): f is string => typeof f === 'string') : undefined,
          });
        } else if (name === 'resolve_message') {
          if (!options.onResolveMessage) throw new Error('Ferramenta resolve_message indisponível nesta execução.');
          output = await options.onResolveMessage(String(args.id ?? ''), String(args.reply ?? ''));
        } else if (name === 'run_check') {
          output = await runCheck(args.check, root);
          passedChecks.add(String(args.check));
          passedChecksSinceLastEdit.add(String(args.check));
          verifiedAfterEdit = true;
        } else if (name === 'read_diff') {
          const diffArgs = ['-C', root, '--literal-pathspecs', 'diff', '--no-ext-diff'];
          if (typeof args.path === 'string' && args.path.trim()) {
            const rel = relativePath(root, args.path.trim());
            diffArgs.push('--', rel);
          }
          const { stdout } = await execFileAsync('git', diffArgs, { maxBuffer: 1_000_000, windowsHide: true });
          const text = stdout.trim();
          output = text
            ? (text.length > 6000 ? `${text.slice(0, 6000)}\n...[diff truncado em 6000 chars]` : text)
            : '(sem diferenças não-commitadas)';
        } else if (['list_files', 'search_text', 'read_file', 'replace_text', 'replace_lines', 'create_file'].includes(name)) {
          const relative = relativePath(root, args.path);
          const absolute = await checkPath(root, relative);
          if (name === 'list_files') output = (await listFiles(root, relative)).join('\n') || '(vazio)';
          else if (name === 'search_text') output = await searchText(root, relative, String(args.query ?? ''));
          else {
            if (!textFile.test(relative)) throw new Error('Tipo de arquivo indisponível.');
            if (name === 'read_file') {
              const content = await fs.readFile(absolute, 'utf8');
              output = readFileLines(content, args.startLine, args.endLine);
            } else {
              if (!canWrite(relative, dept)) throw new Error(`Arquivo fora da área de edição do departamento (${relative}).`);
              if (name === 'create_file') {
                if (typeof args.content !== 'string' || args.content.length > 60000) throw new Error('Conteúdo inválido.');
                validateBeforeWrite(relative, null, args.content);
                if (!fileSnapshots.has(relative)) fileSnapshots.set(relative, null);
                await fs.mkdir(path.dirname(absolute), { recursive: true });
                await fs.writeFile(absolute, args.content, { encoding: 'utf8', flag: 'wx' });
                output = 'Arquivo criado.';
              } else if (name === 'replace_lines') {
                const startLine = Number(args.startLine);
                const endLine = Number(args.endLine);
                if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine) {
                  throw new Error('Intervalo de linhas inválido (use inteiros base 1 com endLine >= startLine).');
                }
                if (typeof args.newText !== 'string' || args.newText.length > 60000) {
                  throw new Error('Parâmetro newText inválido.');
                }
                const content = await fs.readFile(absolute, 'utf8');
                const eol = content.includes('\r\n') ? '\r\n' : '\n';
                const lines = content.split(/\r?\n/);
                if (endLine > lines.length) {
                  throw new Error(`endLine (${endLine}) excede o total de linhas (${lines.length}) de ${relative}.`);
                }
                const replacementLines = args.newText.length === 0 ? [] : args.newText.split(/\r?\n/);
                const replacedCount = endLine - startLine + 1;
                lines.splice(startLine - 1, replacedCount, ...replacementLines);
                const updated = lines.join(eol);
                validateBeforeWrite(relative, content, updated);
                if (!fileSnapshots.has(relative)) fileSnapshots.set(relative, content);
                await fs.writeFile(absolute, updated, 'utf8');
                const previewStart = Math.max(1, startLine - 2);
                const previewEnd = Math.min(lines.length, startLine + replacementLines.length + 2);
                output = `Substituídas ${replacedCount} linha(s) por ${replacementLines.length} linha(s) em ${relative}.\n${readFileLines(updated, previewStart, previewEnd)}`;
              } else {
                if (typeof args.oldText !== 'string' || !args.oldText || typeof args.newText !== 'string' || args.newText.length > 60000) {
                  throw new Error('Substituição inválida.');
                }
                const content = await fs.readFile(absolute, 'utf8');
                const index = content.indexOf(args.oldText);
                if (index < 0) {
                  throw new Error(`Trecho não encontrado em ${relative}. Leia as linhas com read_file ou use replace_lines com startLine/endLine.`);
                }
                if (content.indexOf(args.oldText, index + args.oldText.length) >= 0) {
                  const hits = findOccurrenceLines(content, args.oldText);
                  throw new Error(`Trecho ocorre múltiplas vezes em ${relative} (linhas: ${hits.join(', ')}). Inclua mais contexto ou use replace_lines.`);
                }
                const updated = content.slice(0, index) + args.newText + content.slice(index + args.oldText.length);
                validateBeforeWrite(relative, content, updated);
                if (!fileSnapshots.has(relative)) fileSnapshots.set(relative, content);
                await fs.writeFile(absolute, updated, 'utf8');
                output = 'Arquivo salvo.';
              }
              files.add(relative);
              verifiedAfterEdit = false;
              passedChecksSinceLastEdit.clear();
            }
          }
        } else {
          throw new Error('Ferramenta desconhecida.');
        }
      } catch (err) {
        if (err instanceof AgentBlockedError) throw err;
        hadError = true;
        output = `Erro: ${err instanceof Error ? err.message : String(err)}`;
      }

      // Loop & repeated error coaching
      const repeatedCall = recentCalls.length > 0 && recentCalls.at(-1) === callSig;
      recentCalls.push(callSig);
      if (recentCalls.length > 4) recentCalls.shift();

      if (hadError) {
        consecutiveErrors.set(name, (consecutiveErrors.get(name) ?? 0) + 1);
      } else {
        consecutiveErrors.set(name, 0);
      }

      let coaching = '';
      if (repeatedCall) {
        coaching += '\n[DICA: você repetiu exatamente a mesma chamada anterior. Mude de estratégia: use read_file com startLine/endLine e edite com replace_lines.]';
      }
      if ((consecutiveErrors.get(name) ?? 0) >= 2) {
        coaching += `\n[DICA: ${name} falhou ${consecutiveErrors.get(name)} vezes seguidas. Leia a mensagem de erro com atenção e use search_text/read_file ou replace_lines para corrigir.]`;
      }

      const finalOutput = `${output!}${coaching}${nearEndWarning}`;
      if (hasNativeCalls) {
        messages.push({ role: 'tool', tool_name: name, content: finalOutput });
      } else {
        messages.push({
          role: 'user',
          content: `Resultado de ${name}:\n${finalOutput}\nContinue executando a tarefa até concluir com finish_task.`,
        });
      }
    }
  }
  throw new AgentBlockedError('Limite de etapas do agente local atingido.');
  } finally {
    if (!completedSuccessfully && fileSnapshots.size > 0) {
      await rollbackUnverifiedEdits();
    }
  }
}

class AgentBlockedError extends Error {}
