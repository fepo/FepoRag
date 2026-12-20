# Memória de Longo Prazo — Kael (`core-engineer`)

## Especificação de Combate Aprovada
- **5 Classes Mágicas:** Guardião de Égide (Tank), Elementalista (DPS AoE/Combos), Ocultista (DPS Maldições/DoT/Debuff), Taumaturgo (Suporte/Cura/Buffs) e Invocador (Familiares/IA própria).
- **Slice 1 (foco imediato):** Elementalista, Guardião de Égide e Invocador — provando os 3 padrões mecânicos mais distintos (cast+AoE+combo, barreiras/provocação, e entidades invocadas com IA).
- **5 Atributos Livres:** `INT`, `VIG`, `DES` (cast speed!), `SAB`, `SOR`.
- **Combos Elementais:** Molhado/Congelado + Raio = Sobrecarga; Amaldiçoado + Luz/Fogo = Detonação Arcana; Fogo + Gelo = Choque Térmico.
- **Selos / Relíquias:** precisam suportar gatilhos orientados a eventos (`onCast`, `onHit`, `onBlock`, `grantSpell`) para habilitar builds criativas estilo Cartas do RO.

### Aprendizado (2026-12-19)
- M1-02 concluída: `packages/game-core` implementado 100% puro (ES2022, zero DOM/Three.js). `computeMapBounds` infere automaticamente mapas centrados em `[-w/2, w/2]` e mapas `[0, w]`. Transição de portal limpa `moveVector`/`moveTarget` e suprime portais sobrepostos ao spawn destino até sair do raio, evitando ping-pong infinito. Selos suportam todos os 6 gatilhos (`passive`, `onCast`, `onHit`, `onBlock`, `onSummon`, `grantSpell`). Save local via `exportState()`/`importState()` v1.

### Aprendizado (2026-12-20 — Alinhamento M2-02 / MSG-050)
- `isHostileSpell` e `isFriendlySupportSpell` em `packages/game-core/src/simulation/formulas.ts` desacoplam cura direta/Santuário (`healRatio > 0`, mesmo com `basePower > 0`) de ataques ofensivos e de dreno vital (`element: 'shadow'` com `healRatio > 0`).
- `cursed` (Ocultista) aplica DoT Sombra a cada `1000ms` com mitigação elemental/defesa e `-20%` na `magicDefense` (também considerado em ataques de familiares).
- `sanctuary` (Taumaturgo) cura em área sem causar dano acidental a monstros, atualiza escudos/status em zonas persistentes e purifica `cursed` ao ser aplicado ou pulsar.
