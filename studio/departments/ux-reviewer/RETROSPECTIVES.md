# Retrospectivas & Auto-Melhoria — Iris (`ux-reviewer`)

## 2026-12-19 — Criação do Cargo (Solicitação do Diretor)
- **Contexto:** Diretor identificou fricção de UX no Kanban e solicitou revisão autônoma contínua da UI do estúdio e do jogo.
- **Primeira diretriz incorporada:** Validar sempre estados de botão vs. estado real do agente (Backlog → Iniciar; Em Andamento → Prova Ao Vivo / Ver Log / Acionar Pai se travada; Revisão → Aprovar).

## 2026-12-19 — Inspeção Visual HD-2D da Milestone 1 (localhost:5173)
- **O que deu certo:** Zero erros de console ou WebGL; troca de Casa em tempo real, portal entre mapas, ciclo dia/noite e mira AoE funcionaram de primeira.
- **Ponto de atrito:** Tooltip da hotbar ficou atrás do painel de log; nomes no pill superior e hotbar truncaram; Sapos de Cristal punem muito rápido na chegada dos Prados.
- **Lição aplicada:** Sempre inspecionar no navegador real com modelo flash antes de declarar UX fechada — pega detalhes reais invisíveis em testes unitários/SSR.

## 2026-12-19 — Execução local TSK-010
- **O que deu certo:** A tarefa TSK-010 foi concluída com sucesso. O arquivo de revisão foi criado em `docs/reviews/` e a validação foi executada com sucesso. A beleza dos gráficos de Ragnarok será revisada conforme as diretrizes estabelecidas.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: validate:content.

## 2026-12-19 — Execução local DSP-048
- **O que deu certo:** Validação de conteúdo concluída com sucesso. Todos os arquivos foram verificados e estão em conformidade com as regras estabelecidas. Próximos passos: atualizar MEMORY.md/RETROSPECTIVES.md via studio_log_learning e enviar os arquivos alterados por studio_submit_task.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: validate:content.
