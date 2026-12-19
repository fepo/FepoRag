import { StudioStore } from '../../../packages/studio-core/dist/src/index.js';
import { JevClient } from '../../../packages/studio-jev/dist/src/index.js';
import { loadConfig } from './config.js';
import { DirectorBotEngine } from './bot-engine.js';
import { TelegramClient } from './telegram.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  if (!cfg.telegramBotToken || !cfg.directorTelegramId) {
    console.error(
      '[director-bot] Configure TELEGRAM_BOT_TOKEN e DIRECTOR_TELEGRAM_ID em apps/director-bot/.env (copie de .env.example).',
    );
    process.exit(1);
  }

  const store = new StudioStore(cfg.repoRoot);
  const jev = new JevClient({
    apiKey: cfg.typesafeApiKey,
    baseUrl: cfg.typesafeBaseUrl,
    model: cfg.typesafeJevModel,
  });
  const telegram = new TelegramClient(cfg.telegramBotToken);
  const engine = new DirectorBotEngine({
    store,
    jev,
    telegram,
    directorTelegramId: cfg.directorTelegramId,
    stateFilePath: cfg.stateFilePath,
    geminiApiKey: cfg.geminiApiKey,
    openaiApiKey: cfg.openaiApiKey,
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
  console.log('[director-bot] Encerrado com segurança.');
}

main().catch((err) => {
  console.error('[director-bot] Erro fatal:', err);
  process.exit(1);
});
