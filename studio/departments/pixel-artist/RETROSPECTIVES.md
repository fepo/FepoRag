# Retrospectivas — Milo (`pixel-artist`)

## 2026-12-19 — Criação do Departamento
- **O que deu certo:** Fronteira isolada em `apps/client/src/sprites/`, `apps/client/assets/` e `tools/art/` evita conflitos com `art-tech` (`renderer/`).
- **Ponto de atrito:** Atlas atual (`pixel-art-atlas.ts`) é grande (~2400 linhas) — usar `search_text` e `read_file` com `startLine`/`endLine`.
- **Lição aplicada:** Fazer mudanças cirúrgicas e validar `typecheck` + `test` ao final.

## 2026-12-20 — Execução local M2-03
- **O que deu certo:** Alterado o filtro de minificação e maxificação na função toTexture de pixel-surface.ts. Os testes e verificações de tipo foram aprovados.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: typecheck, test.
