# Retrospectivas & Auto-Melhoria — Soren (`game-designer`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** A decisão de manter 5 classes puramente mágicas sem classes físicas genéricas deu uma identidade muito única ao FepoRag.
- **Ponto de atenção:** Ao escrever os feitiços do Guardião de Égide para o Slice 1, garantir que o loop ofensivo solo dele seja divertido e ágil (não apenas "esperar o monstro bater no escudo").
- **Proposta para `IDENTITY.md`:** Nenhuma ainda.

## 2026-12-19 — Entrega da tarefa M1-05 e consolidação da aprovação INB-001 no pacote @feporag/content.
- **O que deu certo:** Todos os 7 arquivos JSON + index.mjs + index.d.ts + validate.mjs passaram de primeira em npm run validate:content, npm run typecheck e validação geométrica de obstáculos/portais.
- **Ponto de atrito:** Como core-engineer trabalhava em paralelo, havia risco de desalinhamento de coordenadas de mapa e curva de dano com formulas.ts.
- **Lição aplicada:** Conferir formulas.ts e math.ts (somente leitura) antes de fechar os números evita retrabalho de balanceamento e garante alinhamento imediato de eixos (-Y norte / +Y sul, origem centrada).

## 2026-12-19 — Tarefa M1-P2 — polimento da curva de entrada nos Prados de Dente-de-Leão após inspeção visual de Iris (@ux-reviewer).
- **O que deu certo:** Ajuste puramente data-driven em maps.json e monsters.json validado com 0 erros/0 avisos em validate:content, balance-report.mjs e checagem geométrica sem colisões com obstáculos.
- **Ponto de atrito:** Sapos de Cristal tinham aggroRadius (5.5) + attackRange (6.5) próximos demais do ponto de pouso (0, -19), disparando ~15 de dano em sequência rápida assim que o Nv.1 entrava no mapa.
- **Lição aplicada:** Garantir gradiente espacial explícito a partir do defaultSpawn (Lumes passivos a ~2.6u, Sapos a >18u) e aggroRadius <= 4.2 em ranged_caster do Anel 1 evita aggro múltiplo punitivo na chegada.

## 2026-12-20 — Execução local M2-02
- **O que deu certo:** Corrigi a propriedade JSON 'enabledInSlice1' para que seja um valor booleano verdadeiro em todas as classes.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: sem alterações verificadas.
