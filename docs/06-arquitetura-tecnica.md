# 06 — Arquitetura Técnica & Stack

> **Status:** Rascunho v1 (baseado nas decisões da Rodada 5).

## 1. Decisões Arquiteturais Fundamentais

1. **Stack Web HD-2D 100% TypeScript:** máxima sinergia com o estúdio de jogos agêntico (código unificado, tipagem forte, testes automatizados rápidos, preview imediato no navegador e zero fricção para futuros jogadores entrarem via link).
2. **Servidor Local Embutido (*Local-Server-in-Process*) desde o Dia 1:** mesmo no modo offline, o cliente **nunca** altera HP, XP, inventário ou drops diretamente. Ele envia *comandos* (`MoveIntent`, `CastSpell`, `EquipSeal`) através de uma interface `GameTransport` para a simulação autoritativa. No offline, essa simulação roda localmente em memória; no online, o mesmo pacote roda no servidor remoto via WebSocket.
3. **Arquitetura 100% Orientada a Dados (*Data-Driven*):** classes, feitiços, combos elementais, monstros, Selos, receitas de alquimia, diálogos e mapas vivem em arquivos JSON validados por schema (`Zod`), permitindo que agentes de Balanceamento, Lore e Conteúdo iterem sem tocar no código da engine.

---

## 2. Estrutura do Monorepo (Planejada)

```text
FepoRag/
├── docs/                     # Prospecto, GDD, Lore, Arte, Arquitetura e Estúdio
├── .agents/                  # Definições, papéis, playbooks e regras dos agentes do estúdio
├── packages/
│   ├── shared/               # Tipos compartilhados, contratos de protocolo e schemas Zod
│   ├── content/              # Dados do jogo (JSON): classes, spells, monsters, seals, items, maps, quests
│   └── game-core/            # Simulação autoritativa pura (zero DOM/Three.js, 100% testável)
│       ├── simulation/       # Tick loop (20 Hz), movimento, colisão, pathfinding
│       ├── combat/           # Cast time, cooldowns, fórmulas de dano, combos elementais, status
│       ├── entities/         # Jogadores, monstros, invocações, NPCs, projéteis, áreas no chão
│       ├── progression/      # XP base/job, 5 atributos, árvore de feitiços, drops, Selos
│       └── transport/        # Interface GameTransport + InProcessTransport (offline)
├── apps/
│   ├── client/               # Cliente Web HD-2D (Vite + Three.js + React + Tailwind)
│   │   ├── renderer/         # Cenário 3D pixelado, câmera 2.5D, iluminação, dia/noite, bloom, partículas
│   │   ├── sprites/          # Sprites 2D billboard, animador 4 direções, shader paper-doll das Casas
│   │   ├── audio/            # Trilha dinâmica por anel/ciclo + pool de SFX espaciais
│   │   ├── ui/               # HUD MMORPG em React (hotbar, inventário 6 slots, Selos, atributos, chat)
│   │   └── storage/          # Save local offline em IndexedDB (+ exportar/importar JSON)
│   └── server/               # (Fase Online) Servidor dedicado Node/WebSocket rodando o mesmo game-core
└── tools/                    # Scripts utilitários: validador de content, simulador headless de balanceamento, packer de sprites
```

---

## 3. Pipeline Visual HD-2D no Three.js

Para entregar beleza e nitidez em pixel art dentro do navegador a 60 FPS:

- **Texturas Pixel-Perfect:** todas as texturas de cenário e sprites carregadas com `THREE.NearestFilter` (min/mag), sem *blur* de mipmap, garantindo pixels estalando de nítidos.
- **Cenários 3D Modulares:** blocos de arquitetura do castelo, terreno com desníveis suaves, água com shader reflexivo pixelado, árvores/folhagens em planos cruzados ou camadas 2.5D e objetos decorativos (lanternas, bancos, estátuas, portais).
- **Sprites Paper-Doll com Shader:** personagens renderizados em planos 2D orientados para a câmera (*billboard* inclinado para evitar distorção), com troca dinâmica de paleta por shader para aplicar as cores das 4 Casas e visuais de equipamentos/chapéus.
- **Iluminação & Atmosfera:**
  - Luz direcional controlada pelo **Ciclo Dia / Crepúsculo / Noite**.
  - Luzes pontuais dinâmicas nas lanternas flutuantes, fogueiras e pontas de varinhas durante o cast.
  - Pós-processamento leve: *Selective Bloom* suave nos feitiços/runas + névoa de profundidade nos mapas mais distantes.

---

## 4. Transição Limpa: Offline → Online

```text
MODO OFFLINE (Fase 1):
  [Client UI + Three.js] ──(InProcessTransport)──► [game-core local] ──► [IndexedDB Save]

MODO ONLINE (Fase 2):
  [Client UI + Three.js] ──(WebSocketTransport)──► [apps/server + game-core] ──► [PostgreSQL]
```

- **Tick fixo na simulação (20 ticks/s)** com **interpolação suave a 60 FPS** no cliente — garantindo que a movimentação e o combate já nasçam preparados para latência de rede.
- **Zero duplicação de regras:** fórmulas de dano, tempo de conjuração, combos elementais e validação de inventário existem em um único lugar (`packages/game-core`).

---

## 5. Especificação do Vertical Slice (Protótipo Jogável 1 — Offline)

Nosso primeiro marco jogável para testar, sentir o *game feel* e calibrar tudo antes de escalar conteúdo:

- **2 Mapas HD-2D conectados por portal:**
  1. **Pátio das Lanternas (Colégio de Véspera):** hub atmosférico com ciclo dia/noite, lanternas acendendo ao entardecer, escolha de Casa (trocando a cor da capa ao vivo) e 3 NPCs (Mentor de Disciplinas, Alquimista de Poções, Curador de Selos).
  2. **Prados de Dente-de-Leão (Anel 1):** campo aberto de caça com transições de iluminação e música própria.
- **3 Classes jogáveis no Slice 1** (provando 3 mecânicas estruturalmente distintas desde o início):
  1. **Elementalista** (cast + AoE no chão + combo elemental Gelo → Raio).
  2. **Guardião de Égide** (escudos absorvedores + cúpula protetora + provocação/controle).
  3. **Invocador** (invocação de familiar com IA própria + comando tático).
  *(Ocultista e Taumaturgo entram logo no Slice 2 usando o mesmo motor validado).*
- **Inimigos & Encontro:**
  - 3 criaturas do Anel 1 (*Lume Saltitante*, *Sapo de Cristal*, *Broto-Mandrágora*).
  - 1 **Mini-Chefe** (*Guardião de Musgo Antigo*) com ataques telegrafados no chão e drop de Selo único.
- **Sistemas ativos no Slice 1:**
  - Movimento híbrido WASD + clique no chão.
  - Barra de cast, cooldowns, números de dano estilizados e barra de hotkeys.
  - Progressão de nível + distribuição dos 5 atributos (`INT`, `VIG`, `DES`, `SAB`, `SOR`).
  - Inventário com 6 slots + encaixe funcional de 3–5 Selos iniciais + Poções básicas.
  - Save automático local (`IndexedDB`) + exportação/importação de save.
