import type { LocalAgentOptions, LocalAgentResult } from './ollama-agent.js';
import { DEFAULT_DEEPSEEK_MODEL, isDeepSeekReasoningModel } from './runtime-config.js';
import {
  callDeepSeekWithCascade,
  callLocalModelsWithFallback,
  resolveCloudDeepSeekProviders,
} from './deepseek-provider.js';

/**
 * Consultor local (opt-in) para os papéis de planejamento e revisão do Tech Lead.
 * Faz somente uma chamada de chat, sem ferramentas: não lê nem escreve arquivos.
 * O prompt já chega pronto do chamador (planStudioWork/assessAutonomousTask).
 */

export function extractConsultantJson(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('Consultor local retornou resposta vazia.');
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const unclosedThink = text.indexOf('<think>');
  if (unclosedThink >= 0) text = text.slice(0, unclosedThink);
  text = text.trim();
  if (!text) throw new Error('Consultor local retornou resposta vazia.');
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) text = fenced[1].trim();
  try {
    JSON.parse(text);
    return text.slice(0, 20000);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const candidate = text.slice(start, end + 1);
      try {
        JSON.parse(candidate);
        return candidate.slice(0, 20000);
      } catch {
        // cai no erro abaixo
      }
    }
    throw new Error('Consultor local não devolveu JSON válido.');
  }
}

function integerEnv(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isInteger(value) ? value : undefined;
}

export async function runOllamaConsultant(options: LocalAgentOptions & { readOnly: true }): Promise<LocalAgentResult> {
  const baseUrl = (options.baseUrl ?? process.env.OLLAMA_BASE_URL?.trim() ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
  const model =
    options.model ??
    process.env.OLLAMA_CONSULTANT_MODEL?.trim() ??
    process.env.DEEPSEEK_MODEL?.trim() ??
    process.env.OLLAMA_MODEL?.trim() ??
    DEFAULT_DEEPSEEK_MODEL;
  const isDeepSeek = isDeepSeekReasoningModel(model);
  const numCtx = integerEnv('OLLAMA_CONSULTANT_NUM_CTX') ?? integerEnv('OLLAMA_NUM_CTX') ?? (isDeepSeek ? 12288 : 16384);
  const contextChars = integerEnv('OLLAMA_CONSULTANT_MAX_CHARS') ?? Math.max(4000, Math.min(120000, Math.floor(numCtx * 2.5)));
  const timeout = integerEnv('OLLAMA_CONSULTANT_TIMEOUT_MS') ?? 10 * 60 * 1000;
  const fetchFn = options.fetchFn ?? fetch;
  const prompt = options.prompt.length > contextChars
    ? options.prompt.slice(0, contextChars) + '\n[contexto truncado para caber no orçamento local]'
    : options.prompt;

  const systemPrompt = [
    'Você é Orion, Arquiteto e Tech Lead do FepoRag Studio.',
    'Antes de emitir o JSON final, raciocine cuidadosamente sobre a causa raiz, confirme se cada caminho de arquivo citado existe na lista fornecida e garanta critérios de aceitação objetivos e verificáveis.',
    'Responda em português brasileiro, entregando somente um objeto JSON válido no esquema pedido, sem markdown extra e sem texto fora do JSON. Não execute comandos nem edite arquivos.',
  ].join(' ');

  const messages: Array<{ role: string; content: string }> = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: prompt },
  ];

  const callSingleLocal = async (targetModel: string) => {
    const targetIsDeepSeek = isDeepSeekReasoningModel(targetModel);
    const payload: Record<string, unknown> = targetIsDeepSeek
      ? {
          model: targetModel,
          stream: false,
          think: true,
          messages,
          options: { num_ctx: numCtx, temperature: 0.6, top_p: 0.95, num_predict: 4096 },
        }
      : {
          model: targetModel,
          stream: false,
          format: 'json',
          think: false,
          messages,
          options: { num_ctx: numCtx, temperature: 0.1, num_predict: 1800 },
        };

    const response = await fetchFn(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error(`Ollama HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const data = (await response.json()) as { message?: { content?: unknown } };
    const rawContent = String(data.message?.content ?? '');

    try {
      const summary = extractConsultantJson(rawContent);
      return { message: { role: 'assistant' as const, content: summary }, model: targetModel };
    } catch (firstErr) {
      if (!targetIsDeepSeek) throw firstErr;
      const rawSnippet = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().slice(0, 4000);
      const repairUserContent = rawSnippet
        ? `Erro ao validar JSON: ${firstErr instanceof Error ? firstErr.message : String(firstErr)}\n\nSaída anterior:\n${rawSnippet}\n\nDevolva apenas o objeto JSON válido corrigido.`
        : `A tentativa anterior com raciocínio retornou resposta vazia ou truncada. Responda agora diretamente com SOMENTE o objeto JSON válido pedido abaixo, sem texto fora do JSON:\n\n${prompt.slice(0, Math.min(prompt.length, 16000))}`;
      const repairPayload: Record<string, unknown> = {
        model: targetModel,
        stream: false,
        format: 'json',
        think: false,
        messages: [
          {
            role: 'system',
            content: 'Corrija a saída anterior para retornar SOMENTE um objeto JSON válido no esquema solicitado, sem nenhum texto fora do JSON.',
          },
          { role: 'user', content: repairUserContent },
        ],
        options: { num_ctx: numCtx, temperature: 0.1, num_predict: 2048 },
      };
      const repairRes = await fetchFn(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(repairPayload),
        signal: AbortSignal.timeout(Math.min(180000, timeout)),
      });
      if (!repairRes.ok) throw firstErr;
      const repairData = (await repairRes.json()) as { message?: { content?: unknown } };
      const summary = extractConsultantJson(repairData.message?.content);
      return { message: { role: 'assistant' as const, content: summary }, model: targetModel };
    }
  };

  const cloudProviders = resolveCloudDeepSeekProviders();
  const cascaded = await callDeepSeekWithCascade({
    cloudProviders,
    allowCloud: cloudProviders.length > 0 && (options.allowCloud ?? true),
    messages: messages as Array<{ role: 'system' | 'user'; content: string }>,
    jsonMode: true,
    temperature: 0.15,
    maxTokens: 3072,
    timeoutMs: Math.min(180000, timeout),
    fetchFn,
    validateResponse: (res) => {
      extractConsultantJson(res.message.content);
    },
    localCall: () =>
      callLocalModelsWithFallback(model, baseUrl, callSingleLocal, { fetchFn }),
  });
  const summary = extractConsultantJson(cascaded.message.content);
  return {
    summary,
    files: [],
    checks: [],
    model: cascaded.model,
    promptTokens: cascaded.promptTokens,
    completionTokens: cascaded.completionTokens,
  };
}
