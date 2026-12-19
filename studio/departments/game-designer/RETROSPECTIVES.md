# Retrospectivas & Auto-Melhoria — Soren (`game-designer`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** A decisão de manter 5 classes puramente mágicas sem classes físicas genéricas deu uma identidade muito única ao FepoRag.
- **Ponto de atenção:** Ao escrever os feitiços do Guardião de Égide para o Slice 1, garantir que o loop ofensivo solo dele seja divertido e ágil (não apenas "esperar o monstro bater no escudo").
- **Proposta para `IDENTITY.md`:** Nenhuma ainda.

## 2026-12-19 — Entrega da tarefa M1-05 e consolidação da aprovação INB-001 no pacote @feporag/content.
- **O que deu certo:** Todos os 7 arquivos JSON + index.mjs + index.d.ts + validate.mjs passaram de primeira em npm run validate:content, npm run typecheck e validação geométrica de obstáculos/portais.
- **Ponto de atrito:** Como core-engineer trabalhava em paralelo, havia risco de desalinhamento de coordenadas de mapa e curva de dano com formulas.ts.
- **Lição aplicada:** Conferir formulas.ts e math.ts (somente leitura) antes de fechar os números evita retrabalho de balanceamento e garante alinhamento imediato de eixos (-Y norte / +Y sul, origem centrada).
