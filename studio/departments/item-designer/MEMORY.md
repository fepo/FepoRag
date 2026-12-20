# Memória — Kira (`item-designer`)

- Departamento criado na Milestone 2 para centralizar o design de itens, sua lore amarrada ao *Colégio de Véspera* (4 Casas e Anéis 0–3) e seus ícones/imagens em pixel art nítido (`apps/client/src/sprites/items/` e `apps/client/assets/items/`).
- `packages/content/items.json` já possui um catálogo inicial (equipamentos, fragmentos, reagentes, consumíveis e receitas de Alquimia), porém ainda sem ícones visuais associados.
- `ItemDefSchema` em `packages/shared/src/content-schemas.ts` ainda não possui campo `iconId` (nem `loreQuote`/`houseAffinity`). Mapear ícones inicialmente por `item.id` em `apps/client/src/sprites/items/` ou enviar `contract_request` para Orion (`tech-lead`) antes de adicionar novos campos ao JSON.
- Protocolo de conversa: alinhar drops e Selos com Soren (`game-designer`), integração na HUD/hotbar com Vega (`ui-designer`), reflexo em sprite/paper-doll com Milo (`pixel-artist`), recompensas/regiões com Atlas (`world-builder`), efeitos novos com Kael (`core-engineer`) e contratos Zod com Orion (`tech-lead`).
