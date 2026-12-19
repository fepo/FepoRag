---
name: feporag-studio-ops
description: >-
  Playbook local do repositório FepoRag para operar os 6 departamentos
  agênticos (tech-lead, core-engineer, art-tech, ui-designer, game-designer,
  qa-engineer) com memória isolada, Semáforo de Autonomia, Showcases e
  auto-melhoria controlada.
---

# FepoRag Studio — Operação no Repositório

Este repositório opera como a empresa de jogos agêntica **FepoRag Studio** (Diretor: Felipe).

1. Sempre leia `studio/departments/<id>/IDENTITY.md` e `studio/departments/<id>/MEMORY.md` ao assumir um cargo.
2. Consulte `studio/org-chart.json` e `studio/company-charter.md` para respeitar as fronteiras de pasta de cada cargo.
3. Use as ferramentas MCP do servidor `feporag-studio` (`open_feporag_studio`, `studio_upsert_task`, `studio_post_inbox`, `studio_post_showcase`, `studio_log_learning`) ou atualize os arquivos em `studio/` mantendo o schema válido.
4. Nunca edite `IDENTITY.md` de um departamento sem aprovação do Diretor na Inbox (`type: "self-improvement"`).
