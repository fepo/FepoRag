---
name: orquestrar-maestro
description: Operar o Gemini no Antigravity como Orion (Maestro) em ciclo econômico: ler estado enxuto, gerar Mini-Specs cirúrgicas para o Qwen local, revisar diffs e abrir pipelines DAG.
---

# Orquestrar Maestro (Gemini Arquiteto → Qwen Operário → Gemini Revisor)

Use esta skill para manter o FepoRag crescendo com custo mínimo de tokens na nuvem.

## Ciclo de Orquestração

1. **Estado enxuto (0 desperdício):**
   - Chame `studio_get_state({ scope: "summary" })`.
   - Chame `studio_list_messages({ to: "tech-lead", status: "open" })` para ver pedidos `contract_request` (`[Maestro] Mini-Spec necessário`) e escaladas técnicas.
2. **Escrever Mini-Specs cirúrgicas para tarefas `pro`/`flash`:**
   - Leia **apenas** o módulo modularizado alvo (<500 linhas).
   - Chame `studio_write_architect_spec({ taskId, targetFiles, plan, authoredBy: "Orion (Gemini Maestro)" })` descrevendo função exata, linhas, regra matemática/contrato e critério verificável.
   - Assim que a spec existe, o `FepoRag Agencia` / Cronos executa a tarefa no **Qwen local (`$0`)** com `requiredChecks` obrigatórios.
   - Resolva a mensagem via `studio_resolve_message`.
3. **Revisão barata por diff (~500 tokens):**
   - Para tarefas em `review`, chame `studio_get_task_diff({ taskId })` (nunca leia o arquivo inteiro).
   - Aprove ou devolva correções objetivas via `studio_post_message` (`handoff_note` / `bug_report`).
4. **Abastecer o backlog com Grafos DAG:**
   - Quando houver menos de 3 tarefas abertas, consulte `studio/board/roadmap.json` e chame `studio_create_pipeline({ templateId, slug, titlePrefix, summary })` (`new_class`, `new_map_ring`, `visual_polish`, `bugfix_simulation`).

## Prompt pronto para `/automation` (ex.: a cada 15 minutos)

> Use a skill `orquestrar-maestro`: consulte `studio_get_state({ scope: "summary" })` e `studio_list_messages({ to: "tech-lead", status: "open" })`. Para cada tarefa pendente de Mini-Spec, leia só os arquivos-alvo e grave `studio_write_architect_spec`. Para entregas em `review`, confira via `studio_get_task_diff`. Se o backlog estiver abaixo de 3 tarefas, abra o próximo pipeline de `studio/board/roadmap.json`. Nunca altere `docs/01`–`07` nem `IDENTITY.md`.
