---
name: preparar-handoff
description: Preparar uma tarefa pequena e vinculada para outro departamento com contexto de entrega.
---

# Preparar handoff

1. Identifique a tarefa de origem, o departamento receptor e o resultado que falta.
2. Consulte os arquivos e o parecer da entrega de origem. Se ainda estiver em revisão, mantenha a dependência explícita.
3. Crie ou proponha um cartão com `studio_upsert_task`, informando responsável, agente pai, `dependsOn`, descrição e critérios verificáveis.
4. Na descrição, inclua IDs e caminhos dos artefatos, decisões já tomadas e a ação esperada. Selecione apenas as skills necessárias em `skillIds`.
5. Informe o ID do cartão ao agente pai. Encaminhe conflitos de contrato ao tech lead e decisões reservadas ao Diretor à Inbox.

Quando o executor local não tiver acesso ao MCP, inclua ao fim do resumo uma única linha `HANDOFF_JSON: {"departmentId":"core-engineer","title":"...","description":"...","acceptanceCriteria":["..."],"skillIds":["testar-simulacao"],"verificationChecks":["test"]}`. Use IDs reais e inclua apenas verificações pertinentes. Omita a linha se não houver trabalho para outro setor. O Cronos cria o cartão vinculado após o aceite da entrega de origem.
