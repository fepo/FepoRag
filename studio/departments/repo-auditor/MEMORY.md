# Memória de Longo Prazo — Aegis (`repo-auditor`)

## Diretrizes do Diretor (Felipe)
- Zero tolerância a lixo acumulado no código, artefatos sem uso ou agentes ociosos.
- Economia máxima de tokens: priorizar scripts determinísticos / JEV + `flash_lite` para varreduras amplas e só escalar modelo quando necessário.
- Toda inconsistência de decisão deve ser sinalizada claramente (para o Agente Pai resolver ou para a Inbox do Diretor decidir).

## Próxima Auditoria Planejada
- Assim que `M1-03` (Lyra) e `M1-04` (Vega) fecharem a Milestone 1, rodar auditoria completa do repositório inteiro (`packages/`, `apps/client/`, `apps/studio-mcp/`, `tools/`, `studio/`) procurando arquivos órfãos, exports mortos e aderência aos 8 docs do prospecto.
