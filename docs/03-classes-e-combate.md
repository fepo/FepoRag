# 03 — Classes Mágicas, Atributos & Combate

> **Status:** Base Oficial v1 (Aprovada pelo Diretor — INB-001). Baseada nas decisões da Rodada 2.

## 1. Filosofia de Design
- **Elenco enxuto, profundo e balanceado:** apenas **5 classes mágicas** principais, cada uma com identidade tática inconfundível e papel claro tanto jogando solo quanto em grupo.
- **Zero classes "mortas" ou redundantes:** todos os personagens são magos, mas jogam com ritmos, posicionamentos e loops de decisão completamente diferentes.
- **Progressão em 2 etapas:** `Iniciado` (Nv. 1–10, fundamentos da academia) → **Disciplina (Classe Base)** → **Maestria (Evolução da mesma classe, aprofundando habilidades e especializações)**.

---

## 2. Os 5 Arquétipos Mágicos

| Classe (Proposta) | Maestria (Evolução) | Papel | Fantasia & Estilo de Jogo |
| :--- | :--- | :--- | :--- |
| **Guardião de Égide** | Bastião Arcano | **Tank** | Linha de frente com barreiras físicas de energia, cúpula protetora, aura de provocação mágica, reflexão de dano e controle de multidão (enraizar/puxar/atordoar). |
| **Elementalista** | Arquimago Elemental | **DPS (Explosão / Área)** | Domínio clássico de Fogo, Gelo e Raio. Cast satisfatório, grandes áreas no chão (AoE) e combos elementais de alto impacto (ex.: Molhado/Congelado → Raio amplificado). |
| **Ocultista** | Teurgo das Sombras | **DPS (Maldições / Debuff)** | Dano contínuo (DoT), sombras, venenos arcanos, dreno de vida/mana e enfraquecimento de inimigos (reduz resistência mágica, silencia, amplifica o dano da party inteira contra Chefes/MVPs). |
| **Taumaturgo** | Grão-Taumaturgo | **Suporte** | O coração do grupo: curas diretas e em área, Santuário no chão, buffs de atributo/velocidade de cast, purificação de maldições e ressurreição. |
| **Invocador** | Mestre dos Vínculos | **Invocador / Tático** | Convoca familiares e criaturas vinculadas (ofensivas, defensivas ou utilitárias), comandando posicionamento e habilidades combinadas entre mestre e criatura. |

> **Nota sobre jogo solo:** Todas as 5 classes precisam conseguir evoluir solo confortavelmente (especialmente na fase offline/local). O **Guardião** e o **Taumaturgo**, por exemplo, terão feitiços ofensivos próprios de luz/choque/punição que escalam bem em conteúdo solo, sem perder sua especialidade em grupo.

---

## 3. Sistema de Atributos (RO Enxuto — 5 Atributos Livres)

Como todos os personagens são magos, removemos atributos mortos (como Força física pura) e concentramos o sistema em **5 atributos significativos** distribuídos manualmente pelo jogador ao subir de nível:

| Atributo | Sigla | O que escala |
| :--- | :---: | :--- |
| **Intelecto** | `INT` | Poder Mágico base, dano de feitiços ofensivos e poder de ataque das invocações. |
| **Vigor** | `VIG` | HP máximo, defesa mágica/física base, resistência a controle de grupo e potência de escudos/barreiras. |
| **Destreza Arcana** | `DES` | Redução do tempo de conjuração (*cast time*), precisão mágica e redução de pós-conjuração. |
| **Sabedoria** | `SAB` | Mana máxima (SP), regeneração de mana, potência de curas/buffs e resistência a maldições/debuffs. |
| **Sorte** | `SOR` | Chance/dano de crítico mágico, chance extra de aplicar efeitos elementais (queimar, congelar, maldição), esquiva perfeita e leve bônus de alquimia/drop. |

*Essa estrutura preserva o charme clássico do Ragnarok de experimentar builds (ex.: Elementalista Full INT/DES "vidro canhão" vs. Elementalista INT/VIG mais resistente; Taumaturgo de suporte puro vs. Taumaturgo de batalha).*

---

## 4. Feeling e Mecânicas de Combate (Híbrido RO Clássico + Moderno)

### Controles e Fluidez
- **Movimento híbrido:** suporte simultâneo a **WASD** e **clique no chão** — o jogador usa o que parecer mais natural em cada momento (explorar com WASD, posicionar no pixel com clique, etc.).
- **Tipos de mira por feitiço:**
  - *Alvo direto (target)* — projéteis teleguiados, maldições e curas rápidas (estilo RO clássico).
  - *Área no chão (ground AoE)* — círculos/retângulos mágicos posicionáveis com o mouse (ex.: Nevasca, Barreira de Fogo, Santuário, Cúpula de Égide).
  - *Autoconjuração / Aura* — escudos, buffs em volta do conjurador, provocações e invocações.

### Ritmo Tático
- **Barra de Conjuração (Cast Time):** visível acima do personagem (e nos monstros/bosses!), permitindo leitura clara do combate, interrupções e sensação real de progressão ao investir em `DES`.
- **Recarga (Cooldown) & Pós-conjuração:** curtos o suficiente para o combate ser gostoso e responsivo, longos o suficiente para premiar rotação e posicionamento em vez de apertar 1 botão infinito.
- **Tabela Elemental & Reações:**
  - Elementos principais: **Neutro, Fogo, Gelo, Raio, Terra, Luz, Sombra**.
  - **Combos Elementais (sinergia solo e em grupo):**
    - *Encharcado / Congelado + Raio* → Sobrecarga (dano extra + micro-atordoamento).
    - *Amaldiçoado + Luz/Fogo* → Detonação Arcana (consome ou amplifica dano).
    - *Fogo + Gelo* → Choque Térmico (quebra de defesa mágica).
    - *Barreira do Guardião + Feitiço aliado* → Amplificação/proteção de posicionamento.

### Leitura Visual (Clareza no Pixel Art)
- Círculos rúnicos no chão durante o cast (cor indica o elemento ou se é feitiço inimigo).
- Números de dano estilizados e legíveis (estilo RO: crítico com destaque visual, dano elemental colorido, "Resistido/Imune" bem claro).
- Telegráfico claro nos ataques pesados de Chefes/MVPs para premiar movimentação e escudos do Guardião.
