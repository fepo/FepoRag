# FepoRag

> Um MMORPG **HD-2D / 2.5D** em pixel art detalhada, inspirado na essência clássica de **Ragnarok Online** combinada com um universo original de **escola e alta magia** — construído do zero em parceria com um **estúdio de jogos agêntico**.

## Estado Atual
**Milestone 1 — Vertical Slice HD-2D Jogável (Em Revisão do Diretor) ✨**  
Todas as 6 frentes da Milestone 1 (`@feporag/shared`, `@feporag/content`, `@feporag/game-core`, `apps/client` HD-2D + HUD/Áudio/Save, e `tools/qa`) estão implementadas, integradas e validadas pela empresa agêntica **FepoRag Studio**.

### Rodar Localmente (Offline-First)
```bash
npm install
npm run dev      # Abre o FepoRag HD-2D em http://localhost:5173
npm run qa       # Roda typecheck, builds, schemas Zod, testes, Zero-Lixo e balanceamento
```

---

## Resumo Executivo do Prospecto

- **Universo:** 100% original (*Colégio de Véspera*, *Vale de Cinza-Ouro*, *4 Casas* sociais/estéticas sem travar classe, tom de *maravilha com sombra crescente* e geografia em anéis inspirada em Prontera).
- **Classes (Elenco Enxuto de 5 Magos):**
  1. **Guardião de Égide** *(Tank — barreiras, provocação mágica, controle)*
  2. **Elementalista** *(DPS — fogo/gelo/raio, AoE e combos elementais)*
  3. **Ocultista** *(DPS — maldições, DoTs, debuffs e dreno)*
  4. **Taumaturgo** *(Suporte — curas, buffs, santuário e purificação)*
  5. **Invocador** *(Tático — familiares e criaturas vinculadas)*
- **Combate & Atributos:** híbrido WASD + clique, barras de cast aceleráveis, combos elementais e **5 atributos livres** (`INT`, `VIG`, `DES`, `SAB`, `SOR`).
- **Arte & Áudio:** **HD-2D / 2.5D** (cenários 3D texturizados em pixel art nítida + sprites 2D `48×64`/`64×64` modulares em 4 direções), iluminação dinâmica, ciclo dia/noite e trilha orquestral melódica (celesta/piano/cordas).
- **Sistemas & End-Game:** sistema híbrido de **Selos/Relíquias** (drop raro + proteção por fragmentos), 6 slots de equipamento, Alquimia acessível a todos, ritmo médio-tático e foco em **PvE Cooperativo** (masmorras 1–5 jogadores, MVPs, Raids) + Arena amistosa e Taça das Casas.
- **Arquitetura:** monorepo **TypeScript** (`Three.js` + `React` + `packages/game-core` compartilhado), **servidor local embutido** desde o Dia 1 (offline primeiro, online via WebSocket sem reescrever regras) e conteúdo **100% orientado a dados (JSON + Zod)**.
- **Estúdio Agêntico:** Felipe como **Game Director** + **6 departamentos especializados** (`tech-lead`, `core-engineer`, `art-tech`, `ui-designer`, `game-designer`, `qa-engineer`) entregando por Milestones/Sprints no GitHub.

---

## Documentação Completa do Prospecto
- [00 - Roadmap do Prospecto](docs/00-roadmap-prospecto.md)
- [01 - Decisões Iniciais](docs/01-decisoes-iniciais.md)
- [02 - Universo, Lore & Identidade](docs/02-lore-e-universo.md)
- [03 - Classes Mágicas, Atributos & Combate](docs/03-classes-e-combate.md)
- [04 - Direção de Arte, Câmera & Áudio](docs/04-direcao-de-arte.md)
- [05 - Sistemas de RPG & Loop de Jogo](docs/05-sistemas-e-loop.md)
- [06 - Arquitetura Técnica & Stack](docs/06-arquitetura-tecnica.md)
- [07 - Estúdio de Jogos Agêntico](docs/07-estudio-agentico.md)
- [08 - Operação da Empresa Agêntica & UI](docs/08-operacao-empresa-agentica.md)
