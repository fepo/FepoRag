# Especificação de Melhorias da Agência — FepoRag Studio

Data: 2026-12-20
Objetivo: Resolver a falta de conversação real entre agentes, eliminar o loop de `FIX-*` causado por falhas de infraestrutura/Ollama 7B, enxugar o elenco ativo por sprint, criar dependências reais na Milestone 2 e ativar um standup determinístico (Tier 0) liderado por Orion.

## Baseline (Antes)
- `agent-messages.json`: **49 mensagens**, **100% `tech_escalation`**, **0 peer-to-peer**, **7 com `taskId: null`**
- `tasks.json`: **29 tarefas**, **12 `FIX-*`** (3 abertas), **0/7 tarefas M2 com `dependsOn`**, **2/7 tarefas M2 com `architectSpec`**
- `org-chart.json`: **14 departamentos** disputando **1 slot de GPU local** (RTX 2060)

---

## IMP-01 — Corrigir `lostTaskId` e frear `FIX-*` para erros de infra
- **Arquivos permitidos:** `apps/director-bot/src/cronos-dispatcher.ts`, `apps/director-bot/src/proactive-remediation.ts`
- **Escopo:**
  1. Em `cronos-dispatcher.ts`, capturar `const lostTaskId = dept.activeTaskId ?? activeTask?.id ?? null;` **antes** de limpar `dept.activeTaskId = null`, e usar `lostTaskId` em `sourceTaskId` e no título de `routeOperationalIssueProactively(...)`.
  2. Em `proactive-remediation.ts`, detectar erros transitórios de infraestrutura/executor local (`timeout`, `aborted`, `HTTP 400`, `limite de etapas`, `processo local encerrou`, `value looks like object`, `ocupado`) e impedir a criação de novas tarefas `FIX-*` para eles (retornar `action: 'logged_only'`, apenas registrando nota/escalada sem poluir o backlog).
- **Critério de aceite:**
  - `lostTaskId` preservado no aviso de interrupção.
  - Nenhum `FIX-*` é criado quando o erro é de infraestrutura/timeout/sintaxe de tool-call do Ollama.

## IMP-02 — Roster ativo por sprint (Focus Roster)
- **Arquivos permitidos:** `studio/board/runtime-config.json`, `apps/director-bot/src/runtime-config.ts`, `apps/director-bot/src/cronos-dispatcher.ts`
- **Escopo:**
  1. Adicionar campo opcional `activeSprintRoster?: string[]` em `AgencyRuntimeConfig` e em `studio/board/runtime-config.json` com o núcleo da Milestone 2: `["tech-lead", "game-designer", "core-engineer", "world-builder", "ui-designer", "playtester"]`.
  2. Em `cronos-dispatcher.ts`, departamentos fora de `activeSprintRoster` não puxam tarefas proativas genéricas de backlog quando o roster estiver definido — só acordam se receberem uma mensagem peer aberta (`kind !== 'tech_escalation'`) ou tarefa de prioridade `high` diretamente endereçada a eles.
- **Critério de aceite:**
  - `runtime-config.ts` lê/preserva `activeSprintRoster` com fallback seguro (`undefined` = todos ativos).
  - `cronos-dispatcher.ts` aplica o filtro sem bloquear handoffs diretos.

## IMP-03 — Cadeia real de dependências (`dependsOn`), Mini-Specs e mensagens peer-to-peer na M2
- **Arquivos permitidos:** `studio/board/tasks.json`, `studio/board/agent-messages.json`
- **Escopo:**
  1. Preservar todas as tarefas `done` (`M1-*`, `M2-01`, `M2-03`, `M2-07`, `FIX-*` concluídas).
  2. Conectar a cadeia da Milestone 2 com `dependsOn` reais (ex.: `M2-04` depende de `M2-02`; `M2-06` pode depender de `M2-02` ou ficar focado na HUD após contrato; criar tarefas cirúrgicas pequenas se necessário ou manter `M2-02`..`M2-06` com `architectSpec` de 1 arquivo e plano exato para Qwen 7B).
  3. Registrar mensagens reais de colaboração (`contract_request`, `asset_request`, `handoff_note`) em `agent-messages.json` entre os departamentos da cadeia M2 (ex.: `game-designer → core-engineer`, `game-designer → audio-designer`, `world-builder → pixel-artist`, `world-builder → playtester`) para acordar diálogo produtivo real.
  4. Marcar como `resolved` as escaladas abertas obsoletas de infra sem `taskId` ou de erros já tratados pela blindagem IMP-01.
- **Critério de aceite:**
  - Tarefas M2 abertas têm `architectSpec` cirúrgico (`targetFiles` + `plan`).
  - Pelo menos 2 tarefas M2 possuem `dependsOn` real.
  - `agent-messages.json` contém mensagens peer-to-peer abertas (`contract_request`, `asset_request`, `handoff_note`).

## IMP-04 — Guardrails cirúrgicos para Qwen 7B e incentivo explícito de diálogo
- **Arquivos permitidos:** `apps/director-bot/src/ollama-agent.ts`
- **Escopo:**
  1. Adicionar no guia de ferramentas / prompt local (`DEEPSEEK_JSON_TOOLS_GUIDE` ou bloco de orientação equivalente) instruções curtas e diretas para modelos 7B/8B:
     - Editar no máximo **1 arquivo por vez**; nunca copiar prefixos de número de linha (`"182: "`) do `read_file`.
     - Respeitar `ownedPaths` — se precisar de mudança em arquivo de outro departamento, **não tente editar**, chame `post_message` (`contract_request`, `asset_request` ou `bug_report`).
     - Antes de chamar `finish_task`, se você criou ou alterou IDs, feitiços, mapas, itens ou contratos usados por outro departamento, chame `post_message` com `kind: "handoff_note"` avisando o próximo departamento.
- **Critério de aceite:**
  - Orientação concisa e sem inflar o contexto em `ollama-agent.ts`.
  - Não altera assinaturas públicas nem quebra ferramentas existentes.

## IMP-05 — Standup determinístico (Tier 0) liderado por Orion
- **Arquivos permitidos:** `apps/director-bot/src/studio-standup.ts`
- **Escopo:**
  1. Criar módulo puro `apps/director-bot/src/studio-standup.ts` (0 tokens, zero LLM) que lê `tasks.json`, `agent-messages.json`, `org-chart.json` e `runtime-config.json`.
  2. Gerar relatório Markdown enxuto em `studio/board/standup.md` contendo:
     - Roster ativo da sprint vs total de departamentos
     - Taxa de progresso real (M2 concluídas / total) vs ruído `FIX-*`
     - Tabela "Quem espera quem" (`dependsOn` e mensagens peer-to-peer abertas)
     - Próxima ação objetiva por departamento do roster ativo
  3. Exportar função `generateStudioStandup(repoRoot)` e permitir execução direta via CLI (`node dist/studio-standup.js`).
- **Critério de aceite:**
  - Módulo compila sem erros e gera `studio/board/standup.md` real a partir do board atual.
