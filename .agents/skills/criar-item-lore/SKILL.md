---
name: criar-item-lore
description: Criar itens, receitas e ícones pixel-art amarrados à lore do FepoRag e coordenar handoffs com o estúdio.
---

# Criar item com lore e ícone

1. Consulte a lore e o contexto em `docs/02-lore-e-universo.md`, `docs/05-sistemas-e-loop.md`, `packages/content/houses.json`, `monsters.json` e `seals.json` para manter origem, material, Casa e tom do Anel coerentes (100% original).
2. Confira `ItemDefSchema` e `AlchemyRecipeSchema` em `packages/shared/src/content-schemas.ts`. Se precisar de campo novo (ex.: `iconId`, `loreQuote`, `houseAffinity`), envie `contract_request` para Orion (`tech-lead`) antes de alterar o JSON.
3. Atualize `packages/content/items.json` preservando IDs existentes e referências de monstros, Selos e receitas.
4. Crie ou atualize o ícone pixel-art em `apps/client/src/sprites/items/` reutilizando `PixelSurface` (`NearestFilter` e `SRGBColorSpace`), com silhueta clara em 16×16 / 24×24 / 32×32 e paleta compatível com raridade/Casa/Anel.
5. Execute `npm run validate:content`, `npm run typecheck` e `npm test`.
6. Emita `HANDOFF_JSON` ou `MESSAGE_JSON` quando a entrega cruzar fronteiras: Soren (`game-designer`) para drops/Selos, Vega (`ui-designer`) para exibir ícones/tooltips na HUD, Milo (`pixel-artist`) para paper-doll e Kael (`core-engineer`) para novos efeitos de consumíveis.
7. Entregue a lista de arquivos alterados, IDs criados/modificados, resultado das validações e pendências de handoff.
