# FepoRag Director Bot (`FepoBot`) + Cronos Auto-Dispatcher

Controle remoto do **FepoRag Studio** pelo celular (Telegram) + motor de economia de tokens com **Jev (TypeSafe AI)** + despacho automático via Antigravity `ConversationService`.

## 1. Configuração em 60 segundos

1. Crie um bot no Telegram falando com `@BotFather` (`/newbot`) e copie o token.
2. Descubra seu ID numérico falando com `@userinfobot`.
3. Copie `.env.example` para `.env` dentro de `apps/director-bot/`:
   ```powershell
   Copy-Item apps/director-bot/.env.example apps/director-bot/.env
   ```
4. Preencha:
   - `TELEGRAM_BOT_TOKEN`
   - `DIRECTOR_TELEGRAM_ID` *(whitelist estrita — o bot ignora qualquer outro ID)*
   - `TYPESAFE_API_KEY` *(opcional: sem chave, usa fallback determinístico local)*
   - `GEMINI_API_KEY` ou `OPENAI_API_KEY` *(opcional: ativa transcrição de mensagens de voz)*

## 2. Subir o Bot no Celular

```powershell
npm --workspace=@feporag/studio-core run build
npm --workspace=@feporag/studio-jev run build
npm --prefix apps/director-bot run build
npm --prefix apps/director-bot run start:bot
```

O bot atua como **CTO da agência** no Telegram:
- Monitora `studio/inbox-director/items.json` e `studio/showcases/items.json` enviando cartões com botões inline (`✅ Aprovar`, `❌ Rejeitar`, `✏️ Pedir ajustes`).
- Monitora o progresso real do Kanban e dos departamentos ao vivo e usa o **Jev** (`evaluateProgressWorthReporting`) para enviar **📊 Relatórios do CTO** proativos sempre que houver avanço relevante (entregas em revisão/concluídas, marcos de Milestone ou alerta de travamento), sem gerar spam.
- Aceita `/cto` (ou `/relatorio`) a qualquer momento para briefing executivo sob demanda.

## 3. Ligar o Despacho Contínuo (Cronos no Antigravity)

Para a agência continuar despachando novas conversas automaticamente após suas aprovações pelo celular, crie uma automação recorrente no Antigravity (usando `/automation` ou `/schedule`, ex.: a cada 3 minutos) com a instrução:

> Execute `node apps/director-bot/dist/cronos-dispatcher.js --once --json` na raiz do workspace `FepoRag` e só reporte se houver erro ou nova escalada na Inbox.

Nesse ambiente, o Antigravity injeta `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN` e `ANTIGRAVITY_PROJECT_ID`, permitindo ao Cronos:
- Respeitar a **Regra Sagrada do Foco Ininterrupto** (`probeLiveActivity` nunca interrompe agentes `verified_active`).
- Escolher o tier de modelo (`flash_lite`, `flash`, `pro`) e podar o contexto via **Jev** antes de chamar `ConversationService/CreateConversation`.
- Detectar agentes travados em loop e escalar alerta direto pro seu celular.

## 4. Modo OpenClaw (opcional)

Se quiser plugar o **OpenClaw** diretamente no MCP server existente do estúdio, inicie o `apps/studio-mcp` com a flag exclusiva de Diretor:

```powershell
node apps/studio-mcp/dist/server.mjs --repo=C:/Users/felip_yfvz46c/Desktop/FepoRag --director-mode
```

> Nunca passe `--director-mode` para agentes executores; essa flag expõe `director_resolve_inbox` e `director_review_showcase` apenas para o canal autenticado do Diretor.
