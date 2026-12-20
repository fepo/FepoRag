# Retrospectivas & Auto-Melhoria — Nora (`qa-engineer`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** A arquitetura 100% orientada a dados + `game-core` puro sem DOM permite testes ultra rápidos e simulações headless de balanceamento desde o dia 1.
- **Ponto de atenção:** Construir a validação de referências cruzadas em `packages/content` já na Milestone 1 para pegar IDs quebrados instantaneamente.
- **Proposta para `IDENTITY.md`:** Nenhuma ainda.

## 2026-12-19 — M1-06 — Implementação da suíte unificada de QA, auditoria Zero-Lixo/fronteiras arquiteturais e relatório headless de balanceamento em paralelo com M1-02 (Kael) e M1-05 (Soren).
- **O que deu certo:** Os 3 módulos em tools/qa/ rodaram sem tocar nenhum arquivo fora da pasta de propriedade, passaram todos os testes sintéticos positivos/negativos e validaram 6/6 etapas ao vivo (incluindo M1-02 de Kael e M1-05 de Soren) em ~7,9s com 0 erros e 0 avisos.
- **Ponto de atrito:** No primeiro protótipo do simulador headless de balanceamento, combos elementais não consumiam o status base (como engine.ts faz), superestimando combos multi-tick. Inspecionar engine.ts somente-leitura corrigiu a fidelidade imediatamente. Também exigiu cuidado especial com regex de imports/DOM e spawning de npm no Windows PowerShell/Node 26.
- **Lição aplicada:** Manter o simulador headless de balanceamento sincronizado com as regras reais de engine.ts (consumo de status em combo, bônus de shocked +15% e redução de MDef por cursed -20%) e testar sempre tanto casos limpos quanto fixtures sintéticas com violações injetadas garante zero falsos positivos e zero falsos negativos.

## 2026-12-19 — Execução local DSP-024
- **O que deu certo:** Documentação compartilhada criada com sucesso. Testes automatizados para QA foram implementados e validados. Todos os checks foram concluídos com sucesso.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: test.

## 2026-12-19 — Execução local DSP-031
- **O que deu certo:** ✅ Todos os checks foram concluídos com sucesso. A validação de conteúdo e testes passaram. A entrega está pronta para ser revisada e publicada.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: validate:content, test.

## 2026-12-19 — Execução local DSP-050
- **O que deu certo:** Testes automatizados criados e executados com sucesso. A tarefa está concluída.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: test.

## 2026-12-20 — Atendimento à diretiva DSP-028 ("teste") e triagem de MSG-067 (conflito de integração em DSP-029 / tests/qa-checks.js).
- **O que deu certo:** Pipeline npm run qa validou 7/7 etapas (typecheck, builds, validate:content, game-core tests, check-hygiene, balance-sanity e jev-review) e npm run playtest passou com 0 achados críticos.
- **Ponto de atrito:** A mensagem MSG-067 referenciava uma worktree temporária (feporag-task-wsTDSU) e um caminho legado (tests/qa-checks.js) que já não existiam em disco.
- **Lição aplicada:** Sempre validar existência real em git worktree list e no checkout principal antes de tentar mesclar worktrees antigas de conflitos já descartados; manter o gate único via npm run qa (7/7).
