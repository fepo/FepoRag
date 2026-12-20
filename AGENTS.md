# FepoRag Studio

## Projeto
- MMORPG HD-2D em TypeScript, React e Three.js. `apps/client` contém a interface e a cena.
- `packages/game-core` concentra a simulação; `packages/shared` define contratos Zod; `packages/content` guarda conteúdo JSON com IDs e referências cruzadas.
- `apps/director-bot` e `apps/studio-mcp` operam o estúdio. `studio` guarda quadro e memória. `tools/qa` reúne verificações.
- Monstros, itens e magias ficam em `packages/content/*.json`. Drops ficam nos registros de monstros. Não foi identificado schema de NPCs ou diálogos.
- Use os schemas existentes e valide com `npm run validate:content`. Outros comandos úteis são `npm test`, `npm run typecheck`, `npm run build:client` e `npm run qa`.

## Fluxo híbrido
- Gemini no Antigravity cuida da arquitetura, decisões de design e bugs complexos entre arquivos. Escreve planos curtos em `TASK.md` e revisa o resultado com `git diff`.
- Qwen3 local recebe tarefas delimitadas de boilerplate, dados JSON e tabelas de monstros, itens, skills, drops e diálogos, testes unitários, comentários, documentação técnica, resumos de logs, correções isoladas e mensagens de commit.
- Respeite os arquivos permitidos e proibidos em `TASK.md`. Escale dúvidas de schema, design ou mudanças entre áreas ao Gemini.
- Leia somente o contexto necessário. Use `git diff` para revisar e repasse ao Gemini apenas caminhos e resumos curtos.
- Faça commits pequenos quando autorizados. Use `git restore -- <arquivo>` apenas para descartar mudanças próprias após conferir o diff. Preserve alterações alheias e não faça push sem pedido.

## Operação do estúdio
- Ao assumir um cargo, leia `studio/departments/<cargo>/IDENTITY.md` e `MEMORY.md`. Consulte `studio/org-chart.json` e `studio/company-charter.md`.
- Edite somente a área do cargo. Dúvidas criativas, conflitos e entregas vão para Inbox ou Showcase. Pilares `docs/01` a `docs/07`, identidade e fechamento de milestone na main exigem aprovação do Diretor.
- Registre aprendizados em `MEMORY.md` e `RETROSPECTIVES.md` após entregas. Propostas de identidade passam pela Inbox. Remova órfãos criados pela própria mudança.
- Solicite especialistas novos ou mudanças de equipe pela Inbox do Diretor.
- A documentação do estúdio segue `flash_lite` em `studio/model-routing.json`. Prefira estado resumido ou por departamento.
- Consulte `docs/00-roadmap-prospecto.md` e `docs/01` a `docs/08` antes de decisões de arquitetura, combate, lore ou arte.
