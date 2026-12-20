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

## 5. Revisão e autonomia

O Cronos revisa entregas em `review` que foram enviadas com `studio_submit_task` ou pelo executor local. Dependências são liberadas após `done`. Cards antigos em `done` continuam válidos.

- Na criação de uma tarefa, use `reviewPolicy: "technical"` e `verificationChecks` somente quando os critérios de aceitação puderem ser comprovados por esses comandos. Os valores disponíveis são `typecheck`, `test`, `validate:content` e `qa`.
- Para tarefas existentes sem entrega, o Diretor pode usar `director_configure_task_review` no MCP em modo Diretor. Sem política explícita, o aceite exige o Diretor.
- O Cronos executa as verificações novamente e compara o conteúdo dos arquivos. Uma falha retorna a tarefa ao backlog com o motivo. Após duas novas tentativas, a Inbox recebe a pendência.
- Use `director_approve_task` para concluir uma tarefa que exige aceite humano. Decisões criativas, alterações dos pilares, identidade e fechamento de Milestone continuam com o Diretor. Orion coordena conflitos de contrato entre áreas.
- Cada entrega local registra duração e estimativa de custo do roteamento JEV quando disponível. O custo dos executores externos depende da telemetria do provedor.

## 6. Ciclo contínuo e worktrees

Após compilar `studio-core`, `studio-jev` e o bot conforme a seção 2, execute na raiz

```powershell
npm --prefix apps/director-bot run cronos:watch
```

O intervalo padrão é 180 segundos. `CRONOS_INTERVAL_SECONDS` altera o intervalo, com mínimo de 30. O processo não sobrepõe ciclos e encerra após duas falhas consecutivas. Use `cronos:dry` para simular um ciclo sem despachar. O último ciclo concluído aparece no relatório `/cto`.

Para executar de forma isolada, defina `CRONOS_WORKTREES=1` no ambiente do processo. Nesse modo, tarefas locais usam worktrees de `HEAD` e Codex pode executar tarefas de departamentos distintos em paralelo, respeitando `CRONOS_MAX_CONCURRENT`. Qwen continua serializado. A preparação prioriza o cache do npm e consulta o registro quando necessário, sem alterar o lockfile. A integração compara os arquivos com a base antes de escrever e preserva a worktree em caso de conflito. Alterações locais fora da base não aparecem no checkout isolado. A revisão roda novamente no projeto principal.

O modo fica desligado por padrão. O despacho pelo Antigravity continua disponível no modo normal. O processo contínuo precisa ser iniciado pelo operador ou por um agendador já configurado.

## 7. Decisões por departamento

| Departamento | Decide dentro da tarefa | Encaminha |
| --- | --- | --- |
| Orion | Contratos internos e sequência técnica | Mudanças nos pilares e fechamento de Milestone ao Diretor |
| Kael | Implementação e testes da simulação | Alterações de contrato a Orion |
| Lyra e Vega | Implementação visual e interação conforme a direção aprovada | Nova direção estética ao Diretor |
| Soren | Dados e ajustes dentro do balanceamento aprovado | Lore e mudanças de progressão ao Diretor |
| Nora | Verificações técnicas e pedidos de correção | Critérios sem prova a Orion ou ao Diretor |
| Cronos, Aegis e Iris | Despacho e relatórios dentro do escopo do cargo | Conflitos aos responsáveis pelos arquivos |

## 8. Planejamento autônomo contínuo

No modo contínuo, o Cronos consulta o Codex como Tech Lead quando há menos de três tarefas abertas. Orion propõe tarefas incrementais da milestone ativa, com arquivos exatos, critérios e dependências. O Cronos valida a propriedade dos arquivos e evita duplicação e alterações locais preexistentes. O planejamento é repetido no máximo a cada 30 minutos.

As tarefas são executadas em worktrees. A revisão exige os testes configurados e uma consulta independente ao Tech Lead. Falhas isoladas podem ser repetidas até três tentativas. Alterações locais conflitantes e decisões estratégicas seguem para a Inbox. Pilares, identidades e fechamento de milestone continuam sob aprovação do Diretor.

O estado do último planejamento fica em `studio/board/autonomy-state.json` e aparece em `/cto`. Para desativar novos planejamentos, use `CRONOS_AUTONOMY=off`. O Codex precisa de sessão válida para planejar e revisar.

### 8.1 Modo econômico local (`CRONOS_AUTONOMY=local`)

Para operar sem tokens de API, rode um único Cronos com execução e consultoria no Ollama:

```powershell
$env:CRONOS_LOCAL_MODE='prefer'
$env:CRONOS_AUTONOMY='local'
$env:CRONOS_WORKTREES='0'
node apps/director-bot/dist/cronos-dispatcher.js --watch --local --codex-off
```

`CRONOS_AUTONOMY=local` troca o Codex por uma chamada única ao Ollama, sem ferramentas, para planejar e revisar tarefas autônomas. O modelo padrão é `qwen3:8b` e pode ser trocado por `OLLAMA_CONSULTANT_MODEL`; `OLLAMA_CONSULTANT_NUM_CTX` (padrão 16384), `OLLAMA_CONSULTANT_MAX_CHARS` e `OLLAMA_CONSULTANT_TIMEOUT_MS` ajustam o orçamento. O prompt é truncado se não couber no limite. Esse modo é experimental e exige um único watcher por repositório: o Qwen é serializado pela GPU local.

Para só executar os cartões já aprovados, sem planejamento nem revisão de IA, use `CRONOS_AUTONOMY=off`. Nesse caso, mantenha cartões sem o campo `autonomy` e com `reviewPolicy: "technical"` e verificações explícitas; o aceite sai das checagens determinísticas.
