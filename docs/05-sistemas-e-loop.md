# 05 — Sistemas de RPG & Loop de Jogo

> **Status:** Base Oficial v1 (Aprovada pelo Diretor — INB-001). Baseada nas decisões da Rodada 4.

## 1. Core Loop (Ciclo Principal)

```text
[Colégio de Véspera / Vila]  ──►  [Campos / Ruínas / Masmorras]  ──►  [Recompensa & Evolução]
  • Quests da Academia               • Combate tático + combos          • Pontos de Atributo & Feitiço
  • Alquimia de Poções               • Exploração & segredos            • Drops de Equipamentos & Selos
  • Encaixe de Selos / Builds        • Mini-chefes e MVPs               • Próximo Anel / Instância
```

O loop foi desenhado para funcionar perfeitamente **sozinho no modo offline/local** e escalar naturalmente para **grupos cooperativos de até 5 jogadores** (1 de cada classe mágica, ou composições livres) no modo online.

---

## 2. Sistema de Selos / Relíquias Mágicas (Sucessor das Cartas do RO)

Sistema híbrido que mantém a emoção clássica de caçar um monstro específico por um drop lendário, sem punir o jogador com azar infinito:

- **Drop Raro Direto:** cada família de monstro e cada Chefe/MVP possui seu próprio **Selo Mágico** encaixável nos slots de equipamentos (Varinha, Grimório, Capa, Chapéu ou Acessórios).
- **Proteção contra Azar (Fragmentos):** ao derrotar monstros, o jogador coleta **Essências / Fragmentos** temáticos que podem ser destilados no Laboratório de Runas da Academia para forjar o Selo desejado após um esforço justo.
- **Filosofia de Efeito — Transformar Builds:** além de bônus numéricos básicos, os melhores Selos mudam *como* você joga:
  - *Exemplo (Elementalista):* "Selo do Sapo de Cristal — Feitiços de Gelo deixam poças congelantes que amplificam o próximo Raio em +25%."
  - *Exemplo (Guardião):* "Selo do Golem de Quartzo — Bloquear um golpe com Cúpula de Égide devolve 8% da Mana máxima."
  - *Exemplo (Cross-class clássico estilo RO):* "Selo da Coruja Alba — Libera o feitiço *Luz Restauradora Nv. 1* para qualquer classe."
- **Remoção / Troca de Selos:** possível via NPC especialista na Academia (pagando reagentes/moedas do jogo), incentivando experimentação de builds sem medo de "estragar" um item raro.

---

## 3. Equipamentos, Alquimia & Economia

### 6 Slots Marcantes (Profundidade sem poluição de inventário)
1. **Foco Principal:** Varinha (cast ágil), Cajado (poder mágico alto) ou Bastão/Cajado Pesado (defesa/escudos).
2. **Foco Secundário:** Grimório, Orbe Elemental, Lampião Arcano ou Escudo Rúnico.
3. **Capa / Veste:** principal peça defensiva e estética (exibe as cores/brasão da Casa no sprite).
4. **Chapéu / Adorno:** tradição icônica do Ragnarok — colecionáveis visíveis no personagem, com utilidades e charme próprios.
5. **Acessório 1:** Anel, Broche ou Amuleto.
6. **Acessório 2:** Anel, Relógio Arcano ou Talismã.

### Alquimia Acessível a Todos
- Todos os jogadores têm acesso à **Sala de Poções** do Colégio de Véspera para fabricar consumíveis com ervas, cristais e drops dos monstros:
  - Poções de Vitalidade (HP) e Éter (Mana/SP).
  - Elixires Temporários (velocidade de cast, resistência elemental, dano contra criaturas do Véu).
  - Antídotos e Tônicos de purificação contra maldições.
- Receitas novas são desbloqueadas em aulas/quests da Academia e explorando os anéis do mapa.

### Aprimoramento de Equipamentos
- Evolução de nível dos equipamentos usando **Cristais de Quartzo Arcano** e catalisadores.
- **Sem quebra permanente punitiva:** aprimoramentos avançados exigem mais materiais e podem falhar, mas nunca apagam um item conquistado com horas de jogo.

---

## 4. Ritmo de Progressão (Médio-Tático)

- **Dupla progressão clássica (estilo RO):**
  - **Nível Arcano (Base):** libera pontos de atributo (`INT`, `VIG`, `DES`, `SAB`, `SOR`) e acesso a equipamentos/áreas.
  - **Nível de Disciplina (Job):** libera pontos na árvore de feitiços da sua classe (`Iniciado` → `Classe` → `Maestria`).
- **Equilíbrio entre 3 fontes de XP:**
  1. **Farm livre em mapas abertos** (prazer clássico de colocar a música pra tocar e caçar no seu ritmo).
  2. **Quests da Academia e das Casas** (narrativa, segredos do castelo e desbloqueio de sistemas).
  3. **Masmorras e Chefes/MVPs** (desafios mecânicos de alto retorno).

---

## 5. End-Game & Futuro Online (Foco em PvE Cooperativo)

1. **Masmorras Instanciadas Escaláveis (1 a 5 jogadores):** jogáveis solo no modo offline/local e balanceadas automaticamente para grupos completos no online, premiando sinergia entre Guardião, DPS, Suporte e Invocador.
2. **MVPs no Mapa Aberto:** chefes memoráveis em cada Anel (ex.: *O Grande Relojoeiro Quebrado*, *Rainha das Mandrágoras*, *Eco do Primeiro Reitor*) com ataques telegrafados e Selos lendários.
3. **Raids do Véu Partido:** conteúdo cooperativo de alto nível com múltiplas fases e puzzles mágicos.
4. **Arena de Duelos (Opcional):** duelos amistosos 1v1 e 2v2 no pátio da Academia para testar builds sem penalidade.
5. **Taça das Casas (Sazonal e Amigável):** ranking coletivo das 4 Casas alimentado por feitos PvE, conclusão de masmorras, eventos da Academia e torneios amistosos — celebrando comunidade sem toxicidade.
