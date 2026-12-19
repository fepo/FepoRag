export interface NoulCriteria {
  true: string;
  false: string;
}

export interface NoulQuestion {
  type: 'noul';
  instructions: string;
  criteria?: NoulCriteria;
}

export interface ChoiceQuestion<TKey extends string = string> {
  type: 'choice';
  instructions: string;
  criteria: Record<TKey, string>;
}

export interface ScoreQuestion {
  type: 'score';
  instructions: string;
  criteria: string[];
}

export type JevQuestion = NoulQuestion | ChoiceQuestion | ScoreQuestion;

export interface NoulAnswer {
  type: 'noul';
  noul: number;
}

export interface ChoiceAnswer<TKey extends string = string> {
  type: 'choice';
  choice: TKey;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface ScoreAnswer {
  type: 'score';
  score: number;
  confidence: number;
  legend?: Record<string, string>;
  probabilities?: Record<string, number>;
}

export type JevAnswer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

export type AnswerFor<Q extends JevQuestion> = Q extends NoulQuestion
  ? NoulAnswer
  : Q extends ChoiceQuestion<infer K>
    ? ChoiceAnswer<K>
    : Q extends ScoreQuestion
      ? ScoreAnswer
      : JevAnswer;

export interface JevUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface SystemOneResponse<TQuestions extends Record<string, JevQuestion>> {
  model: string;
  answers: { [K in keyof TQuestions]: AnswerFor<TQuestions[K]> };
  usage?: JevUsage;
}

export interface JevTelemetry {
  calls: number;
  fallbackCalls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedUsd: number;
  lastError: string | null;
}

export interface JevClientConfig {
  apiKey?: string | null;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

const DEFAULT_BASE_URL = 'https://api.typesafe.ai/v1/systemone';
const DEFAULT_MODEL = 'jev-latest';
// TypeSafe AI published input pricing: $0.042 per 1M input tokens ($0 output)
const USD_PER_INPUT_TOKEN = 0.042 / 1_000_000;

export function noul(instructions: string, criteria?: NoulCriteria): NoulQuestion {
  return criteria ? { type: 'noul', instructions, criteria } : { type: 'noul', instructions };
}

export function choice<TKey extends string>(
  instructions: string,
  criteria: Record<TKey, string>,
): ChoiceQuestion<TKey> {
  return { type: 'choice', instructions, criteria };
}

export function score(instructions: string, criteria: string[]): ScoreQuestion {
  return { type: 'score', instructions, criteria };
}

export class JevClient {
  private readonly apiKey: string | null;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly telemetry: JevTelemetry = {
    calls: 0,
    fallbackCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedUsd: 0,
    lastError: null,
  };

  constructor(config: JevClientConfig = {}) {
    const envKey = process.env.TYPESAFE_API_KEY?.trim() || null;
    this.apiKey = config.apiKey !== undefined ? (config.apiKey?.trim() || null) : envKey;
    this.baseUrl =
      config.baseUrl?.trim() || process.env.TYPESAFE_BASE_URL?.trim() || DEFAULT_BASE_URL;
    this.model = config.model?.trim() || process.env.TYPESAFE_JEV_MODEL?.trim() || DEFAULT_MODEL;
    this.timeoutMs = config.timeoutMs ?? 8000;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  recordFallback(reason?: string): void {
    this.telemetry.fallbackCalls += 1;
    if (reason) {
      this.telemetry.lastError = reason;
    }
  }

  getTelemetry(): JevTelemetry {
    return { ...this.telemetry };
  }

  async systemOne<TQuestions extends Record<string, JevQuestion>>(params: {
    state: string;
    questions: TQuestions;
    model?: string;
  }): Promise<SystemOneResponse<TQuestions>> {
    if (!this.apiKey) {
      throw new Error('TYPESAFE_API_KEY não configurada para chamadas ao Jev.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await this.fetchFn(this.baseUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: params.model ?? this.model,
          state: params.state,
          questions: params.questions,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const msg = `Jev HTTP ${res.status}: ${body.slice(0, 200)}`;
        this.telemetry.lastError = msg;
        throw new Error(msg);
      }

      const data = (await res.json()) as SystemOneResponse<TQuestions>;
      this.telemetry.calls += 1;
      const inTokens = data.usage?.input_tokens ?? Math.ceil(params.state.length / 4);
      const outTokens = data.usage?.output_tokens ?? 0;
      this.telemetry.inputTokens += inTokens;
      this.telemetry.outputTokens += outTokens;
      this.telemetry.estimatedUsd += inTokens * USD_PER_INPUT_TOKEN;
      this.telemetry.lastError = null;
      return data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.telemetry.lastError = msg;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}
