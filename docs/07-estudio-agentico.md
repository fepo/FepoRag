# 07 — Estúdio de Jogos Agêntico (FepoRag Studio)

> **Status:** Rascunho v1 (baseado nas decisões da Rodada 6).

## 1. Modelo Operacional

O **FepoRag** é desenvolvido como uma **empresa indie de jogos agêntica**:

- **Game Director / Produtor Executivo (Humano — Felipe):** define a visão criativa, aprova o plano de cada Milestone/Sprint, joga as builds locais para avaliar *game feel* e realiza a curadoria estética final da pixel art.
- **6 Departamentos Especializados (Agentes de IA):** operam com escopos claros, propriedade de pastas bem definida (evitando conflitos em trabalho paralelo) e contratos validados por testes automatizados.

---

## 2. Organograma dos 6 Departamentos

| # | Departamento (ID) | Responsabilidade Principal | Pastas de Propriedade |
| :-: | :--- | :--- | :--- |
| 1 | **Arquiteto / Tech Lead** (`tech-lead`) | Arquitetura do monorepo, contratos de protocolo (`GameTransport`), schemas Zod, revisão técnica, gestão de Sprints/Issues/PRs no GitHub. | `packages/shared/`, configurações raiz, docs de arquitetura |
| 2 | **Engenheiro de Simulação & Combate** (`core-engineer`) | Loop autoritativo (20 Hz), movimento híbrido WASD+clique, cast time, cooldowns, combos elementais, escudos, IA de monstros/invocações, progressão e `InProcessTransport`. | `packages/game-core/` |
| 3 | **Artista Técnico HD-2D & Pixel Art** (`art-tech`) | Cena 3D pixel-perfect em Three.js, câmera 2.5D, iluminação dinâmica, ciclo dia/noite, bloom, partículas mágicas, shader paper-doll das 4 Casas e pipeline híbrido de sprites/texturas. | `apps/client/renderer/`, `apps/client/sprites/`, `apps/client/assets/` |
| 4 | **Designer de UI/UX MMORPG** (`ui-designer`) | Interface clássica-moderna inspirada em RO (hotbar, barra de cast, inventário 6 slots, encaixe de Selos, atributos, diálogos, minimapa, save local) e camada de áudio/trilha. | `apps/client/ui/`, `apps/client/audio/`, `apps/client/storage/` |
| 5 | **Game Designer, Lore & Balanceamento** (`game-designer`) | Conteúdo 100% orientado a dados: classes, feitiços, tabelas elementais, monstros, Selos, receitas de alquimia, quests, diálogos e balanceamento numérico. | `packages/content/`, `docs/` (lore/GDD) |
| 6 | **QA & Simulação Automatizada** (`qa-engineer`) | Testes unitários do `game-core`, validação de schemas do `content`, simulador headless de combate/balanceamento, inspeção visual no navegador e gate de qualidade antes do merge na `main`. | `tools/`, suítes de testes (`*.test.ts`, E2E) |

---

## 3. Pipeline Híbrido de Pixel Art (Qualidade & Consistência)

Para atacar o maior gargalo de projetos indie — manter **beleza e coesão visual** em pixel art HD-2D — o departamento `art-tech` e o Game Director seguem um pipeline em 4 etapas:

1. **Paleta & Guia de Densidade de Texel:** definimos uma paleta mestre por Anel do mundo e uma escala fixa de pixels por metro 3D (para que o chão, paredes, árvores e sprites pareçam pertencer exatamente ao mesmo universo).
2. **Geração Assistida + Padronização por Script:** conceitos, texturas base e folhas de sprites passam por scripts automatizados em `tools/` (quantização de paleta, remoção limpa de fundo, alinhamento de pivô/âncora da varinha, empacotamento em spritesheet JSON).
3. **Teste ao Vivo na Cena HD-2D:** todo asset novo é avaliado já iluminado dentro do Three.js (de dia e à noite, com partículas e câmera 2.5D) — nunca apenas isolado em fundo branco.
4. **Curadoria do Game Director:** você aprova, pede retoques ou descarta antes de o asset entrar na `main`.

---

## 4. Fluxo de Entregas no GitHub (Sprints & Milestones)

Cada entrega segue disciplina de estúdio profissional, sem burocratizar demais:

1. **Planejamento de Milestone:** o `tech-lead` quebra o marco em Issues claras no GitHub, cada uma atribuída a um departamento.
2. **Execução em Branches:** cada feature nasce em uma branch curta (`feat/core-cast-system`, `feat/hd2d-lantern-courtyard`, `content/ring1-monsters`).
3. **Gate de Qualidade (`qa-engineer`):** antes de mesclar na `main`, rodam automaticamente:
   - Validação de TypeScript (`typecheck`)
   - Validação dos JSONs de `packages/content` contra schemas Zod
   - Testes unitários da simulação (`packages/game-core`)
   - Verificação visual/funcional do cliente quando houver mudança de UI/renderização
4. **Playtest do Game Director:** ao fim de cada Milestone, subimos a build local para você jogar, anotar ajustes de *game feel* e priorizar a próxima Sprint.

---

## 5. Roadmap de Milestones do Projeto

- **Milestone 0 — Prospecto Completo (Concluído):** Documentos `00` a `07` versionados no GitHub.
- **Milestone 1 — Fundação do Estúdio & Esqueleto Técnico:** criação dos agentes/skills em `.agents/`, setup do monorepo TypeScript, `packages/shared`, primeiro tick loop em `game-core` e cena HD-2D inicial andando com WASD + clique.
- **Milestone 2 — Vertical Slice Parte A (Combate & 3 Classes):** barra de cast, combos elementais, Elementalista, Guardião de Égide e Invocador jogáveis nos *Prados de Dente-de-Leão* contra 3 monstros mágicos.
- **Milestone 3 — Vertical Slice Parte B (Academia, Luz & Progressão):** *Pátio das Lanternas* com ciclo dia/noite e lanternas dinâmicas, escolha das 4 Casas (troca de capa via shader), 6 slots + Selos básicos, Alquimia, Mini-Chefe (*Guardião de Musgo Antigo*), trilha/SFX e save local (`IndexedDB`).
- **Milestone 4 — Elenco Completo & Polimento pós-Playtest:** entrada de **Ocultista** e **Taumaturgo**, refinamento de *game feel* baseado nos seus playtests, simulador headless de balanceamento e expansão para o Anel 2.
- **Milestone 5 — Transição para Online Real:** implementação do `WebSocketTransport` e `apps/server` reutilizando 100% do `packages/game-core`, banco de dados persistente e primeiro teste multiplayer com amigos.
