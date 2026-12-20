# Spec de implementação — Autonomia dos agentes

## Objetivo

Permitir que o estúdio execute, revise e feche tarefas técnicas elegíveis sem depender de aprovação manual do Diretor a cada entrega. Preservar as decisões criativas, alterações dos pilares e fechamento de Milestone para o Diretor. Manter JEV e Qwen3 nas tarefas mecânicas e Gemini/Codex nas decisões complexas.

## Estado observado

- `packages/studio-core/src/store.ts` considera dependências em `review` ou `done` prontas para despacho.
- `apps/director-bot/src/codex-agent.ts` aceita uma resposta estruturada `completed` sem exigir verificações registradas. O executor Ollama exige uma verificação após a última edição, mas ela pode ser genérica.
- `apps/director-bot/src/cronos-dispatcher.ts` move a tarefa local para `review` e publica Showcase. A aprovação de Showcase em `store.ts` não conclui diretamente a tarefa.
- O README do bot descreve agendamento externo do Cronos. A execução recorrente no ambiente ainda precisa ser confirmada.

## Decisão de desenho

Foram consideradas duas opções. A primeira libera toda entrega ao chegar a `review`, com menor latência e risco de propagar defeitos. A segunda exige revisão técnica registrada antes de liberar dependências. Adotar a segunda, reaproveitando os estados existentes e adicionando evidência de revisão por tentativa.

O estado `review` significa entrega aguardando revisão. `done` significa aceite técnico registrado ou aceite do Diretor quando exigido. Showcases seguem como vitrine e podem solicitar ajustes. Tarefas antigas em `done` permanecem válidas para o backlog existente, sem fabricar evidências retroativas.

## Etapa 1 — Contrato de entrega e revisão

Arquivos previstos: `packages/studio-core/src/types.ts`, `packages/studio-core/src/store.ts` e testes de `packages/studio-core`.

- [ ] Associar à tarefa a tentativa de entrega, arquivos alterados, identificação do conteúdo revisado, verificações executadas com código de saída e parecer.
- [ ] Modelar parecer como aprovado, ajustes solicitados ou decisão humana necessária. Registrar responsável, motivo e data.
- [ ] Exigir `done` para liberar dependências em `auditBacklog`; detectar referência ausente e ciclo, reportando bloqueio.
- [ ] Manter o aceite do Diretor para escopo criativo, identidade, pilares e fechamento de Milestone. Definir a necessidade de aceite no card; tarefas técnicas elegíveis podem ser aprovadas pela revisão técnica.
- [ ] Testar dependência em revisão, concluída, ausente e cíclica, além de leitura de cards antigos.

## Etapa 2 — Revisão independente

Arquivos previstos: `apps/director-bot/src/cronos-dispatcher.ts`, `apps/director-bot/src/codex-agent.ts`, `apps/director-bot/src/ollama-agent.ts` e testes de `apps/director-bot`.

- [ ] Executar as verificações aplicáveis depois da última alteração e registrar os resultados. Definir as verificações por tipo de tarefa, incluindo testes do módulo, `typecheck`, `validate:content` e QA visual quando aplicável.
- [ ] Encaminhar a entrega a Nora para revisão independente. Usar resultados determinísticos para critérios objetivos e revisão técnica para os demais. Critério sem evidência permanece pendente.
- [ ] Aceitar apenas evidência correspondente ao conteúdo revisado. Se os arquivos mudarem, invalidar o parecer e repetir as verificações necessárias.
- [ ] Ao aprovar, marcar `done` e liberar dependências. Ao pedir ajustes, devolver a tarefa ao backlog com motivo e referência à tentativa. Encaminhar dúvidas de contrato a Orion e decisões reservadas ao Diretor à Inbox.
- [ ] Limitar a duas novas tentativas automáticas após reprovação; esgotado o limite, manter bloqueado e registrar a pendência para análise. Impedir duplicação de despachos da mesma tentativa.
- [ ] Testar aprovação, reprovação, evidência ausente ou desatualizada, retomada após interrupção e esgotamento de tentativas com executores simulados.

## Etapa 3 — Execução contínua e isolamento

Depende das etapas 1 e 2. Arquivos previstos: `apps/director-bot/src/cronos-dispatcher.ts`, testes correspondentes e documentação operacional do bot.

- [ ] Confirmar no ambiente o agendamento do Cronos e medir ciclos concluídos. Exibir último ciclo, pendências e motivo de bloqueio no relatório existente.
- [ ] Experimentar um worktree por tarefa em uma cópia de teste limpa. Registrar a base e os arquivos da entrega; preservar o trabalho local existente. A integração deve ser coordenada e revalidada sobre a base atual.
- [ ] Habilitar paralelismo somente após comprovar isolamento e integração de duas tarefas independentes. Em conflito, manter ambas as entregas disponíveis e escalar a Orion.
- [ ] Não criar commits, publicar ou alterar a branch `main` automaticamente sem autorização específica.

## Etapa 4 — Delegação e operação

Depende das etapas 1 e 2. Arquivos previstos: `studio/company-charter.md`, `studio/org-chart.json` e documentação operacional, mediante aprovação do Diretor para mudanças de regras.

- [ ] Registrar quais decisões técnicas cada cargo pode tomar e quais precisam de handoff ou Inbox.
- [ ] Manter o roteamento atual de modelos. Registrar custo e tempo por entrega, tentativas e escaladas usando a telemetria existente quando disponível.
- [ ] Fazer um piloto com uma tarefa de conteúdo e outra de código. Demonstrar conclusão e bloqueio corretamente, incluindo um pedido de decisão criativa.

## Sequência e aceite

1. Entregar a etapa 1 com testes de contrato e dependências. Ela estabelece os estados usados nas demais.
2. Entregar a etapa 2 com testes de integração do fluxo `backlog → in_progress → review → done` e do retorno para ajustes.
3. Validar as etapas 3 e 4 separadamente após o piloto. A configuração do agendamento depende do ambiente de execução.
4. Executar `npm --workspace=@feporag/studio-core run test`, `npm --prefix apps/director-bot test` e, antes da integração, `npm run qa`.

O piloto passa quando uma tarefa técnica elegível chega a `done` com evidência independente, sua dependente só inicia depois disso e uma tarefa criativa permanece aguardando o Diretor. Registrar o tempo de revisão antes e depois do piloto para avaliar o custo adicional. Sem prova no ambiente, manter a etapa correspondente como pendente.

## Fora do escopo

Trocar provedores de modelos, redesenhar o jogo, alterar pilares do Prospecto ou automatizar publicação e fechamento de Milestone.

## Estado da implementação

A revisão técnica, as dependências, as tentativas limitadas, a telemetria local e o ciclo contínuo estão implementados. O modo worktree é opcional e o paralelismo do Codex foi verificado em repositório temporário. A matriz operacional e a ativação estão no README do bot.

Os pilotos automatizados de código e conteúdo usam arquivos temporários. O agendamento permanente e a validação com agentes reais no ambiente continuam pendentes de execução. A Constituição e os pilares permanecem inalterados.
