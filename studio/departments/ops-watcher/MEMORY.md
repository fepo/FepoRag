# Memória de Longo Prazo — Cronos (`ops-watcher`)

## Princípios Definidos pelo Diretor (Felipe)
- Toda tarefa já aceita deve ser protegida contra perda ou esquecimento.
- Cada tarefa possui um **Executor Focado** (que trabalha isolado e **não pode ser interrompido**) e um **Agente Pai (`parentAgentId`)** responsável por zelar pela entrega até o fechamento.
- Tarefas independentes devem rodar **em paralelo**, nunca uma bloqueando a outra desnecessariamente.

## Mapa de Dependências da Milestone 1
- `M1-01` (Orion — `packages/shared`) desbloqueia `M1-02` (Kael), `M1-05` (Soren) e `M1-06` (Nora).
- `M1-01` + esqueleto de `apps/client` desbloqueiam `M1-03` (Lyra) e `M1-04` (Vega) em paralelo.
- `M1-06` (Nora) audita todas as entregas em `review` + faxina Zero-Lixo antes do fechamento da Milestone 1.
