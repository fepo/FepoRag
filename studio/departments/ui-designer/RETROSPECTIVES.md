# Retrospectivas & Auto-Melhoria — Vega (`ui-designer`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** Definir o inventário em 6 slots claros evita complexidade desnecessária na UI logo no Slice 1.
- **Ponto de atenção:** Garantir que cliques na HUD nunca "vazem" para o canvas 3D disparando movimento acidental por clique no chão.
- **Proposta para `IDENTITY.md`:** Nenhuma ainda.

## 2026-12-19 — Entrega da tarefa M1-04 em paralelo com Lyra (M1-03): criação de save-store.ts (IndexedDB + fallback), audio-manager.ts (Web Audio procedural) e HudOverlay.tsx + hud.css.
- **O que deu certo:** Separação estrita de pastas (storage/, audio/, ui/) funcionou sem nenhum conflito com o trabalho paralelo em renderer/ e sprites/; os 3 módulos passaram em tsc estrito (--noUnusedLocals --noUnusedParameters), no teste runtime contra @feporag/game-core e na auditoria Zero-Lixo (3/3 PASS).
- **Ponto de atrito:** A tecla `A` de atalho para Atributos originalmente citada entraria em conflito direto com o movimento WASD de App.tsx; além disso, o typecheck completo de apps/client ainda dependia de renderer/index.ts em construção paralela por Lyra.
- **Lição aplicada:** Ler App.tsx e engine.ts antes de definir hotkeys evitou um bug severo de UX (abrir janela toda vez que o jogador anda para a esquerda) e garantiu alinhamento exato com o formato real de progression.equipped (slots vazios omitidos) e com as fórmulas de atributos. Validar módulos isoladamente via tsc estrito + Vite ssrLoadModule permitiu testar ponta a ponta contra o GameEngine real mesmo durante execução paralela.

## 2026-12-19 — Polimento visual M1-P1 da HUD (apps/client/src/ui/hud.css e HudOverlay.tsx) após inspeção ao vivo da Milestone 1.
- **O que deu certo:** Ajustes pontuais e limpos apenas em apps/client/src/ui/, com typecheck e vite build verdes na primeira execução.
- **Ponto de atrito:** O tooltip dentro de .hud-spell-slot-wrap ficava atrás do painel Registro Arcano & Combate por causa do stacking context criado por transform/backdrop-filter sem z-index nos containers de quadrante, além do truncamento de nomes em PT-BR na placa do mapa e nos slots da hotbar.
- **Lição aplicada:** Definir z-index explícito em todos os containers de quadrante da HUD, centralizar o tooltip no .hud-hotbar-stage acima da hotbar e dimensionar slots/títulos para textos completos em PT-BR sem ellipsis destrutivo.

## 2026-12-20 — Execução local FIX-UI-9828A4
- **O que deu certo:** Tarefa FIX-UI-9828A4 ([AutoFix] ollama interrompido em M2-06) — verificação concluída.

Diagnóstico: o suposto "conflito na integração de apps/client/src/ui/hud.css" não existe no estado atual do repositório. Verifiquei:
- apps/client/src/ui/hud.css (1756 linhas): sem marcadores de conflito (<<<<<<< / ======= / >>>>>>>); as únicas ocorrências de "=======" são as linhas decorativas do cabeçalho do arquivo.
- apps/client/src/ui/HudOverlay.tsx e apps/client/src/storage/: também sem marcadores de conflito.
- git diff: sem alterações não-commitadas pendentes — a worktree temporária (feporag-task-Emczwl) não deixou resíduo no checkout principal.

Conclusão: a interrupção do ollama não deixou artefato corrompido; o arquivo está íntegro e consistente. Nenhuma edição foi necessária (nenhum arquivo alterado).

Checks executados e todos passaram:
- typecheck: PASSOU (todas as workspaces: game-core, shared, studio-core, studio-jev, client)
- test: PASSOU (11/11 testes de game-core)
- validate:content: PASSOU (conteúdo 100% válido)
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: typecheck, test, validate:content.
