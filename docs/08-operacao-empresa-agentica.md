# 08 — Operação da Empresa Agêntica (FepoRag Studio)

> **Status:** Aprovado pelo Diretor — Arquitetura operacional do estúdio dentro do repositório `FepoRag`.

## 1. Estrutura de Repositório & Memória Isolada

Mantemos **um único monorepo público (`FepoRag`)** para evitar caos de sincronização entre jogo e contratos, mas isolamos a mente, o papel e a evolução de cada departamento dentro da pasta `studio/`:

```text
FepoRag/
├── studio/
│   ├── company-charter.md           # Constituição do estúdio (Semáforo, handoffs, auto-melhoria)
│   ├── org-chart.json               # Organograma vivo dos 14 cargos e fronteiras de pasta
│   ├── model-routing.json           # Roteamento de modelos e diretrizes de economia de tokens (v2.0)
│   ├── board/tasks.json             # Quadro Kanban das Sprints / Milestones
│   ├── board/dispatch-queue.json    # Fila de despacho e tarefas automatizadas do estúdio
│   ├── board/runtime-config.json    # Modo de IA (auto/local) e activeSprintRoster da Sprint
│   ├── board/agent-messages.json    # Mensagens inter-agentes (handoff, bug, contrato, escalada)
│   ├── board/standup.md             # Standup determinístico Tier 0 liderado por Orion
│   ├── inbox-director/items.json    # Perguntas, aprovações e propostas de auto-melhoria pro Diretor
│   ├── showcases/items.json         # Vitrine de demos, prints e marcos entregues pelos departamentos
│   └── departments/
│       ├── tech-lead/               # Orion — Arquiteto & Tech Lead
│       ├── core-engineer/           # Kael — Engenheiro de Simulação & Combate
│       ├── art-tech/                # Lyra — Artista Técnica HD-2D & Iluminação
│       ├── pixel-artist/            # Milo — Artista de Sprites & Pixel Art HD-2D
│       ├── ui-designer/             # Vega — Designer de UI/UX MMORPG & Save
│       ├── audio-designer/          # Bardo — Compositor Procedural & SFX Arcanos
│       ├── game-designer/           # Soren — Game Designer, Lore & Balanceamento
│       ├── item-designer/           # Kira — Artesã de Itens, Relíquias & Ícones
│       ├── world-builder/           # Atlas — Construtor de Mapas, NPCs & Quests
│       ├── qa-engineer/             # Nora — QA & Simulação Automatizada
│       ├── playtester/              # Ronan — Playtester Ativo & Avaliador Ragnarok
│       ├── ops-watcher/             # Cronos — Guardião de Backlog & Fluxo (Tier 0)
│       ├── repo-auditor/            # Aegis — Auditor de Repo & Zero-Lixo (Tier 0 / Milestone)
│       └── ux-reviewer/             # Iris — Revisora de UI/UX & Beleza HD-2D
├── packages/
│   ├── studio-core/                 # Núcleo compartilhado de estado e manipulação do estúdio
│   └── studio-jev/                  # Ponte determinística JEV (JSON Evaluation/Validation) & Tier 0
├── apps/
│   ├── studio-mcp/                  # Servidor MCP + UI interativa nativa do Antigravity (FepoRag Studio)
│   └── director-bot/                # Bot Telegram de Controle Remoto Mobile (FepoBot CTO + Cronos)
├── .agents/                         # Skills de operação por departamento (descoberta automática)
└── AGENTS.md                        # Regra raiz do repositório para qualquer agente que abrir o projeto
```

Cada departamento em `studio/departments/<id>/` possui 3 arquivos vivos:
1. **`IDENTITY.md`** — Cargo, responsabilidades, pastas permitidas/proibidas, estilo de entrega e checklists. *(Protegido: só pode ser alterado com aprovação do Diretor).*
2. **`MEMORY.md`** — Memória persistente de longo prazo: decisões tomadas, preferências do Diretor, armadilhas descobertas e padrões técnicos do departamento. *(Atualizado autonomamente pelo agente após cada entrega).*
3. **`RETROSPECTIVES.md`** — Histórico de auto-melhoria contínua: o que funcionou, o que falhou e que melhoria de processo o agente propôs.

---

## 2. Matriz de Cargos e Fronteiras de Escrita

| Departamento | Nome / Cargo | Pode Editar Livremente (🟢) | Requer Handoff / Proibido Editar Diretamente |
| :--- | :--- | :--- | :--- |
| `tech-lead` | **Orion — Arquiteto & Tech Lead** | `packages/shared/`, `package.json`, `tsconfig.base.json`, `docs/06-*`, `docs/08-*`, `studio/board/` | Não edita `apps/client/src/{renderer,sprites,ui,audio}/` nem `packages/content/` |
| `core-engineer` | **Kael — Engenheiro de Simulação & Combate** | `packages/game-core/` | Não edita `apps/client/` nem `packages/content/` |
| `art-tech` | **Lyra — Artista Técnica HD-2D & Iluminação** | `apps/client/src/renderer/` | Não edita `game-core`, `shared`, `sprites`, `ui` ou `audio` |
| `pixel-artist` | **Milo — Artista de Sprites & Pixel Art HD-2D** | `apps/client/src/sprites/`, `apps/client/assets/`, `tools/art/` | Não edita `game-core`, `shared`, `renderer`, `ui` nem `sprites/items/` / `assets/items/` |
| `ui-designer` | **Vega — Designer de UI/UX MMORPG & Save** | `apps/client/src/ui/`, `apps/client/src/storage/` | Não edita `game-core`, `renderer` ou `audio` |
| `audio-designer` | **Bardo — Compositor Procedural & SFX Arcanos** | `apps/client/src/audio/` | Não edita `game-core`, `shared`, `renderer`, `ui` nem itens |
| `game-designer` | **Soren — Game Designer, Lore & Balanceamento** | `packages/content/{classes,spells,monsters,seals,houses}.json`, `docs/02-*`, `docs/03-*`, `docs/05-*` | Não edita `packages/game-core/`, `apps/client/` nem `packages/content/items.json` |
| `item-designer` | **Kira — Artesã de Itens, Relíquias & Ícones** | `packages/content/items.json`, `apps/client/src/sprites/items/`, `apps/client/assets/items/`, `studio/departments/item-designer/` | Não edita outros JSONs de conteúdo nem `game-core`/`shared`/`renderer`/`ui`/`audio` |
| `world-builder` | **Atlas — Construtor de Mapas, NPCs & Quests** | `packages/content/{maps,npcs,quests,dialogues}.json` | Não edita `packages/game-core/` nem `apps/client/` |
| `qa-engineer` | **Nora — QA & Simulação Automatizada** | `tools/qa/`, `tests/` | Não edita `packages/content/`; gate técnico `review → done` |
| `playtester` | **Ronan — Playtester Ativo & Avaliador Ragnarok** | `tools/playtest/`, `docs/playtests/`, `studio/departments/playtester/` | Não edita `game-core`, `shared`, `apps/client/` nem `packages/content/` |
| `ops-watcher` | **Cronos — Guardião de Backlog & Fluxo (Tier 0)** | `studio/board/tasks.json`, `studio/departments/ops-watcher/` | Determinístico (0 tokens) em `cronos-dispatcher.ts`; nunca edita `packages/` ou `apps/` |
| `repo-auditor` | **Aegis — Auditor de Repo & Zero-Lixo (Tier 0)** | `studio/departments/repo-auditor/`, `docs/reviews/` | Ativado via `npm run qa:hygiene` e fechamento de Milestone; nunca edita `packages/` ou `apps/` |
| `ux-reviewer` | **Iris — Revisora de UI/UX & Beleza HD-2D** | `studio/departments/ux-reviewer/`, `docs/reviews/` | Revisa UI/Arte/Sprites/Itens abrindo tarefas acionáveis; não edita `game-core` ou `shared` |

### Economia de Tokens, Roteamento Dual Local & Ponte JEV
Definida em `studio/model-routing.json` (v2.0):
- **Regra Permanente do Diretor:** Toda atualização contínua de documentação (`README.md`, `docs/*.md`, guias, changelogs) deve rodar **sempre no modelo mais barato (`flash_lite`)**.
- **Ponte JEV (`packages/studio-jev/`):** Execução determinística (Tier 0 — 0 tokens) para triagem, poda de contexto, validações Zod e revisão de sprint.
- **Tier 0 (Determinístico — 0 tokens):** `validate:content`, `qa:hygiene`, `npm run playtest`, `Cronos` (`cronos-dispatcher.ts`) e `studio-standup.ts`.
- **Tier 1 (Local Dual Qwen / `flash_lite`):** 1 slot serializado na GPU local alternando entre `qwen2.5-coder:7b` (código/JSON/testes) e `qwen3:8b` (design/lore/playtest/triagem); fallback `deepseek-r1:8b` quando cota nuvem esgotar.
- **Tier 2 (`flash`):** implementação bem especificada (`Vega`, `Soren`, `Nora`) e revisão ergonômica (`Iris`).
- **Tier 3 (`pro`):** arquitetura central (`Orion`), simulação/combate (`Kael`) e renderização HD-2D/shaders (`Lyra`).
- **Focus Roster (`activeSprintRoster`):** definido em `studio/board/runtime-config.json` para focar a GPU local no núcleo da Sprint ativa; departamentos fora do roster acordam apenas via handoff direto ou prioridade `high`.

### Regra de Agente Pai & Foco Ininterrupto
- **1 Executor Focado (`departmentId`) + 1 Agente Pai (`parentAgentId`)** em toda tarefa aceita pelo Diretor: o executor trabalha com total autonomia e individualidade sem ser interrompido; o Agente Pai acompanha dependências, revisão e fechamento para nenhuma tarefa se perder.
- **Cronos (`ops-watcher`)** executa auditorias do Kanban (`studio_audit_backlog`), sinaliza tarefas prontas para iniciar em paralelo e alerta o Agente Pai ou a Inbox se algum item travar.

---

## 3. Semáforo de Autonomia (Sprints Controladas)

- 🟢 **Sinal Verde (Autonomia Total):**
  - Pegar tarefas atribuídas ao cargo na Sprint ativa.
  - Ler/editar arquivos dentro da sua pasta de propriedade.
  - Rodar testes, validadores e simulações.
  - Atualizar o próprio `MEMORY.md`, registrar `RETROSPECTIVES.md` e mover seu cartão no Kanban para `review`.
- 🟡 **Sinal Amarelo (Enfileira na Caixa de Entrada do Diretor e segue em frente):**
  - Decisões criativas ou estéticas abertas (ex.: cor de VFX, tom de diálogo, curva de XP).
  - Conflitos de contrato entre dois departamentos (solicita alinhamento via `tech-lead`).
  - Entrega de **Showcase** pronto para o Diretor avaliar e testar.
  - Proposta de melhoria permanente nas regras do próprio `IDENTITY.md`.
- 🔴 **Sinal Vermelho (Bloqueado sem Aprovação Expressa do Diretor):**
  - Mudar o escopo ou pilares do Prospecto (`docs/01` a `docs/07`).
  - Editar arquivos fora da pasta de propriedade do cargo.
  - Promover/fechar uma Milestone na branch `main`.
  - Alterar infraestrutura externa, custos ou publicar releases públicos.

---

## 4. Ciclo de Auto-Melhoria Controlada

Ao concluir qualquer tarefa significativa ou corrigir um bug relevante, o agente executa o **Protocolo de Evolução**:

1. Registra uma entrada curta em `studio/departments/<id>/RETROSPECTIVES.md` (*O que deu certo / O que travou / Lição aprendida*).
2. Atualiza `studio/departments/<id>/MEMORY.md` com fatos concretos (padrões, preferências do Diretor, pegadinhas de API).
3. Se identificar uma **regra permanente** que melhoraria seu desempenho futuro (ex.: *"Sempre validar contraste de texto sobre fundo noturno antes de abrir Showcase"*), cria um item do tipo `self-improvement` em `studio/inbox-director/items.json` propondo a alteração exata no seu `IDENTITY.md`.
4. Na UI do Escritório, o Diretor aprova ou rejeita com 1 clique — quando aprovado, o `IDENTITY.md` é atualizado automaticamente e versionado no Git!

---

## 4.1. Ciclo de Vida de Agentes & Política Zero-Lixo

A empresa é um organismo vivo, mas **enxuto** — nunca pode acumular código morto nem agentes ociosos:

- **Contratação sob demanda:** qualquer departamento pode solicitar na Inbox do Diretor a criação de um agente especialista (temporário para uma entrega específica ou permanente, ex.: *Audio Composer* ou *Netcode Engineer* na Milestone 5), especificando missão, pastas exclusivas e critério de conclusão.
- **Upgrade, Substituição e Arquivamento:** ao fim de cada Milestone (ou sempre que houver sobreposição/baixa utilidade), `tech-lead` (Orion) e `qa-engineer` (Nora) auditam o organograma e propõem ao Diretor:
  - **Upgrade** do cargo (regras/ferramentas mais fortes);
  - **Substituição ou Fusão** de cargos redundantes;
  - **Arquivamento limpo** de agentes que não são mais chamados (movendo memórias para `studio/archive/` sem deixar lixo ativo).
- **Faxina Zero-Lixo no Código:** toda Milestone inclui varredura obrigatória de código morto, exports/dependências não usadas, scripts temporários e assets órfãos antes de fechar.

---

## 5.1. Controle Remoto Mobile — FepoBot CTO (Telegram) + Cronos

Implementado em `apps/director-bot/`, o **FepoBot CTO** oferece controle operacional completo via Telegram para o Game Director:
- **Botões Inline de Inbox / Showcases:** interações rápidas para aprovar propostas de auto-melhoria, responder dúvidas dos departamentos e revisar Showcases diretamente do celular.
- **Relatórios Proativos do CTO:** notificações automáticas filtradas e validadas através da ponte JEV (`packages/studio-jev/`) sobre o progresso das Sprints.
- **Comando `/cto`:** status executivo em tempo real de todos os 14 departamentos.
- **Segurança & Trava 🔴 com PIN:** restrição de comandos destrutivos e aprovação de milestones críticas protegida por PIN exclusivo do Diretor.
- **Despacho Autônomo via Cronos + `ConversationService`:** agendamento de verificações de backlog e disparo automatizado de tarefas em paralelo via Cronos (`ops-watcher`).

---

O painel **FepoRag Studio** é um **MCP App nativo do Antigravity** (empacotado como plugin local `feporag-studio`, com código-fonte versionado em `apps/studio-mcp/`):

- **Abre no painel lateral (`aux_pane`) ou em tela cheia na barra lateral (`global`)** sem exigir API Key externa.
- **5 Abas de Comando do Diretor:**
  1. **Escritório (Cargos & Chat):** os 14 departamentos com avatar, status, marcador de **Sprint / Standby** (via `activeSprintRoster`), pastas de propriedade, leitura ao vivo de `IDENTITY.md`, `MEMORY.md` e `RETROSPECTIVES.md`, e botão **Enviar Diretiva / Abrir Conversa** diretamente no Antigravity.
  2. **Inbox do Diretor:** perguntas pendentes dos agentes e propostas de auto-melhoria (`IDENTITY.md`) com resposta/aprovação em 1 clique.
  3. **Quadro Kanban (Sprints):** filtro por cargo, criação de tarefas, movimentação entre colunas (dependências só liberam em `done`), **Auditar Backlog**, **Revisão Jev Sprint** e despacho para o agente/fila do Cronos.
  4. **Vitrine de Showcases:** galeria de protótipos, entregas e relatórios, com botões de **Aprovar / Pedir Ajustes** e atalho para abrir arquivos ou o preview jogável no painel lateral.
  5. **Fila & Mensagens:** monitoramento da fila de despacho do Cronos (`dispatch-queue.json`) e resolução das mensagens inter-agentes (`agent-messages.json`).
