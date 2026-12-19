# Memória de Longo Prazo — Nora (`qa-engineer`)

## Mapa de Riscos Técnicos a Monitorar
- **Offline → Online:** vigiar qualquer import de DOM/browser que tente entrar em `packages/game-core` ou `packages/shared`.
- **Integridade de Dados:** validar referências cruzadas em `packages/content` (ex.: drop de monstro apontando para um `sealId` inexistente, ou feitiço citando elemento inválido).
- **Pixel Art HD-2D:** checar regressões visuais no navegador (especialmente filtro `NearestFilter`, FPS sob múltiplas luzes/partículas e contraste de UI no modo noturno).
- **Economia / Drops:** rodar simulações estatísticas de drop + proteção por fragmentos para validar o ritmo "Médio-Tático" aprovado pelo Diretor.

### Aprendizado (2026-12-19)
- Pipeline de QA consolidado em tools/qa/ (Node 26 ESM puro, zero dependências externas): run-qa.mjs (6 etapas: typecheck, build shared+game-core, validação packages/content, testes unitários game-core, auditoria Zero-Lixo/fronteiras e sanidade de balanceamento), check-hygiene.mjs (lexer de comentários/strings com suporte a template literals para detectar imports/globais DOM/Three/React em packages/shared e packages/game-core sem falsos positivos, arquivos temporários e governança de tasks.json vs org-chart.json) e balance-report.mjs (simulador headless determinístico 20 Hz alinhado com formulas.ts e engine.ts para DPS, cast com DES base, TTK do Anel 1 e pacing de Selos). No Windows/Node 26, usar spawnSync com string única + shell:true para comandos npm evita EINVAL e DEP0190.
