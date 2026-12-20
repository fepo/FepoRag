# Retrospectivas & Auto-Melhoria — Kael (`core-engineer`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** Ter 5 classes bem definidas e 5 atributos sem atributos mortos simplifica enormemente o balanceamento matemático.
- **Ponto de atenção:** Desenhar o sistema de efeitos/Selos já orientado a eventos (hooks de combate) desde a primeira versão para não precisar refatorar quando entrarem os Selos lendários.
- **Proposta para `IDENTITY.md`:** Nenhuma ainda.

## 2026-12-19 — Implementação da tarefa M1-02 (pacote @feporag/game-core) em paralelo com @game-designer criando packages/content.
- **O que deu certo:** Separação limpa em módulos puros (rng, math, formulas, types, engine, InProcessTransport), zero dependências extras usando node:test nativo do Node 26, e suíte de 11 testes validando snapshots diretamente contra WorldSnapshotSchema (Zod).
- **Ponto de atrito:** Inicialmente transitionToMap limpava moveTarget e velocity mas mantinha moveVector ativo, fazendo o jogador continuar andando após atravessar o portal; capturado imediatamente pelo teste unitário #4 e corrigido antes da entrega.
- **Lição aplicada:** Sempre limpar tanto moveVector quanto moveTarget (e suprimir portais coincidentes com o spawn de chegada) em transições de mapa, além de inferir bounds centrados vs. origem (0,0) para compatibilidade garantida com pacotes de conteúdo desenvolvidos em paralelo.

## 2026-12-19 — Auto-Melhoria Aprovada (INB-031)
- **Regra promovida para IDENTITY.md:** Sempre limpar tanto moveVector quanto moveTarget (e suprimir portais coincidentes com o spawn de chegada) em transições de mapa, além de inferir bounds centrados vs. origem (0,0) para compatibilidade garantida com pacotes de conteúdo desenvolvidos em paralelo.
- **Nota do Diretor:** Aprovado pelo Diretor.

## 2026-12-20 — Contrato de Simulação Ocultista & Taumaturgo (MSG-050 / M2-02)
- **O que deu certo:** Auditar o contrato de `SpellDef` revelou duas armadilhas reais antes da chegada dos JSONs de M2-02: `single_target` curativo exigia `basePower === 0` (quebrando curas que usam `basePower > 0` em `computeHealAmount`), e `ground_aoe` com `basePower > 0` + `shieldRatio === 0` causaria dano em monstros durante um Santuário curativo.
- **O que foi corrigido:** Introduzidos `isHostileSpell`, `isFriendlySupportSpell` e `computeDotPotency` em `formulas.ts`, suporte a dreno de vida em ataques de Sombra, purificação de `cursed` por `sanctuary` e mitigação elemental/defesa nos ticks de DoT.
- **Proposta para `IDENTITY.md`:** Nenhuma nova regra necessária.
