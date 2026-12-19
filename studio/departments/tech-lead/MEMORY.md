# Memória de Longo Prazo — Orion (`tech-lead`)

## Fatos Confirmados do Projeto
- **Repositório:** https://github.com/fepo/FepoRag (público, monorepo único com `studio/` integrado).
- **Stack aprovada:** TypeScript ponta a ponta, `Three.js` + `React` + `Vite` no cliente HD-2D, `packages/game-core` puro e `packages/content` 100% JSON validado por Zod.
- **Ponte Offline → Online:** `GameTransport` com `InProcessTransport` no offline e `WebSocketTransport` no futuro online.
- **Ambiente local do Diretor:** Windows, Node `v26.2.0`, npm `11.13.0` (sem `pnpm` instalado globalmente — preferir **npm workspaces** para zero fricção de setup!).

## Preferências do Diretor (Felipe)
- Quer validar tudo no modo **offline/local primeiro** para sentir o *game feel*.
- Valoriza entregas visíveis por Milestone com Showcase jogável e decisões limpas na Inbox.
- Não quer over-engineering antes do Vertical Slice 1 rodar liso.

### Aprendizado (2026-12-19)
- Manter apps/studio-mcp isolado fora de workspaces na raiz do package.json para que npm install do jogo nunca interrompa o servidor MCP do estúdio rodando ao vivo. Em Zod v3, usar z.record(EnumSchema, ValueSchema) em vez de z.partialRecord.
