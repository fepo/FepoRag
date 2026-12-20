export interface CloudDeepSeekProvider {
  id: 'openrouter' | 'nvidia' | 'custom';
  label: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
  extraHeaders?: Record<string, string>;
}

export interface NormalizedToolCall {
  id?: string;
  function: {
    name: string;
    arguments: Record<string, unknown> | string;
  };
}

export interface NormalizedChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: NormalizedToolCall[];
  tool_name?: string;
  tool_call_id?: string;
}

export interface NormalizedChatResponse {
  message: NormalizedChatMessage;
  promptTokens: number;
  completionTokens: number;
  model: string;
  provider: string;
}

export interface CloudChatOptions {
  provider: CloudDeepSeekProvider;
  model: string;
  messages: NormalizedChatMessage[];
  tools?: Array<{ type: 'function'; function: Record<string, unknown> }>;
  jsonMode?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface DeepSeekCascadeOptions {
  cloudProviders?: CloudDeepSeekProvider[];
  allowCloud?: boolean;
  messages: NormalizedChatMessage[];
  tools?: Array<{ type: 'function'; function: Record<string, unknown> }>;
  jsonMode?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  validateResponse?: (response: NormalizedChatResponse) => void;
  localCall: () => Promise<{
    message: NormalizedChatMessage;
    promptTokens?: number;
    completionTokens?: number;
    model: string;
  }>;
}

const DEFAULT_LOCAL_FALLBACK_MODELS = ['qwen2.5-coder:7b', 'deepseek-r1:8b', 'qwen3:8b'];

export async function listInstalledOllamaModels(
  baseUrl = 'http://127.0.0.1:11434',
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  try {
    const res = await fetchFn(`${baseUrl.replace(/\/+$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    return uniqueNonEmpty((data.models ?? []).map((entry) => entry?.name));
  } catch {
    return [];
  }
}

export function buildLocalModelCascade(
  primaryModel: string,
  installedModels: string[] = [],
): string[] {
  const normalized = (name: string) => (name.includes(':') ? name : `${name}:latest`);
  const preferred = uniqueNonEmpty([primaryModel, ...DEFAULT_LOCAL_FALLBACK_MODELS]);
  if (installedModels.length === 0) return preferred;
  const installedSet = new Set(installedModels.map(normalized));
  const preferredInstalled = preferred.filter((m) => installedSet.has(normalized(m)));
  return uniqueNonEmpty([...preferredInstalled, ...installedModels]);
}

export async function callLocalModelsWithFallback<T>(
  primaryModel: string,
  baseUrl: string,
  callModel: (model: string) => Promise<T>,
  options?: { fetchFn?: typeof fetch; installedModels?: string[] },
): Promise<T> {
  const installed = options?.installedModels ?? (await listInstalledOllamaModels(baseUrl, options?.fetchFn));
  const candidates = buildLocalModelCascade(primaryModel, installed);
  let lastErr: unknown;
  for (const model of candidates) {
    try {
      return await callModel(model);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Connection refused / Ollama down affects every local model identically.
      if (/Ollama indisponível|ECONNREFUSED|ENOTFOUND/i.test(msg)) break;
      console.warn(`[local-cascade] Falha em ollama/${model}, tentando próximo modelo local: ${msg.slice(0, 180)}`);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? 'Nenhum modelo local respondeu.'));
}

function uniqueNonEmpty(items: Array<string | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const val = raw?.trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function resolveCloudDeepSeekProviders(
  env: NodeJS.ProcessEnv = process.env,
): CloudDeepSeekProvider[] {
  const providers: CloudDeepSeekProvider[] = [];

  const customKey = env.DEEPSEEK_CLOUD_API_KEY?.trim();
  const customUrl = env.DEEPSEEK_CLOUD_BASE_URL?.trim();
  if (customKey && customUrl) {
    providers.push({
      id: 'custom',
      label: 'DeepSeek Cloud',
      baseUrl: customUrl.replace(/\/+$/, ''),
      apiKey: customKey,
      models: uniqueNonEmpty([env.DEEPSEEK_CLOUD_MODEL, 'deepseek-r1']),
    });
  }

  const nvidiaKey = env.NVIDIA_API_KEY?.trim();
  if (nvidiaKey) {
    providers.push({
      id: 'nvidia',
      label: 'NVIDIA NIM Free',
      baseUrl: (env.NVIDIA_BASE_URL?.trim() || 'https://integrate.api.nvidia.com/v1').replace(/\/+$/, ''),
      apiKey: nvidiaKey,
      models: uniqueNonEmpty([
        env.NVIDIA_DEEPSEEK_MODEL,
        'qwen/qwen4-35b-a3b',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia/nemotron-3.5-lightning-30b-a3b',
      ]),
    });
  }

  const openRouterKey = env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) {
    providers.push({
      id: 'openrouter',
      label: 'OpenRouter 671B Free',
      baseUrl: (env.OPENROUTER_BASE_URL?.trim() || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
      apiKey: openRouterKey,
      models: uniqueNonEmpty([
        env.OPENROUTER_DEEPSEEK_MODEL,
        'nvidia/nemotron-3.5-lightning:free',
        'z-ai/glm-5.3:free',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      ]),
      extraHeaders: {
        'HTTP-Referer': 'https://feporag.local',
        'X-Title': 'FepoRag Studio',
      },
    });
  }

  return providers;
}

export function describeDeepSeekCascade(
  localModel: string,
  env: NodeJS.ProcessEnv = process.env,
): { hasCloud: boolean; summary: string; providers: string[] } {
  const cloud = resolveCloudDeepSeekProviders(env);
  if (cloud.length === 0) {
    return {
      hasCloud: false,
      summary: `Local ${localModel} (adicione OPENROUTER_API_KEY ou NVIDIA_API_KEY no .env para ativar DeepSeek 671B grátis)`,
      providers: [],
    };
  }
  const labels = cloud.map((p) => `${p.label} [${p.models[0]}]`);
  return {
    hasCloud: true,
    summary: `${labels.join(' → ')} → Local ${localModel}`,
    providers: labels,
  };
}

function toOpenAIMessages(messages: NormalizedChatMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const pendingIdsByName = new Map<string, string[]>();
  let generatedSeq = 0;

  for (const msg of messages) {
    if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
      const normalizedCalls = msg.tool_calls.map((call) => {
        const id = call.id || `call_${++generatedSeq}`;
        const name = call.function.name;
        const queue = pendingIdsByName.get(name) ?? [];
        queue.push(id);
        pendingIdsByName.set(name, queue);
        const argsStr =
          typeof call.function.arguments === 'string'
            ? call.function.arguments
            : JSON.stringify(call.function.arguments ?? {});
        return {
          id,
          type: 'function',
          function: {
            name,
            arguments: argsStr,
          },
        };
      });
      out.push({
        role: 'assistant',
        content: msg.content || null,
        tool_calls: normalizedCalls,
      });
      continue;
    }

    if (msg.role === 'tool') {
      const queue = msg.tool_name ? pendingIdsByName.get(msg.tool_name) : undefined;
      const callId = msg.tool_call_id || queue?.shift();
      if (callId) {
        out.push({
          role: 'tool',
          tool_call_id: callId,
          content: msg.content,
        });
      } else {
        out.push({
          role: 'user',
          content: `Resultado da ferramenta${msg.tool_name ? ` ${msg.tool_name}` : ''}:\n${msg.content}`,
        });
      }
      continue;
    }

    out.push({
      role: msg.role,
      content: msg.content,
    });
  }

  return out;
}

export async function callOpenAICompatibleChat(
  options: CloudChatOptions,
): Promise<NormalizedChatResponse> {
  const { provider, model, messages, tools, jsonMode = false, temperature = 0.15, maxTokens = 3072, timeoutMs = 240_000 } = options;
  const fetchFn = options.fetchFn ?? fetch;

  const payload: Record<string, unknown> = {
    model,
    messages: toOpenAIMessages(messages),
    stream: false,
    temperature,
    max_tokens: maxTokens,
  };
  if (tools && tools.length > 0) {
    payload.tools = tools;
  } else if (jsonMode) {
    payload.response_format = { type: 'json_object' };
  }

  const res = await fetchFn(`${provider.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey}`,
      ...(provider.extraHeaders ?? {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${provider.label} HTTP ${res.status} (${model}): ${body.slice(0, 220)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        role?: string;
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string | Record<string, unknown> };
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    model?: string;
  };

  const rawMsg = data.choices?.[0]?.message;
  if (!rawMsg) {
    throw new Error(`${provider.label} (${model}) retornou resposta vazia.`);
  }

  const content = typeof rawMsg.content === 'string' ? rawMsg.content : '';
  const toolCalls: NormalizedToolCall[] = Array.isArray(rawMsg.tool_calls)
    ? rawMsg.tool_calls
        .filter((tc) => typeof tc?.function?.name === 'string' && tc.function.name.trim().length > 0)
        .map((tc) => ({
          id: typeof tc.id === 'string' && tc.id.trim() ? tc.id : undefined,
          function: {
            name: tc.function!.name!.trim(),
            arguments: tc.function?.arguments ?? {},
          },
        }))
    : [];

  if (!content.trim() && toolCalls.length === 0) {
    throw new Error(`${provider.label} (${model}) retornou conteúdo vazio.`);
  }

  return {
    message: {
      role: 'assistant',
      content,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    },
    promptTokens: Number(data.usage?.prompt_tokens) || 0,
    completionTokens: Number(data.usage?.completion_tokens) || 0,
    model: `${provider.id}:${data.model || model}`,
    provider: provider.id,
  };
}

const providerCooldownUntil = new Map<string, number>();
const modelCooldownUntil = new Map<string, number>();

export function resetDeepSeekProviderCooldowns(): void {
  providerCooldownUntil.clear();
  modelCooldownUntil.clear();
}

export async function callDeepSeekWithCascade(
  options: DeepSeekCascadeOptions,
): Promise<NormalizedChatResponse> {
  const now = Date.now();
  const providers = options.allowCloud === false
    ? []
    : (options.cloudProviders ?? []).filter((p) => (providerCooldownUntil.get(p.id) ?? 0) <= now);
  const errors: string[] = [];

  for (const provider of providers) {
    for (const model of provider.models) {
      const modelKey = `${provider.id}:${model}`;
      if ((modelCooldownUntil.get(modelKey) ?? 0) > Date.now()) continue;
      try {
        const response = await callOpenAICompatibleChat({
          provider,
          model,
          messages: options.messages,
          tools: options.tools,
          jsonMode: options.jsonMode,
          temperature: options.temperature,
          maxTokens: options.maxTokens,
          timeoutMs: options.timeoutMs,
          fetchFn: options.fetchFn,
        });
        options.validateResponse?.(response);
        return response;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${modelKey}: ${msg.slice(0, 120)}`);
        if (/free-models-per-day|rate limit exceeded.*per[- ]day|daily.*quota/i.test(msg)) {
          providerCooldownUntil.set(provider.id, Date.now() + 15 * 60_000);
          console.warn(`[deepseek-cascade] ${provider.id} atingiu limite diário (HTTP 429) — em cooldown por 15 min, usando próximo fallback.`);
          break;
        }
        if (/HTTP (?:401|403)\b/i.test(msg)) {
          providerCooldownUntil.set(provider.id, Date.now() + 30 * 60_000);
          console.warn(`[deepseek-cascade] ${provider.id} recusou autenticação — em cooldown por 30 min, usando próximo fallback.`);
          break;
        }
        if (/HTTP 404\b/i.test(msg)) {
          modelCooldownUntil.set(modelKey, Date.now() + 30 * 60_000);
        } else {
          modelCooldownUntil.set(modelKey, Date.now() + 2 * 60_000);
        }
        console.warn(`[deepseek-cascade] Falha em ${provider.id}/${model}, tentando próximo fallback: ${msg.slice(0, 180)}`);
      }
    }
  }

  try {
    const local = await options.localCall();
    return {
      message: local.message,
      promptTokens: local.promptTokens ?? 0,
      completionTokens: local.completionTokens ?? 0,
      model: local.model,
      provider: 'ollama',
    };
  } catch (localErr) {
    const localMsg = localErr instanceof Error ? localErr.message : String(localErr);
    if (errors.length === 0) throw localErr;
    throw new Error(`Todos os modelos da cascata falharam. Cloud: ${errors.slice(-3).join(' | ')} | Local: ${localMsg}`);
  }
}
