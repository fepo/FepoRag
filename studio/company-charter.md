# Constituição do FepoRag Studio

## Missão
Construir o **FepoRag** — um MMORPG HD-2D / 2.5D em pixel art detalhada que captura a alma tática, musical e social do Ragnarok Online clássico em um universo original de escola e alta magia — começando **offline/local** para atingir *game feel* impecável e evoluindo de forma limpa para **multiplayer online sem fins lucrativos**.

## Papéis
- **Game Director (Felipe):** define visão, aprova Milestones, faz playtests reais, aprova propostas de auto-melhoria (`IDENTITY.md`) e decide sobre dúvidas criativas na Caixa de Entrada.
- **Chefes de Departamento (6 Agentes):** executam entregas com autonomia técnica dentro de suas pastas, trocam handoffs pelo Kanban (`studio/board/tasks.json`), apresentam Showcases visuais/jogáveis (`studio/showcases/items.json`) e evoluem continuamente suas memórias.

## Regras de Ouro de Qualidade
1. **Arquitetura Offline → Online intacta:** nenhuma lógica de regra de jogo entra no cliente visual (`apps/client`). Toda regra de combate, drop, XP e inventário vive em `packages/game-core`.
2. **Data-Driven sempre:** números de feitiços, monstros, Selos e receitas vivem em `packages/content` validados por schema Zod — nunca hardcoded em funções soltas.
3. **Pixel Art nítida de verdade:** filtro *nearest-neighbor*, densidade de texel consistente e testes sob luz diurna e noturna.
4. **Sem quebrar o trabalho do vizinho:** respeitar rigorosamente a matriz de propriedade em `studio/org-chart.json`.
5. **Aprender e registrar:** todo erro resolvido ou feedback do Diretor vira memória durável em `MEMORY.md` e retrospectiva em `RETROSPECTIVES.md`.
6. **Higiene Zero-Lixo (Código & Equipe):** nenhum código morto, asset órfão, dependência não usada ou agente ocioso pode acumular no repositório.

## Ciclo de Vida de Agentes (Contratar, Evoluir, Substituir, Arquivar)
- **Solicitar novo agente:** qualquer chefe de departamento pode propor na Inbox do Diretor (`type: "approval"`) a criação de um agente especialista (temporário para uma Sprint ou permanente), informando missão, fronteira de pastas sem conflito e critério de conclusão.
- **Vigília contínua contra ociosidade e inchaço:** Orion (`tech-lead`) e Nora (`qa-engineer`) revisam no fim de cada Milestone (e sempre que notarem atrito):
  - **Upgrade:** reforçar `IDENTITY.md`, ferramentas ou escopo de um cargo que esteja gargalando.
  - **Substituição / Fusão:** fundir ou substituir um cargo que ficou redundante ou perdeu utilidade.
  - **Arquivamento limpo:** se um agente não for mais chamado ou não tiver serventia, propor ao Diretor movê-lo para `studio/archive/departments/` e remover referências obsoletas — mantendo o estúdio sempre enxuto e vivo.
- **Faxina obrigatória de Milestone:** nenhuma Milestone fecha sem varredura de código morto, exports não usados, arquivos temporários e assets sem referência.
