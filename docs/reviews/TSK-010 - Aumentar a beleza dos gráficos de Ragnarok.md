# TSK-010 - Aumentar a beleza dos gráficos de Ragnarok

## Descrição

O Diretor solicitou que o jogo carregue mais da "beleza" dos gráficos de Ragnarok. Isso envolve uma revisão e melhoria da estética visual do jogo, com foco em elementos como iluminação, contraste, harmonia de cores e clareza dos elementos visuais.

## Problemas Identificados

1. **Iluminação e Contraste:** A HUD do jogo precisa ser revisada para garantir que os elementos sejam legíveis em diferentes condições de iluminação (Diurna, Crepuscular e Noturna).
2. **Harmonia de Cores:** A paleta de cores das 4 Casas precisa ser revisada para garantir que haja harmonia e consistência visual.
3. **Clareza dos Telegraphs de Combate:** Os telegraphs de combate precisam ser revisados para garantir que sejam claros e não causem confusão ao jogador.
4. **Pixel Art e NearestFilter:** A qualidade do pixel art precisa ser verificada para garantir que não haja pixel borrado e que o `NearestFilter` seja aplicado corretamente.

## Correções Sugeridas

1. **Revisar a HUD:** Testar a HUD em diferentes condições de iluminação e ajustar o contraste e a legibilidade dos números de dano.
2. **Revisar a Paleta de Cores:** Garantir que a paleta de cores das 4 Casas seja harmoniosa e consistente.
3. **Revisar os Telegraphs de Combate:** Garantir que os telegraphs sejam claros e não causem confusão ao jogador.
4. **Verificar o NearestFilter:** Garantir que o `NearestFilter` seja aplicado corretamente para evitar pixels borrados.

## Dono da Correção

- **Vega (`ui-designer`)**: Responsável pela revisão da HUD e dos telegraphs de combate.
- **Lyra (`art-tech`)**: Responsável pela revisão da paleta de cores e da qualidade do pixel art.
- **Orion (`tech-lead`)**: Responsável pela implementação do `NearestFilter` e pela verificação da qualidade do pixel art.

## Próximos Passos

- Revisar a HUD em diferentes condições de iluminação.
- Revisar a paleta de cores das 4 Casas.
- Revisar os telegraphs de combate.
- Verificar a aplicação do `NearestFilter`.

## Status

- **Em Andamento**

## Observações

- A revisão deve ser feita com os olhos de um jogador, garantindo que a experiência visual seja agradável e intuitiva.
- Qualquer decisão estética deve ser enviada para a Inbox do Diretor para aprovação.
