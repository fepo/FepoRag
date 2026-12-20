# Estudo do canal Maestros da IA

Início em 19/12/2026. Canal [Maestros da IA](https://www.youtube.com/@maestrosdaia).
Objetivo: aproveitar práticas de desenvolvimento multiagente para ampliar a autonomia do FepoRag Studio com critérios de qualidade verificáveis.

## Método

Três frentes de pesquisa cobriram orquestração, desenvolvimento e autonomia. Nesta rodada, a evidência disponível foi a descrição e, quando presentes, os capítulos publicados pelo canal. As legendas retornaram vazias. Os registros abaixo ainda precisam de conferência do conteúdo integral. As aplicações são hipóteses para o FepoRag.

Para cada vídeo novo, registrar título, link, evidência consultada, prática, hipótese e resultado do experimento. Evitar repetir vídeos pelo ID. Registrar lacunas de acesso e retomar quando houver conteúdo disponível.

## Vídeos estudados

| Vídeo | Evidência pública | Aplicação proposta |
| --- | --- | --- |
| [OK, O PROMPT MORREU. Mas o que é melhor, LOOPS ou GRAFOS?](https://www.youtube.com/watch?v=qj19tA1_bQI) | 4:58 execução e verificação, 7:41 delegação, 10:58 grafos, 19:29 custo. A descrição relata comparação no mesmo desafio. | Comparar uma tarefa pequena com execução simples e com execução mais revisão. Medir qualidade, tempo e custo antes de ampliar paralelismo. |
| [Agentes Infinitos](https://www.youtube.com/watch?v=4mtKOBku5cM) | 9:56 métricas e apostas, 13:58 limites de autonomia, 19:48 supervisão. | Permitir experimentos delimitados com métrica e condição de parada. Manter mudanças de identidade sujeitas ao Diretor. |
| [O NOVO Recurso VICIANTE do Claude Code](https://www.youtube.com/watch?v=j3AV7xsCepI) | 4:00 divisão pesquisa/execução, 7:26 referências, 10:10 executor e supervisor, 25:50 paralelismo. | Incluir no handoff referências, evidências e pendências para o revisor continuar sem reconstruir o contexto. |
| [Como Operar Um Time de Agentes de IA no Claude Code](https://www.youtube.com/watch?v=QW97zIW6clU) | 3:22 visão de sessões, 6:16 pesquisas paralelas. | Exibir tarefa, responsável e estado no quadro existente. Verificar primeiro se o painel atual já oferece essa visão. |
| [Engenheiros da Anthropic Pararam de Construir Agentes de IA](https://www.youtube.com/watch?v=7fUt20ytjUA) | 1:59 skills, 3:55 agentes, 7:00 escolha entre ambos. | Reutilizar skills existentes para procedimentos repetidos. Justificar novos cargos por responsabilidade e fronteira próprias. |
| [Como Construir Agentes de IA que Evoluem Sozinhos](https://www.youtube.com/watch?v=p8iB3CU5J1E) | 10:41 critérios de verificação, 18:16 memória, 23:44 ciclo de trabalho. | Registrar critérios no cartão e evidência no fechamento. Consolidar aprendizados em memória revisada. |
| [Andrej Karpathy Resolveu o MAIOR PROBLEMA do Claude Code](https://www.youtube.com/watch?v=xulN7JPUEtU) | 4:33 memória, 5:47 crescimento, 9:08 consolidação agendada. | Revisar memórias por departamento, preservando fatos úteis e referências ao ocorrido. |
| [Juntei Claude Code e Codex pra consertar meu app](https://www.youtube.com/watch?v=5Cj7qxnIJro) | 2:22 evidência e veredito, 5:55 saída do comando, 18:16 trabalho isolado. | Exigir veredito explícito do revisor junto aos resultados dos testes e aos critérios do cartão. |
| [6 Exércitos de IA](https://www.youtube.com/watch?v=SCANBhqmXrk) | 2:41 revisão e testes, 13:50 paralelismo e memória. | Compartilhar somente contexto necessário à tarefa e resultados confirmados entre departamentos. |
| [IA Cria Empresas Inteiras Sem Humanos – Paperclip](https://www.youtube.com/watch?v=Gj6vy4fyggs) | A descrição apresenta hierarquia e orçamento por agente. | Medir custo por entrega e por cargo antes de propor novos agentes. Acompanhar a responsabilidade do agente pai. |
| [Como Criar um Agente de Edição de Vídeos que Melhora SOZINHO](https://www.youtube.com/watch?v=V3xpq0Dkjo8) | 3:51 regras, 5:33 prova cega. A descrição relata avaliação de versões. | Comparar duas entregas com a mesma rubrica antes de alterar procedimentos de arte ou interface. |
| [Nosso Exército de Agentes de IA para Produzir Conteúdo 24/7](https://www.youtube.com/watch?v=o__wjBIjehY) | 2:02 prova, 3:16 escala, 3:49 especialista. | Verificar consistência entre especialistas usando exemplos e critérios comuns. |
| [Deixei o Claude Controlar um Canal de 100k Inscritos](https://www.youtube.com/watch?v=9jwWtIxL0Kk) | 2:50 aprovação, 3:33 custo, 5:47 regras alteradas por feedback. | Registrar quem aprovou, custo e efeito das mudanças nas próximas entregas. |

## Primeiro experimento

1. Orion escolhe um cartão pequeno e confere os mecanismos de revisão já existentes.
2. O executor entrega o resultado, os critérios e os comandos executados. QA verifica a entrega separadamente e registra o veredito e as evidências.
3. Em caso de reprovação, retornar falhas específicas ao executor. Propor até duas correções antes de encaminhar o bloqueio ao agente pai.
4. Comparar com cartões semelhantes quanto a aprovação na primeira rodada, tempo, custo disponível e intervenção humana. Registrar amostra e limitações antes de mudar o processo.

Este experimento é uma proposta. Usar o quadro e os mecanismos de revisão atuais antes de alterar código ou criar novos cargos. Mudanças permanentes de identidade seguem a aprovação do Diretor.

## Próxima rodada

- Consultar a aba Vídeos do canal e priorizar títulos sobre equipes de agentes, desenvolvimento, memória e avaliação.
- Confirmar a autoria pelo canal e registrar IDs já estudados para evitar duplicação.
- Buscar legendas públicas quando disponíveis. Se só houver descrição e capítulos, manter o registro como parcial.
- Verificar o resultado do piloto e registrar novas hipóteses com evidência. Solicitar decisões criativas ou alterações de identidade pela Inbox do Diretor.
