import fs from 'node:fs';
import path from 'node:path';
import { StudioStore } from '../../../packages/studio-core/dist/src/index.js';
import { JevClient } from '../../../packages/studio-jev/dist/src/index.js';
import { loadConfig } from './config.js';
import { DirectorBotEngine } from './bot-engine.js';
import { TelegramClient } from './telegram.js';
import { runConfiguredCronosCycle } from './cronos-dispatcher.js';
import { planStudioWork } from './autonomy.js';
import { ensureOllamaModel } from './ollama-agent.js';
import { runOllamaConsultant } from './ollama-consultant.js';
import { readAgencyRuntimeConfig } from './runtime-config.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

function acquireSingleInstanceLock(repoRoot: string): () => void {
  const lockDir = path.join(repoRoot, 'studio', 'board');
  const lockPath = path.join(lockDir, 'director-bot.lock');
  fs.mkdirSync(lockDir, { recursive: true });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
      fs.closeSync(fd);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        try {
          const raw = fs.readFileSync(lockPath, 'utf8');
          const data = JSON.parse(raw) as { pid?: number };
          if (data.pid === process.pid) fs.unlinkSync(lockPath);
        } catch {
          // lock já removido ou inacessível
        }
      };
      process.on('exit', release);
      return release;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
      try {
        const raw = fs.readFileSync(lockPath, 'utf8');
        const data = JSON.parse(raw) as { pid?: number; startedAt?: string };
        if (data.pid && isProcessAlive(data.pid)) {
          console.error(
            `[director-bot] Outra instância já está ativa (PID ${data.pid}, iniciada em ${data.startedAt ?? '?'}). Encerrando duplicata.`,
          );
          process.exit(0);
        }
      } catch {
        // lock corrompido ou ilegível — remove e tenta de novo
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignorar corrida
      }
    }
  }
  throw new Error(`Não foi possível adquirir o lock em ${lockPath}.`);
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  if (!cfg.telegramBotToken || !cfg.directorTelegramId) {
    console.error(
      '[director-bot] Configure TELEGRAM_BOT_TOKEN e DIRECTOR_TELEGRAM_ID em apps/director-bot/.env (copie de .env.example).',
    );
    process.exit(1);
  }

  const releaseLock = acquireSingleInstanceLock(cfg.repoRoot);

  const store = new StudioStore(cfg.repoRoot);
  const jev = new JevClient({
    apiKey: cfg.typesafeApiKey,
    baseUrl: cfg.typesafeBaseUrl,
    model: cfg.typesafeJevModel,
  });
  const telegram = new TelegramClient(cfg.telegramBotToken);
  const localBaseUrl = process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434';
  const engine = new DirectorBotEngine({
    store,
    jev,
    telegram,
    directorTelegramId: cfg.directorTelegramId,
    stateFilePath: cfg.stateFilePath,
    geminiApiKey: cfg.geminiApiKey,
    openaiApiKey: cfg.openaiApiKey,
    runCronosNow: () =>
      runConfiguredCronosCycle({
        store,
        jev,
        maxConcurrent: cfg.cronosMaxConcurrent,
        staleMinutes: cfg.cronosStaleMinutes,
      }),
    planSprintNow: async () => {
      const runtimeCfg = await readAgencyRuntimeConfig(cfg.repoRoot);
      const model = process.env.OLLAMA_CONSULTANT_MODEL?.trim() || runtimeCfg.deepseekModel;
      return planStudioWork(store, (opts) =>
        runOllamaConsultant({ ...opts, model, baseUrl: localBaseUrl }),
      );
    },
    checkOllamaStatus: async (model) => {
      try {
        await ensureOllamaModel(model, localBaseUrl);
        return { ok: true, detail: `Modelo ${model} pronto` };
      } catch (err) {
        return { ok: false, detail: err instanceof Error ? err.message : String(err) };
      }
    },
  });

  await engine.init();
  console.log(
    `[director-bot] FepoBot ativo em ${cfg.repoRoot} | Diretor=${cfg.directorTelegramId} | Jev=${jev.isConfigured() ? 'API' : 'fallback local'}`,
  );

  let running = true;
  const stop = () => {
    running = false;
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  // Studio watcher loop (pushes new Inbox & Showcase cards to phone)
  const watchTimer = setInterval(() => {
    void engine.pollStudioNotifications().catch((err) => {
      console.error('[director-bot] Erro no watcher de studio/:', err);
    });
  }, cfg.watchIntervalMs);

  // Initial scan on boot
  await engine.pollStudioNotifications().catch((err) => {
    console.error('[director-bot] Erro na varredura inicial:', err);
  });

  // Telegram long-polling loop
  while (running) {
    try {
      const updates = await telegram.getUpdates(engine.getLastUpdateId(), cfg.pollTimeoutSec);
      for (const update of updates) {
        await engine.handleUpdate(update);
      }
    } catch (err) {
      if (!running) break;
      console.error('[director-bot] Erro no long-polling Telegram:', err);
      await sleep(3000);
    }
  }

  clearInterval(watchTimer);
  releaseLock();
  console.log('[director-bot] Encerrado com segurança.');
}

main().catch((err) => {
  console.error('[director-bot] Erro fatal:', err);
  process.exit(1);
});
