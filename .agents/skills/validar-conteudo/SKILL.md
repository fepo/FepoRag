---
name: validar-conteudo
description: Validar registros JSON de conteúdo, seus schemas e referências no FepoRag.
---

# Validar conteúdo

1. Identifique os registros solicitados em `packages/content/` e o schema correspondente em `packages/shared/`.
2. Confira IDs únicos, referências existentes e os valores definidos na tarefa. Preserve os valores fora do escopo.
3. Faça a alteração apenas nos registros permitidos e execute `npm run validate:content`.
4. Se o schema não comportar a proposta, registre a dúvida para o responsável pelo contrato. Evite criar campos sem acordo.
5. Entregue os arquivos alterados, o resultado da validação e eventuais pendências.
