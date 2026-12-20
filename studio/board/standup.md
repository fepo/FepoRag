# Standup Determinístico (Tier 0) — FepoRag Studio

- **Gerado em:** `2026-12-20T13:02:32.288Z`
- **Milestone atual:** Milestone 2 — Expansão Jogável HD-2D, Novas Classes & Mundo Vivo
- **Roster Ativo:** **9 / 14** departamentos
- **Integrantes do Roster:** Orion (`tech-lead`), Soren (`game-designer`), Kael (`core-engineer`), Atlas (`world-builder`), Vega (`ui-designer`), Ronan (`playtester`), Milo (`pixel-artist`), Bardo (`audio-designer`), Kira (`item-designer`)

## Métricas de Progresso

| Métrica | Valor |
| :--- | :--- |
| Tarefas `M2-*` concluídas | **3 / 7** (43%) |
| Tarefas `FIX-*` abertas | **0 / 15** |
| Mensagens peer-to-peer abertas | **3** |
| Escaladas `tech_escalation` abertas | **1** |
| Mensagens sem `taskId` | **13** (0 abertas) |

## Quem espera quem

| Tipo | De (esperando) | Para (aguardado) | Task | Detalhe |
| :--- | :--- | :--- | :--- | :--- |
| `dependsOn` | audio-designer | game-designer | `M2-04` | Expandir áudio procedural com variações dia/noite e SFX Sombra/Luz (depende de `M2-02`: backlog) |
| `dependsOn` | ui-designer | game-designer | `M2-06` | Refinar acabamento visual RO e contraste dia/noite na HUD (depende de `M2-02`: backlog) |
| `handoff_note` | world-builder | playtester | `M2-05` | Validação de portal bidirecional e spawns seguros em bosque_das_ruinas |
| `asset_request` | world-builder | pixel-artist | `M2-05` | Props e validação visual para o bioma Bosque das Ruínas (Anel 2) |
| `handoff_note` | game-designer | audio-designer | `M2-02` | Elementos Sombra/Luz prontos após M2-02 para os SFX de M2-04 |

## Próxima ação por departamento (Roster Ativo)

- **Orion (`tech-lead`):** Nenhuma tarefa ou mensagem aberta pendente.
- **Soren (`game-designer`):** Tarefa prioritária: `M2-02` [backlog] Habilitar Ocultista e Taumaturgo e criar 8 feitiços em content JSON
- **Kael (`core-engineer`):** Nenhuma tarefa ou mensagem aberta pendente.
- **Atlas (`world-builder`):** Tarefa prioritária: `M2-05` [backlog] Adicionar mapa Bosque das Ruínas (Anel 2) conectado aos Prados | Escalada pendente: `MSG-072` (de `ops-watcher`): Entrega sem arquivos registrados em FIX-WB-5D33F8
- **Vega (`ui-designer`):** Tarefa prioritária: `M2-06` [backlog] Refinar acabamento visual RO e contraste dia/noite na HUD — aguardando `M2-02`
- **Ronan (`playtester`):** Mensagem aberta: `MSG-053` (`handoff_note` de `world-builder`): Validação de portal bidirecional e spawns seguros em bosque_das_ruinas
- **Milo (`pixel-artist`):** Mensagem aberta: `MSG-052` (`asset_request` de `world-builder`): Props e validação visual para o bioma Bosque das Ruínas (Anel 2)
- **Bardo (`audio-designer`):** Tarefa prioritária: `M2-04` [backlog] Expandir áudio procedural com variações dia/noite e SFX Sombra/Luz — aguardando `M2-02` | Mensagem aberta: `MSG-051` (`handoff_note` de `game-designer`): Elementos Sombra/Luz prontos após M2-02 para os SFX de M2-04
- **Kira (`item-designer`):** Nenhuma tarefa ou mensagem aberta pendente.
