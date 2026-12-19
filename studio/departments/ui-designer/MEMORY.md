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
