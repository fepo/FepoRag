# Memória de Longo Prazo — Nora (`qa-engineer`)

## Mapa de Riscos Técnicos a Monitorar
- **Offline → Online:** vigiar qualquer import de DOM/browser que tente entrar em `packages/game-core` ou `packages/shared`.
- **Integridade de Dados:** validar referências cruzadas em `packages/content` (ex.: drop de monstro apontando para um `sealId` inexistente, ou feitiço citando elemento inválido).
- **Pixel Art HD-2D:** checar regressões visuais no navegador (especialmente filtro `NearestFilter`, FPS sob múltiplas luzes/partículas e contraste de UI no modo noturno).
- **Economia / Drops:** rodar simulações estatísticas de drop + proteção por fragmentos para validar o ritmo "Médio-Tático" aprovado pelo Diretor.
