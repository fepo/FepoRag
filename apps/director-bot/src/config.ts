import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface DirectorBotConfig {
  repoRoot: string;
  stateFilePath: string;
  telegramBotToken: string;
  directorTelegramId: string;
  typesafeApiKey: string | null;
  typesafeBaseUrl?: string;
  typesafeJevModel?: string;
  geminiApiKey: string | null;
  openaiApiKey: string | null;
  watchIntervalMs: number;
  pollTimeoutSec: number;
  cronosMaxConcurrent: number;
  cronosStaleMinutes: number;
}

/**
 * Minimal zero-dependency .env parser; never overrides already-defined process.env keys.
 */
export function loadDotEnv(envPaths: string[]): void {
  for (const envPath of envPaths) {
    if (!fs.existsSync(envPath)) continue;
    const raw = fs.readFileSync(envPath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

export function resolveRepoRoot(): string {
  const arg = process.argv.find((a) => a.startsWith('--repo='));
  if (arg) return path.resolve(arg.slice('--repo='.length));
  if (process.env.FEPORAG_REPO_ROOT?.trim()) {
    return path.resolve(process.env.FEPORAG_REPO_ROOT.trim());
  }
  return path.resolve(__dirname, '../../..');
}

export function loadConfig(): DirectorBotConfig {
  const defaultRoot = resolveRepoRoot();
  loadDotEnv([
    path.join(defaultRoot, 'apps', 'director-bot', '.env'),
    path.join(defaultRoot, '.env'),
  ]);

  const repoRoot = resolveRepoRoot();
  const stateFilePath = path.join(repoRoot, 'apps', 'director-bot', '.state.json');

  return {
    repoRoot,
    stateFilePath,
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN?.trim() ?? '',
    directorTelegramId: process.env.DIRECTOR_TELEGRAM_ID?.trim() ?? '',
    typesafeApiKey: process.env.TYPESAFE_API_KEY?.trim() || null,
    typesafeBaseUrl: process.env.TYPESAFE_BASE_URL?.trim() || undefined,
    typesafeJevModel: process.env.TYPESAFE_JEV_MODEL?.trim() || undefined,
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
    openaiApiKey: process.env.OPENAI_API_KEY?.trim() || null,
    watchIntervalMs: Number(process.env.WATCH_INTERVAL_MS ?? '4000') || 4000,
    pollTimeoutSec: Number(process.env.TELEGRAM_POLL_TIMEOUT_SEC ?? '25') || 25,
    cronosMaxConcurrent: Number(process.env.CRONOS_MAX_CONCURRENT ?? '3') || 3,
    cronosStaleMinutes: Number(process.env.CRONOS_STALE_MINUTES ?? '30') || 30,
  };
}
