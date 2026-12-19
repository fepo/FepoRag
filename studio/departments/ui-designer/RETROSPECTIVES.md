# Retrospectivas & Auto-Melhoria — Vega (`ui-designer`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** Definir o inventário em 6 slots claros evita complexidade desnecessária na UI logo no Slice 1.
- **Ponto de atenção:** Garantir que cliques na HUD nunca "vazem" para o canvas 3D disparando movimento acidental por clique no chão.
- **Proposta para `IDENTITY.md`:** Nenhuma ainda.

## 2026-12-19 — Entrega da tarefa M1-04 em paralelo com Lyra (M1-03): criação de save-store.ts (IndexedDB + fallback), audio-manager.ts (Web Audio procedural) e HudOverlay.tsx + hud.css.
- **O que deu certo:** Separação estrita de pastas (storage/, audio/, ui/) funcionou sem nenhum conflito com o trabalho paralelo em renderer/ e sprites/; os 3 módulos passaram em tsc estrito (--noUnusedLocals --noUnusedParameters), no teste runtime contra @feporag/game-core e na auditoria Zero-Lixo (3/3 PASS).
- **Ponto de atrito:** A tecla `A` de atalho para Atributos originalmente citada entraria em conflito direto com o movimento WASD de App.tsx; além disso, o typecheck completo de apps/client ainda dependia de renderer/index.ts em construção paralela por Lyra.
- **Lição aplicada:** Ler App.tsx e engine.ts antes de definir hotkeys evitou um bug severo de UX (abrir janela toda vez que o jogador anda para a esquerda) e garantiu alinhamento exato com o formato real de progression.equipped (slots vazios omitidos) e com as fórmulas de atributos. Validar módulos isoladamente via tsc estrito + Vite ssrLoadModule permitiu testar ponta a ponta contra o GameEngine real mesmo durante execução paralela.
