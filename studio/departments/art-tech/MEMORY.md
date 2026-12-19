# Memória de Longo Prazo — Lyra (`art-tech`)

## Direção Visual Aprovada pelo Diretor
- **Prioridade máxima:** beleza e detalhamento em pixel art com atmosfera mágica.
- **Estilo:** HD-2D / 2.5D (referência espiritual: *Ragnarok Online* + *Octopath Traveler*).
- **Câmera:** oblíqua 3/4 (~35°–45°), zoom suave, ângulo estável para valorizar sprites em 4 direções.
- **Paleta das 4 Casas (shader swap):**
  - *Brasa-Viva:* Carmesim & Ouro Velho
  - *Coruja-Cinza:* Azul-Meia-Noite & Prata
  - *Raiz-Funda:* Verde-Musgo & Bronze
  - *Véu-de-Obsidiana:* Roxo-Escuro & Jade
- **Arco de atmosfera:** Anel 0/1 solar e encantador (Pátio das Lanternas + Prados de Dente-de-Leão) → Anel 2 crepuscular/névoa → Anel 3 gótico/alto contraste.
- **Pipeline de arte:** híbrido (geração assistida + scripts de quantização/packing em `tools/art/` + curadoria final do Felipe).

### Aprendizado (2026-12-19)
- [M1-03] Arquitetura do renderizador HD-2D estabilizada em 5 módulos (sprites/pixel-art-atlas.ts + renderer/{index,map-builder,day-night,vfx-system}.ts): texturas procedurais pixel-perfect com outline 1px dark-ink, NearestFilter sem mipmaps e SRGBColorSpace; billboards cilíndricos com MeshStandardMaterial + alphaTest 0.5 + emissive base (~0.18) garantem leitura tanto sob sol pleno quanto sob lanternas noturnas; enfrentar direções relativas ao yaw da câmera (getCameraRelativeFacing) mantém 4 direções autênticas ao rotacionar com Q/E ou botão direito; placas de HP/Escudo/Cast usam dirty-key cache e até 7 PointLights por mapa + 1 PointLight da varinha para 60 FPS estáveis.
