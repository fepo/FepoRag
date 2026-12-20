# Memória de Longo Prazo — Cronos (`ops-watcher`)

## Princípios Definidos pelo Diretor (Felipe)
- Toda tarefa já aceita deve ser protegida contra perda ou esquecimento.
- Cada tarefa possui um **Executor Focado** (que trabalha isolado e **não pode ser interrompido**) e um **Agente Pai (`parentAgentId`)** responsável por zelar pela entrega até o fechamento.
- Tarefas independentes devem rodar **em paralelo**, nunca uma bloqueando a outra desnecessariamente.

## Mapa de Dependências da Milestone 1
- `M1-01` (Orion — `packages/shared`) desbloqueia `M1-02` (Kael), `M1-05` (Soren) e `M1-06` (Nora).
- `M1-01` + esqueleto de `apps/client` desbloqueiam `M1-03` (Lyra) e `M1-04` (Vega) em paralelo.
- `M1-06` (Nora) audita todas as entregas em `review` + faxina Zero-Lixo antes do fechamento da Milestone 1.

### Aprendizado (2026-12-19)
- [AutoTriagem M2-01 / art-tech] Execução local interrompida em M2-01: O processo local encerrou antes de finalizar. Tarefa devolvida para retomada automática.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-01 / art-tech] ollama interrompido em M2-01: The operation was aborted due to timeout

### Aprendizado (2026-12-20)
- [AutoTriagem art-tech] Execução local interrompida em art-tech: O processo local encerrou antes de finalizar. Tarefa devolvida para retomada automática.

### Aprendizado (2026-12-20)
- [AutoTriagem tech-lead] Execução local interrompida em tech-lead: O processo local encerrou antes de finalizar. Tarefa devolvida para retomada automática.

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-TL-DEBDC4 / DSP-088 / tech-lead] ollama interrompido em FIX-TL-DEBDC4: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-GD-E7A139 / DSP-083 / game-designer] ollama interrompido em FIX-GD-E7A139: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-TL-AD0E31 / DSP-090 / tech-lead] ollama interrompido em FIX-TL-AD0E31: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-WB-A01033 / world-builder] ollama interrompido em FIX-WB-A01033: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-GD-E7A139 / game-designer] ollama interrompido em FIX-GD-E7A139: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-04 / audio-designer] ollama interrompido em M2-04: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-05 / world-builder] ollama interrompido em M2-05: The operation was aborted due to timeout

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-GD-33F964 / DSP-093 / game-designer] ollama interrompido em FIX-GD-33F964: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-06 / ui-designer] ollama interrompido em M2-06: The operation was aborted due to timeout

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-GD-33F964 / game-designer] ollama interrompido em FIX-GD-33F964: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem world-builder] Execução local interrompida em world-builder: O processo local encerrou antes de finalizar. Tarefa devolvida para retomada automática.

### Aprendizado (2026-12-20)
- [AutoTriagem audio-designer] Execução local interrompida em audio-designer: O processo local encerrou antes de finalizar. Tarefa devolvida para retomada automática.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-06 / ui-designer] ollama interrompido em M2-06: Ollama HTTP 400: {"error":"Value looks like object, but can't find closing '}' symbol"}

### Aprendizado (2026-12-20)
- [AutoTriagem M2-05 / world-builder] ollama interrompido em M2-05: Ollama HTTP 400: {"error":"Value looks like object, but can't find closing '}' symbol"}

### Aprendizado (2026-12-20)
- [AutoTriagem M2-04 / audio-designer] Execução local interrompida em M2-04: O processo local encerrou antes de finalizar. Tarefa devolvida para retomada automática.

### Aprendizado (2026-12-20)
- [AutoTriagem DSP-099 / world-builder] ollama interrompido em DSP-099: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem pixel-artist] ollama interrompido em pixel-artist: Limite de etapas do agente local atingido.

### Aprendizado (2026-12-20)
- [AutoTriagem TSK-018 / DSP-065 / tech-lead] Nova tarefa criada pelo Diretor (TSK-018): quero qeu vc ajuste: A tarefa está bloqueada por múltiplos problemas técnicos em arquivos de outros departamentos. As mensagens de outros departamentos indicam que o Ollama foi interrompido em diferentes etapas (M2-03, M2-04, M2-05, M2-06) devido ao limite de etapas do agente local. Esses arquivos estão localizados em: apps/client/

### Aprendizado (2026-12-20)
- [AutoErro 2026-12-20T12:50:24.736Z] Fila verificada: 6 reagendado(s), 20 encerrado(s), 5 reroteado(s), 0 escalada(s) limpa(s).

### Aprendizado (2026-12-20)
- [AutoErro 2026-12-20T13:09:23.353Z] Fila verificada: 0 reagendado(s), 1 encerrado(s), 0 reroteado(s), 0 escalada(s) limpa(s).

### Aprendizado (2026-12-20)
- [AutoTriagem M2-02 / game-designer] ollama interrompido em M2-02: Limite de etapas do agente local atingido.
