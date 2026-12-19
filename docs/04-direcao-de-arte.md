# 04 — Direção de Arte, Câmera & Áudio

> **Status:** Rascunho v1 (baseado nas decisões da Rodada 3).

## 1. Pilar Visual: HD-2D / 2.5D (Ragnarok Moderno + Octopath Traveler)

O **FepoRag** combina o charme atemporal dos sprites 2D de *Ragnarok Online* com cenários 3D estilizados e iluminação atmosférica moderna:

- **Cenários 3D com texturas em Pixel Art:** geometria limpa e arquitetônica (arcos góticos do castelo, vitrais, pontes de pedra, escadarias, mesas do refeitório, florestas em camadas), renderizada com filtro *nearest-neighbor* (pixels nítidos, sem borrado) e densidade de texel consistente.
- **Personagens e Criaturas em Sprites 2D (Billboard):** recortados contra o mundo 3D, projetando sombras reais no chão e reagindo às fontes de luz próximas.
- **Câmera:** projeção isométrica/oblíqua 3/4 (inclinação clássica de RO ~35°–45°), com zoom suave e ângulo controlado (fixo ou rotação em passos de 90°), preservando composição cinematográfica e legibilidade perfeita dos sprites em 4 direções.

---

## 2. Sprites, Proporções e Customização Visual

### Escala e Direções
- **Resolução base dos personagens:** `48×64 px` ou `64×64 px` (proporção chibi-anime expressiva inspirada no RO clássico — cabeça legível, postura marcante, silhueta reconhecível à distância).
- **Direções:** **4 direções** (Sul, Norte, Leste, Oeste com espelhamento inteligente para ações simétricas), equilibrando altíssimo nível de detalhe por quadro com viabilidade real de produção.
- **Animações essenciais (MVP → Completo):**
  - Parado (*Idle*, com respiração sutil e balanço da capa)
  - Andando (*Walk*)
  - Conjurando (*Cast Loop* — varinha erguida + brilho crescente)
  - Disparando (*Cast Release*)
  - Levando dano (*Hit*) / Derrotado (*KO*)
  - Sentado (*Sit* — indispensável para a alma social do Ragnarok!)

### Sistema Modular em Camadas (Paper-Doll)
Para permitir customização rica sem redesenhar cada combinação do zero:
1. **Corpo & Veste Base:** silhueta do personagem + uniforme/túnica, com **troca de paleta por shader** para refletir automaticamente as cores da Casa escolhida.
2. **Cabeça & Cabelo:** estilos e cores independentes.
3. **Chapéus & Adornos (Headgear):** chapéus pontudos, óculos, coroas, cachecóis — mantendo a tradição icônica de estilo e coleção do Ragnarok.
4. **Foco Mágico:** varinha, cajado, grimório ou orbe visível na mão, com ponto de ancoragem para emissão de partículas e luz.

---

## 3. Iluminação Moderna, Atmosfera e VFX de Magia

- **Iluminação Dinâmica no Mundo 2.5D:**
  - Lanternas flutuantes, lareiras, cristais arcanos e a ponta das varinhas emitem luz real sobre o cenário e os personagens próximos.
  - **Ciclo Dia / Crepúsculo / Noite** no Colégio de Véspera e nos campos abertos (o Pátio das Lanternas muda completamente de clima ao anoitecer).
- **Contraste Atmosférico por Anel:**
  - *Anel 0 e 1 (Colégio / Prados):* luz solar quente, paleta vibrante, poeira dourada no ar, água com reflexos estilizados.
  - *Anel 2 (Floresta / Ruínas):* luz filtrada, névoa baixa, tons esmeralda/âmbar/crepúsculo.
  - *Anel 3 (Catacumbas / Véu Partido):* alto contraste, sombras profundas recortadas pelo brilho neon/arcano dos feitiços e tochas.
- **VFX dos Feitiços (Legibilidade + Beleza):**
  - Círculos rúnicos luminosos no chão durante a conjuração.
  - Partículas em pixel art + *bloom* sutil e controlado (nunca ofuscando a leitura da tela).
  - Paleta de leitura instantânea: Fogo (laranja/ouro), Gelo (ciano/branco), Raio (amarelo/azul elétrico), Ocultismo (violeta/jade sombrio), Taumaturgia (branco-dourado/esmeralda), Égide (azul-safira translúcido).

---

## 4. Direção de Áudio & Trilha Sonora

A música no Ragnarok sempre foi metade da nostalgia — no FepoRag ela segue o arco emocional do mundo:

- **Colégio & Vila do Caldeirão:** orquestral melódico acolhedor com **celesta, harpa, piano, flautas e cordas leves** (encanto mágico + aconchego estilo *Theme of Prontera*).
- **Campos Iniciais:** tema aventureiro, rítmico e solar, dando prazer em farmar e explorar.
- **Ruínas e Florestas Profundas:** cordas mais tensas, percussão sutil, timbres misteriosos.
- **Masmorras do Véu Partido & MVPs:** órgão, metais graves, coral etéreo e batida épica.
- **Design de Som (SFX):**
  - Som de conjuração crescente (*charge*) distinto por escola mágica.
  - Impacto satisfatório de feitiços e quebras de combo elemental.
  - Assinaturas icônicas de recompensa: som inesquecível de **Level Up**, **Drop de Item Raro/Relíquia** e **Conclusão de Quest**.
  - Camada ambiente viva: chuva nos vitrais, crepitar de lareiras, corujas/insetos mágicos à noite e sinos marcando a passagem das horas na Academia.
