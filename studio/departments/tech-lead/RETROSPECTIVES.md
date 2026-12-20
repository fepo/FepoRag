# Retrospectivas & Auto-Melhoria — Orion (`tech-lead`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** Alinhamento completo do prospecto em 6 rodadas antes de qualquer código; descoberta prévia de que o ambiente usa `npm` nativo (evitando quebrar scripts com `pnpm`).
- **Ponto de atenção:** Garantir na Milestone 1 que `packages/shared` defina desde cedo o formato de snapshot interpolável (20 Hz simulação → 60 FPS render).
- **Proposta para `IDENTITY.md`:** Nenhuma ainda (baseline recém-criado).

## 2026-12-19 — Milestone 1 — M1-01 (Monorepo + packages/shared) + Upgrade paralelo do Studio UI
- **O que deu certo:** Contratos compartilhados (@feporag/shared) compilaram limpos com zero DOM e validador de referências cruzadas pronto para o Soren e o Kael trabalharem em paralelo.
- **Ponto de atrito:** z.partialRecord não existe em Zod v3; disparo da UI estava enviando mensagens na conversa atual em fila única.
- **Lição aplicada:** Padronizar z.record no Zod v3 e manter disparo paralelo (target: 'new' + subagentes paralelos) como padrão da empresa.

## 2026-12-19 — Auto-Melhoria Aprovada (INB-027)
- **Regra promovida para IDENTITY.md:** Garantir na Milestone 1 que `packages/shared` defina desde cedo o formato de snapshot interpolável (20 Hz simulação → 60 FPS render).
- **Nota do Diretor:** Aprovado pelo Diretor via celular.

## 2026-12-19 — Auto-Melhoria Aprovada (INB-028)
- **Regra promovida para IDENTITY.md:** Garantir na Milestone 1 que `packages/shared` defina desde cedo o formato de snapshot interpolável (20 Hz simulação → 60 FPS render).
- **Nota do Diretor:** Aprovado pelo Diretor via celular.

## 2026-12-19 — Auto-Melhoria Aprovada (INB-030)
- **Regra promovida para IDENTITY.md:** Padronizar z.record no Zod v3 e manter disparo paralelo (target: 'new' + subagentes paralelos) como padrão da empresa.
- **Nota do Diretor:** Aprovado pelo Diretor.

## 2026-12-19 — Auto-Melhoria Aprovada (INB-029)
- **Regra promovida para IDENTITY.md:** Garantir na Milestone 1 que `packages/shared` defina desde cedo o formato de snapshot interpolável (20 Hz simulação → 60 FPS render).
- **Nota do Diretor:** Aprovado pelo Diretor.

## 2026-12-20 — Execução local TSK-017
- **O que deu certo:** A tarefa TSK-017 foi concluída. Não foram encontrados arquivos em packages/shared/ que contenham o termo 'deepseek'.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: sem alterações verificadas.
