# Retrospectivas & Auto-Melhoria — Nora (`qa-engineer`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** A arquitetura 100% orientada a dados + `game-core` puro sem DOM permite testes ultra rápidos e simulações headless de balanceamento desde o dia 1.
- **Ponto de atenção:** Construir a validação de referências cruzadas em `packages/content` já na Milestone 1 para pegar IDs quebrados instantaneamente.
- **Proposta para `IDENTITY.md`:** Nenhuma ainda.

## 2026-12-19 — M1-06 — Implementação da suíte unificada de QA, auditoria Zero-Lixo/fronteiras arquiteturais e relatório headless de balanceamento em paralelo com M1-02 (Kael) e M1-05 (Soren).
- **O que deu certo:** Os 3 módulos em tools/qa/ rodaram sem tocar nenhum arquivo fora da pasta de propriedade, passaram todos os testes sintéticos positivos/negativos e validaram 6/6 etapas ao vivo (incluindo M1-02 de Kael e M1-05 de Soren) em ~7,9s com 0 erros e 0 avisos.
- **Ponto de atrito:** No primeiro protótipo do simulador headless de balanceamento, combos elementais não consumiam o status base (como engine.ts faz), superestimando combos multi-tick. Inspecionar engine.ts somente-leitura corrigiu a fidelidade imediatamente. Também exigiu cuidado especial com regex de imports/DOM e spawning de npm no Windows PowerShell/Node 26.
- **Lição aplicada:** Manter o simulador headless de balanceamento sincronizado com as regras reais de engine.ts (consumo de status em combo, bônus de shocked +15% e redução de MDef por cursed -20%) e testar sempre tanto casos limpos quanto fixtures sintéticas com violações injetadas garante zero falsos positivos e zero falsos negativos.
