# Memória de Longo Prazo — Soren (`game-designer`)

## Pilares de Lore & Design Aprovados pelo Diretor
- **Mundo:** *Vale de Cinza-Ouro*, *Colégio de Véspera* (hub "Prontera"), *Vila do Caldeirão* e ameaça central *O Véu Partido* (maravilha com sombra crescente).
- **4 Casas (sociais/estéticas/Taça, sem travar classe):** *Brasa-Viva*, *Coruja-Cinza*, *Raiz-Funda*, *Véu-de-Obsidiana*.
- **5 Classes:** *Guardião de Égide* (Tank), *Elementalista* (DPS Explosivo/AoE), *Ocultista* (DPS Maldições/DoT/Debuff), *Taumaturgo* (Suporte), *Invocador* (Familiares).
- **Progressão:** Ritmo Médio-Tático, 5 atributos (`INT`, `VIG`, `DES`, `SAB`, `SOR`), Selos híbridos (drop raro + fragmentos contra azar) e Alquimia acessível a todos.
- **Prioridade do Slice 1:** 3 classes jogáveis (Elementalista, Guardião, Invocador), 3 monstros do Anel 1 (*Lume Saltitante*, *Sapo de Cristal*, *Broto-Mandrágora*) + Mini-Chefe (*Guardião de Musgo Antigo*) + 3–5 Selos iniciais impactantes.
- **Pendência na Inbox (`INB-001`):** aguardando OK final do Felipe sobre os nomes próprios da v1.

### Aprendizado (2026-12-19)
- INB-001 aprovada pelo Diretor: docs/02, 03 e 05 promovidos para Base Oficial v1. Pacote @feporag/content v1.0.0 criado e validado 100% (4 Casas, 6 Classes com 3 ativas no Slice 1, 12 feitiços, 3 monstros + Mini-Chefe Guardião de Musgo Antigo, 4 Selos onCast/onHit/onBlock/onSummon, 21 itens + 3 receitas de Alquimia, 2 mapas centrados em [-w/2, w/2] alinhados ao game-core).

### Aprendizado (2026-12-19)
- M1-P2 (Prados de Dente-de-Leão): afastada zona_sapos_lagoa para (13.5, 1.5) r=6.5 maxCount=3 (18.05u do pouso) e aproximada zona_lumes_norte para (-6, -11.5) r=7 (2.6u do pouso, apenas Lumes passivos na entrada). Suavizado sapo_de_cristal para attackPower 12, attackIntervalMs 2600, aggroRadius 4.2. validate:content e balance-report aprovados com 0 erros e 0 avisos.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-02 / game-designer] ollama interrompido em M2-02: Trecho 'enabledInSlice1: false' não encontrado em packages/content/classes.json. Verifique se o trecho está correto ou se há um erro de digitação.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-02 / game-designer] ollama interrompido em M2-02: Trecho 'enabledInSlice1: true' não encontrado em packages/content/classes.json. Verifique se o conteúdo foi alterado ou se há um erro de digitação.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-05 / world-builder] ollama interrompido em M2-05: Erro de sintaxe em packages/content/classes.json

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-GD-E7A139 / game-designer] ollama interrompido em FIX-GD-E7A139: Trecho 'enabledInSlice1: false' não encontrado em packages/content/classes.json. Verifique se o trecho está correto ou se há um erro de digitação.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-05 / world-builder] ollama interrompido em M2-05: Arquivo 'npcs.json' não encontrado em 'packages/content/'.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-07 / playtester] ollama interrompido em M2-07: Erro de sintaxe em packages/content/classes.json

### Aprendizado (2026-12-20)
- M2-02: Corrigi a propriedade JSON 'enabledInSlice1' para que seja um valor booleano verdadeiro em todas as classes.

### Aprendizado (2026-12-20)
- [AutoTriagem M2-02 / game-designer] Entrega sem arquivos registrados em M2-02: O executor não informou arquivos para revisão independente.

### Aprendizado (2026-12-20)
- [AutoTriagem FIX-WB-8E21D7 / DSP-095 / world-builder] ollama interrompido em FIX-WB-8E21D7: Arquivo 'npcs.json' não encontrado em 'packages/content/'
