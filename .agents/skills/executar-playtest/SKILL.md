---
name: executar-playtest
description: Executar playtest determinístico 20 Hz e auditar bugs, hitboxes, expansão do mapa e jogabilidade estilo Ragnarok.
---

# Executar Playtest

1. Execute `run_check` com `check: "playtest"` para rodar o simulador determinístico 20 Hz em `tools/playtest/run-playtest.mjs` (0 tokens).
2. Leia `docs/playtests/latest-report.md` ou a saída JSON da verificação e compare os 4 pilares contra `docs/playtests/baseline.json`:
   - **Bugs/Invariantes (`bugs`):** crashes, schema `WorldSnapshotSchema`, NaN, HP/Mana/Shield fora dos limites, cast travado.
   - **Hitbox/Colisão (`hitbox`):** penetração em obstáculos, frestas estreitas (`< 0.95`), clique-para-mover travando em obstáculos e alcance/AoE de feitiços.
   - **Expansão do Mapa (`map_expansion`):** portais quebrados/unidirecionais, spawn próximo a monstros, bordas livres para novos portais, quadrantes vazios e Anéis ausentes (Anel 2+).
   - **Jogabilidade RO (`ro_gameplay`):** redução de cast por `DES`, cancelamento de cast ao mover, combos elementais, invocações, escudos, loop cidade ↔ campo e sustentabilidade de mana.
3. Registre somente achados apoiados por evidência (mapa, classe, seed, coordenadas, comando/tick, observado vs. esperado). Nunca invente defeitos hipotéticos.
4. Quando criar cenário de regressão em `tools/playtest/` ou atualizar relatório em `docs/playtests/`, respeite a fronteira do departamento (não edite `packages/game-core/`, `packages/shared/`, `apps/client/` ou `packages/content/`).
5. Reexecute `run_check` com `check: "playtest"` após qualquer alteração e confirme zero falhas críticas. Se falhar 2 vezes, use `report_blocked` com o comando e erro exato.
6. Para defeitos de outro setor, use `preparar-handoff` emitindo `HANDOFF_JSON` com o departamento dono correto e critérios verificáveis.
