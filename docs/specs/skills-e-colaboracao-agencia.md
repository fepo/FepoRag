# Proposta de skills e colaboração do estúdio

## Referência e limites

O vídeo [Maestros da IA](https://www.youtube.com/watch?v=7fUt20ytjUA) descreve a palestra de Barry Zhang e Mahesh Murag e discute quando manter agentes separados. A análise aqui usa a descrição e os capítulos publicados do vídeo, a [programação da palestra](https://ai.engineer/code/2025) e os textos da Anthropic sobre [skills](https://www.anthropic.com/research/equipping-agents-for-the-real-world-with-agent-skills), [contexto](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) e [colaboração](https://www.anthropic.com/research/multi-agent-research-system). As legendas do vídeo não ficaram disponíveis para leitura integral.

## Situação atual

- `studio/org-chart.json` já define responsáveis e fronteiras. `studio/model-routing.json` prevê níveis de execução e JEV.
- `StudioTask` já tem departamento, agente pai, dependências, critérios e verificações. Entregas registram revisão e arquivos.
- `cronos-dispatcher.ts` reúne identidade, memória e documentos, poda o contexto e despacha o executor. O diretório local de skills contém apenas `feporag-studio-ops`.
- A proposta existente em `docs/specs/autonomia-agentes.md` registra revisão e execução contínua implementadas. A ativação permanente e a validação com agentes reais ainda precisam ser comprovadas.

## Organização proposta

Manter os departamentos como responsáveis por decisões e entregas. Cada execução recebe contexto novo e somente as skills relevantes. Uma skill descreve um procedimento reutilizável, com nome, descrição, passos, referências e scripts opcionais. O mesmo procedimento pode servir a vários departamentos.

Começar por poucas skills locais, em `.agents/skills/<nome>/SKILL.md`.

| Skill proposta | Uso |
| --- | --- |
| `validar-conteudo` | Conferir schemas, IDs e referências em `packages/content` |
| `revisar-entrega` | Conferir critérios, arquivos e resultados das verificações |
| `preparar-handoff` | Descrever o que o próximo setor recebe e precisa produzir |
| `testar-simulacao` | Executar testes e simulações pertinentes ao motor |
| `revisar-interface` | Verificar estados de tela e registrar evidências visuais |

Cada skill deve indicar quando usar, entradas, saída esperada, passos, validação e quando escalar. O catálogo entrega inicialmente nome e descrição. O executor carrega o corpo e os anexos apenas quando necessários. As instruções obrigatórias do cargo continuam presentes. A existência de `SKILL.md` não garante carregamento pelos executores locais, portanto a integração deve ser explícita.

## Tarefas menores

Uma tarefa deve produzir um resultado verificável, ter um responsável e listar entradas, arquivos permitidos, critérios, verificações e dependências. Dividir quando houver resultados independentes, mudança de responsável ou decisões diferentes. Manter juntas alterações que precisam ser verificadas em conjunto.

Exemplo de uma nova magia

1. Soren descreve os valores e referências conforme os pilares aprovados.
2. Soren atualiza o registro JSON e roda `npm run validate:content` após o aceite da especificação.
3. Se a magia exigir uma mecânica inexistente, Kael recebe uma tarefa de implementação com o contrato acordado e testes do motor.
4. Nora verifica a integração após a conclusão das dependências. Vega ou Lyra recebem tarefas próprias somente se houver mudança de interface ou efeito visual.

Cada cartão usa os campos existentes sempre que possível. Acrescentar, se necessário, referências a skills, entradas e entregáveis. A dependência só libera após aceite técnico ou do Diretor, conforme a política vigente. Uma alteração de contrato gera handoff para Orion.

## Comunicação entre setores

Usar o quadro como registro durável. Um handoff deve apontar tarefa de origem, destinatário, artefatos, decisão tomada, pendência e critério de resposta. Enviar por tarefa vinculada e devolver resultado ou pedido de esclarecimento no mesmo vínculo. Evitar conversas abertas sem condição de término.

Cronos despacha apenas tarefas prontas, preserva o foco em andamento e verifica dependências. Limitar trabalho simultâneo e tentativas. Em caso de conflito de contrato, encaminhar a Orion. Decisões criativas reservadas, mudanças de identidade e fechamento de milestone permanecem com o Diretor na Inbox. Registrar decisões e aprendizados no departamento responsável.

## Execução e medição

- Tier 0 executa validadores e scripts; modelos leves cuidam de classificação, documentação e alterações delimitadas. Reservar modelos mais capazes para decisões e falhas complexas.
- O despacho escolhe as skills por tarefa e injeta somente as selecionadas nos fluxos Codex e Ollama. Registrar quais foram usadas e a versão ou revisão do arquivo.
- Medir tokens de entrada e saída da execução, custo quando disponível, tempo até aceite, número de tentativas e retrabalho. A estimativa atual de economia de contexto não substitui o consumo real.
- Abrir sessões paralelas para tarefas independentes com áreas separadas. Usar o isolamento existente quando disponível e coordenar a integração. Registrar falhas e retomar sem duplicar entregas.

## Etapas propostas

1. Criar `validar-conteudo` e `preparar-handoff` com exemplos e verificações. Conferir a descoberta e a seleção com tarefas representativas.
2. Adaptar o despacho em `apps/director-bot` para carregar skills nos dois executores. Testar seleção, ausência de skill e limite de contexto com executores simulados.
3. Reaproveitar dependências e entregas em `packages/studio-core` para representar handoffs. Testar ciclo entre dois departamentos, revisão recusada e retomada após interrupção.
4. Rodar um piloto com conteúdo e código usando os modelos reais. Comparar custo e qualidade com tarefas equivalentes anteriores antes de ampliar a operação.

Preservar os pilares aprovados, as identidades e a política de aprovação. Mudanças permanentes nesses documentos seguem a Inbox do Diretor. Não habilitar despacho contínuo antes de confirmar o agendamento e o piloto no ambiente.

## Primeira implementação

As skills locais incluem `planejar-tarefa`, `preparar-handoff`, `validar-conteudo`, `revisar-entrega`, `testar-simulacao`, `revisar-interface` e `revisar-arte-tecnica`. O MCP oferece `studio_list_skills` e aceita `skillIds` em `studio_upsert_task`. Cada cartão pode selecionar até três skills antes de iniciar. Cartões existentes seguem com o contexto anterior até receberem uma seleção explícita.

Quando `preparar-handoff` está selecionada, o executor local pode incluir uma linha `HANDOFF_JSON` no resumo. O Cronos registra a proposta na entrega e cria o cartão do setor destinatário após a origem chegar a `done`. O cartão recebe a dependência, o agente pai e os arquivos de origem. Propostas inválidas vão para a Inbox. A criação é idempotente e a sequência automática é limitada a três repasses.

### Verificação e piloto

- Os testes cobrem carregamento seletivo, preservação do prompt anterior, skills inválidas, aceite antes do repasse e ausência de duplicação.
- Para comparar respostas locais com e sem skill, compile `studio-core` e `director-bot`, depois execute `node tools/qa/evaluate-studio-skills.mjs --json`. Use `--role=game-designer` para um único departamento.
- O comparador usa casos sintéticos e verificações objetivas. Ele respeita a reserva do Ollama e encerra se outro executor estiver usando o modelo. Os resultados não garantem desempenho em todas as tarefas reais ou em outros modelos.
- Faça o piloto com cartões novos e revise qualidade, consumo e retrabalho antes de ampliar o uso. As identidades, a seleção de modelos e os cartões ativos permanecem preservados.
