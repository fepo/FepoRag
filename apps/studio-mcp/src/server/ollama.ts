function stripThinkBlocks(text: string): string {
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const unclosed = cleaned.indexOf('<think>');
  if (unclosed >= 0) cleaned = cleaned.slice(0, unclosed);
  return cleaned.trim();
}

export async function askLocalModel(
  department: string,
  prompt: string,
  context?: string,
  requestedModel?: string,
): Promise<string> {
  const baseUrl = (process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const primaryModel =
    requestedModel?.trim() ||
    process.env.DEEPSEEK_MODEL?.trim() ||
    process.env.OLLAMA_MODEL?.trim() ||
    'deepseek-r1:8b';
  const envNumCtx = Number(process.env.OLLAMA_NUM_CTX);
  const candidates = [...new Set([primaryModel, 'qwen2.5-coder:7b', 'deepseek-r1:8b', 'qwen3:8b'])];
  let lastError: unknown;
  for (const model of candidates) {
    const isDeepSeek = /deepseek-r1/i.test(model);
    const numCtx = Number.isInteger(envNumCtx) && envNumCtx >= 4096 ? envNumCtx : isDeepSeek ? 12288 : 8192;
    const body: Record<string, unknown> = {
      model,
      stream: false,
      messages: [
        {
          role: 'system',
          content: [
            `Você é um especialista sênior auxiliando o departamento ${department} do FepoRag Studio.`,
            'Responda em português brasileiro com rigor técnico, objetividade e passos verificáveis.',
            'Cite caminhos de arquivos e símbolos reais quando presentes no contexto; não invente APIs nem complete lacunas com suposições.',
          ].join(' '),
        },
        { role: 'user', content: context ? `${prompt}\n\nContexto fornecido:\n${context}` : prompt },
      ],
      options: isDeepSeek
        ? { num_ctx: numCtx, num_predict: 3072, temperature: 0.6, top_p: 0.95 }
        : { num_ctx: numCtx, num_predict: 1536, temperature: 0.2 },
    };
    if (isDeepSeek) {
      body.think = true;
    } else if (model.toLowerCase().startsWith('qwen3')) {
      body.think = false;
    }
    try {
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180000),
      });
      if (!response.ok) throw new Error(`Ollama HTTP ${response.status} (modelo: ${model}).`);
      const result = (await response.json()) as { message?: { content?: string } };
      const raw = result.message?.content ?? '';
      const cleaned = stripThinkBlocks(raw) || raw.trim();
      if (!cleaned) throw new Error(`Ollama retornou resposta vazia (modelo: ${model}).`);
      return cleaned;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/ECONNREFUSED|ENOTFOUND|fetch failed/i.test(msg)) break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Ollama indisponível ou tempo de resposta excedido.');
}
