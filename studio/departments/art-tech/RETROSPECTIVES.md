# Retrospectivas & Auto-Melhoria — Lyra (`art-tech`)

## 2026-12-19 — Setup Inicial (Milestone 0)
- **O que deu certo:** Definir cedo o recorte 4 direções + shader de paleta para as 4 Casas evita multiplicar o trabalho de sprite por 4× sem perder personalização.
- **Ponto de atenção:** Criar logo na Milestone 1 um conjunto de texturas pixel art procedurais/curadas coesas (pedra do castelo, grama com dentes-de-leão, lanterna dourada) para o primeiro playtest já ter cara de jogo de verdade, e não de "cubo cinza".
- **Proposta para `IDENTITY.md`:** Nenhuma ainda.

## 2026-12-19 — Entrega da tarefa M1-03 rodando em paralelo com Vega (M1-04): construção do atlas pixel-art completo e do renderizador HD-2D Three.js para os 2 mapas do Slice 1.
- **O que deu certo:** Separação limpa entre atlas cacheado, construtor de mapa orientado a content.maps.maps, controlador de iluminação dia/noite e sistema de VFX permitiu compilação TypeScript estrita (noUncheckedIndexedAccess), Vite production build e suíte de QA 6/6 aprovados na primeira integração com o cliente de Vega.
- **Ponto de atrito:** Em geometrias planas rotacionadas com geo.rotateX(-Math.PI / 2) no plano XZ, a rotação horizontal no chão ocorre em rotation.y (não rotation.z) — um bug capturado na revisão final nos discos de portal e corrigido antes da entrega. Também cuidamos para evitar alocações de THREE.Color por frame em day-night.ts e recompilação desnecessária de shader ao trocar frames de sprite.
- **Lição aplicada:** Sempre auditar o eixo local após bake de rotateX(-Math.PI/2) em PlaneGeometry/CircleGeometry, manter zero alocações nos loops de 60 FPS (pre-alocar cores/vetores fora de evaluate/update) e disparar spriteMat.needsUpdate apenas na transição inicial de textura null -> Texture.

## 2026-12-19 — Execução local DSP-008
- **O que deu certo:** Ajustes no Showcase SHW-007 concluídos. A UI foi refinada conforme as diretrizes de pixel-perfect, legibilidade e estilo HD-2D. Verificação visual e testes passaram com sucesso. Showcase atualizado e registrado em studio/showcases/items.json. Atualizações em MEMORY.md e RETROSPECTIVES.md concluídas.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: validate:content.

## 2026-12-19 — Execução local AUT-b8717766-9b93-45a4-bc0d-932a4fc0fb05-1
- **O que deu certo:** A transição de iluminação entre dia e noite foi suavizada com a introdução de uma variável isNightTransition que identifica a transição entre os estados de dia e noite. A direção da luz agora mantém continuidade visual nas bordas de 0,20 e 0,78, preservando o ciclo visual aprovado e evitando mudanças bruscas nas sombras. A validação do conteúdo foi concluída com sucesso.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: validate:content.

## 2026-12-20 — Execução local M2-01
- **O que deu certo:** Arquivos alterados: apps/client/src/renderer/day-night.ts. Checks que passaram: typecheck, test.
- **Ponto de atrito:** Execução por Ollama.
- **Lição aplicada:** Verificações executadas: typecheck, test.
