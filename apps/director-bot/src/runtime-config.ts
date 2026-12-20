import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { withStudioState } from '../../../packages/studio-core/dist/src/index.js';

export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-r1:8b';

export type AgencyAiMode = 'auto' | 'deepseek_only';

export interface AgencyRuntimeConfig {
  aiMode: AgencyAiMode;
  deepseekModel: string;
  fallbackActive: boolean;
  fallbackReason: string | null;
  fallbackActivatedAt: string | null;
  fallbackUntil: string | null;
  activeSprintRoster?: string[];
  updatedAt: string;
  updatedBy: 'system' | 'director_telegram' | 'cronos';
}

function runtimeConfigPath(repoRoot: string): string {
  return path.join(path.resolve(repoRoot), 'studio', 'board', 'runtime-config.json');
}

function defaultDeepSeekModel(): string {
  return (
    process.env.DEEPSEEK_MODEL?.trim() ||
    process.env.OLLAMA_MODEL?.trim() ||
    DEFAULT_DEEPSEEK_MODEL
  );
}

export function isDeepSeekReasoningModel(model: string): boolean {
  return /deepseek-r1/i.test(model);
}

function createDefaultConfig(): AgencyRuntimeConfig {
  return {
    aiMode: 'auto',
    deepseekModel: defaultDeepSeekModel(),
    fallbackActive: false,
    fallbackReason: null,
    fallbackActivatedAt: null,
    fallbackUntil: null,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  };
}

export function isDeepSeekFallbackActive(
  cfg: AgencyRuntimeConfig,
  now = Date.now(),
): boolean {
  if (cfg.aiMode === 'deepseek_only') return true;
  if (!cfg.fallbackActive) return false;
  if (!cfg.fallbackUntil) return true;
  const untilMs = Date.parse(cfg.fallbackUntil);
  return Number.isFinite(untilMs) && untilMs > now;
}

export async function readAgencyRuntimeConfig(repoRoot: string): Promise<AgencyRuntimeConfig> {
  const file = runtimeConfigPath(repoRoot);
  try {
    const raw = await fs.readFile(file, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AgencyRuntimeConfig>;
    const aiMode: AgencyAiMode = parsed.aiMode === 'deepseek_only' ? 'deepseek_only' : 'auto';
    const activeSprintRoster = Array.isArray(parsed.activeSprintRoster)
      ? parsed.activeSprintRoster
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim())
      : undefined;
    return {
      aiMode,
      deepseekModel:
        typeof parsed.deepseekModel === 'string' && parsed.deepseekModel.trim()
          ? parsed.deepseekModel.trim()
          : defaultDeepSeekModel(),
      fallbackActive: Boolean(parsed.fallbackActive),
      fallbackReason: typeof parsed.fallbackReason === 'string' ? parsed.fallbackReason : null,
      fallbackActivatedAt:
        typeof parsed.fallbackActivatedAt === 'string' ? parsed.fallbackActivatedAt : null,
      fallbackUntil: typeof parsed.fallbackUntil === 'string' ? parsed.fallbackUntil : null,
      ...(activeSprintRoster && activeSprintRoster.length > 0 ? { activeSprintRoster } : {}),
      updatedAt:
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      updatedBy:
        parsed.updatedBy === 'director_telegram' || parsed.updatedBy === 'cronos'
          ? parsed.updatedBy
          : 'system',
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return createDefaultConfig();
    }
    return createDefaultConfig();
  }
}

async function writeAtomicJson(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf-8');
    await fs.rename(tmp, filePath);
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}

export async function writeAgencyRuntimeConfig(
  repoRoot: string,
  patch: Partial<Omit<AgencyRuntimeConfig, 'updatedAt'>>,
): Promise<AgencyRuntimeConfig> {
  return withStudioState(repoRoot, async () => {
    const current = await readAgencyRuntimeConfig(repoRoot);
    const next: AgencyRuntimeConfig = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await writeAtomicJson(runtimeConfigPath(repoRoot), next);
    return next;
  });
}

export async function markGeminiQuotaExhausted(
  repoRoot: string,
  reason: string,
  cooldownMinutes = 60,
): Promise<AgencyRuntimeConfig> {
  const now = Date.now();
  const safeReason = reason.trim().slice(0, 400) || 'Cota do Gemini esgotada.';
  return writeAgencyRuntimeConfig(repoRoot, {
    fallbackActive: true,
    fallbackReason: safeReason,
    fallbackActivatedAt: new Date(now).toISOString(),
    fallbackUntil: new Date(now + Math.max(1, cooldownMinutes) * 60_000).toISOString(),
    updatedBy: 'cronos',
  });
}

export async function clearGeminiFallback(
  repoRoot: string,
  updatedBy: 'system' | 'director_telegram' | 'cronos' = 'director_telegram',
): Promise<AgencyRuntimeConfig> {
  return writeAgencyRuntimeConfig(repoRoot, {
    fallbackActive: false,
    fallbackReason: null,
    fallbackActivatedAt: null,
    fallbackUntil: null,
    updatedBy,
  });
}
