# Memória de Longo Prazo — Kael (`core-engineer`)

## Especificação de Combate Aprovada
- **5 Classes Mágicas:** Guardião de Égide (Tank), Elementalista (DPS AoE/Combos), Ocultista (DPS Maldições/DoT/Debuff), Taumaturgo (Suporte/Cura/Buffs) e Invocador (Familiares/IA própria).
- **Slice 1 (foco imediato):** Elementalista, Guardião de Égide e Invocador — provando os 3 padrões mecânicos mais distintos (cast+AoE+combo, barreiras/provocação, e entidades invocadas com IA).
- **5 Atributos Livres:** `INT`, `VIG`, `DES` (cast speed!), `SAB`, `SOR`.
- **Combos Elementais:** Molhado/Congelado + Raio = Sobrecarga; Amaldiçoado + Luz/Fogo = Detonação Arcana; Fogo + Gelo = Choque Térmico.
- **Selos / Relíquias:** precisam suportar gatilhos orientados a eventos (`onCast`, `onHit`, `onBlock`, `grantSpell`) para habilitar builds criativas estilo Cartas do RO.

### Aprendizado (2026-12-19)
- M1-02 concluída: `packages/game-core` implementado 100% puro (ES2022, zero DOM/Three.js). `computeMapBounds` infere automaticamente mapas centrados em `[-w/2, w/2]` e mapas `[0, w]`. Transição de portal limpa `moveVector`/`moveTarget` e suprime portais sobrepostos ao spawn destino até sair do raio, evitando ping-pong infinito. Selos suportam todos os 6 gatilhos (`passive`, `onCast`, `onHit`, `onBlock`, `onSummon`, `grantSpell`). Save local via `exportState()`/`importState()` v1.
