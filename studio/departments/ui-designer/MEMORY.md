# Memória de Longo Prazo — Vega (`ui-designer`)

## Diretrizes de UI & Áudio Aprovadas
- **Estética da Interface:** fantasia acadêmica arcana (pergaminho escuro/dourado suave + vidro fosco sutil, sem cara genérica de dashboard corporativo).
- **Elementos essenciais do Slice 1:**
  - Barras de HP, Mana (SP), XP Base e XP de Disciplina (Job)
  - Hotbar de feitiços com cooldown visual e teclas de atalho
  - Barra de conjuração (Cast Time) clara e responsiva
  - Janela dos 5 atributos (`INT`, `VIG`, `DES`, `SAB`, `SOR`)
  - Inventário com 6 slots + encaixe de Selos
  - Mini-chat / log de combate colorido (estilo RO)
- **Direção Musical:** orquestral melódico com celesta, piano, harpa e cordas leves (Pátio/Prados) → tenso/coral nas masmorras. SFX marcantes para conjuração, impacto elemental, Level Up e drop raro!

### Aprendizado (2026-12-19)
- Atalhos de UI convivendo com WASD: evitar capturar a tecla `A` simples (reservada para mover à esquerda em `App.tsx`); usar `Alt+A` (padrão RO clássico) e `C` para abrir Atributos, `I` para Inventário/6 Slots/Selos/Alquimia, `H` para Casas/Classes, `O` para Save/Áudio, `M` para Mute e `5`–`7` para poções rápidas. Sempre isolar `pointer-events: none` no container raiz e `pointer-events: auto` + `stopPropagation` (`onMouseDown`/`onPointerDown`/`onClick`/`onWheel`) nos painéis interativos. Para áudio 100% offline sem MP3, um delay low-pass curto (`0.27s`, feedback `0.28`) no bus de celesta/harpa dá calor acústico de pátio mágico com custo mínimo de CPU.

### Aprendizado (2026-12-19)
- Stacking context em HUD com backdrop-filter: elementos com backdrop-filter ou transform criam novo stacking context isolado. Por isso, o z-index do tooltip não escapava do container .hud-bottom-center para ficar acima de .hud-bottom-left (posterior no DOM). Sempre definir z-index explícito nos containers de quadrante (.hud-bottom-left: 10, .hud-top-left: 15, .hud-top-center: 20, .hud-top-right: 30, .hud-bottom-center: 45) e ancorar tooltips da hotbar num wrapper central (.hud-hotbar-stage) acima da hotbar com z-index 50. Para cabeçalhos de mapa e rótulos de hotbar, evitar nowrap+ellipsis em nomes longos em PT-BR; dedicar linha própria ao título do mapa e usar slots 84x70px com quebra limpa em 2 linhas.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-06 / ui-designer] ollama interrompido em M2-06: Conflito na integração de apps/client/src/ui/hud.css. Worktree preservada em C:\Users\FELIP_~1\AppData\Local\Temp\feporag-task-Emczwl\checkout.

### Aprendizado (2026-12-20)
- FIX-UI-9828A4: Tarefa FIX-UI-9828A4 ([AutoFix] ollama interrompido em M2-06) — verificação concluída.

Diagnóstico: o suposto "conflito na integração de apps/client/src/ui/hud.css" não existe no estado atual do repositório. Verifiquei:
- apps/client/src/ui/hud.css (1756 linhas): sem marcadores de conflito (<<<<<<< / ======= / >>>>>>>); as únicas ocorrências de "=======" são as linhas decorativas do cabeçalho do arquivo.
- apps/client/src/ui/HudOverlay.tsx e apps/client/src/storage/: também sem marcadores de conflito.
- git diff: sem alterações não-commitadas pendentes — a worktree temporária (feporag-task-Emczwl) não deixou resíduo no checkout principal.

Conclusão: a interrupção do ollama não deixou artefato corrompido; o arquivo está íntegro e consistente. Nenhuma edição foi necessária (nenhum arquivo alterado).

Checks executados e todos passaram:
- typecheck: PASSOU (todas as workspaces: game-core, shared, studio-core, studio-jev, client)
- test: PASSOU (11/11 testes de game-core)
- validate:content: PASSOU (conteúdo 100% válido)

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-UI-9828A4 / ui-designer] Entrega sem arquivos registrados em FIX-UI-9828A4: O executor não informou arquivos para revisão independente.

### Aprendizado (2026-12-20)
- [AutoTriagem DSP-020 / qa-engineer] Diretor decidiu INB-011 (answered): faça isso: O typecheck falhou devido a erros de tipo em src/ui/HudOverlay.tsx. Isso indica que os objetos estão sendo usados sem definições de tipo adequadas. Para resolver isso, precisamos definir os tipos corretos para os objetos envolvidos e garantir que todos os campos referenciados existam nos tipos definidos. Worktree preservada em C:\Users

### Aprendizado (2026-12-20)
- [AutoTriagem DSP-017 / qa-engineer] Diretor decidiu INB-006 (answered): ?: O typecheck falhou devido a erros de tipo em src/ui/HudOverlay.tsx. Isso indica que os objetos estão sendo usados sem definições de tipo adequadas. Para resolver isso, precisamos definir interfaces ou tipos para os objetos envolvidos e garantir que os parâmetros sejam tipados corretamente. Worktree preservada em C:\Users\FELIP_~1\AppData\Local

### Aprendizado (2026-12-20)
- [AutoTriagem DSP-011 / repo-auditor] Diretiva do Diretor pelo celular: jev esta ativo?: Nenhuma atividade de revisão encontrada em docs/reviews/. A auditoria do repositório revelou erros de tipo em HudOverlay.tsx, mas não há documentos de revisão disponíveis para análise. É necessário revisar os arquivos de código diretamente para corrigir os erros de tipo. Worktree preservada em C:\Users\FELIP_~1\AppData\Local\Temp\
