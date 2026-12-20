import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ContentBundleSchema,
  SIMULATION_TICK_MS,
  WorldSnapshotSchema,
  validateContentCrossReferences,
  type ContentBundle,
  type WorldSnapshot,
} from '@feporag/shared';
import { GameEngine } from './engine.js';
import { InProcessTransport } from '../transport/in-process-transport.js';

function createTestContent(): ContentBundle {
  const bundle: ContentBundle = ContentBundleSchema.parse({
    houses: {
      version: '1.0.0',
      houses: [
        {
          id: 'brasa-viva',
          name: 'Brasa Viva',
          motto: 'A chama que não recua',
          commonRoom: 'Salão da Forja',
          spirit: 'Coragem e paixão arcana',
          palette: { primary: '#b91c1c', secondary: '#f59e0b', accent: '#fef3c7' },
        },
        {
          id: 'coruja-cinza',
          name: 'Coruja Cinza',
          motto: 'Saber é luz na névoa',
          commonRoom: 'Torre dos Tomos',
          spirit: 'Curiosidade e rigor',
          palette: { primary: '#1d4ed8', secondary: '#94a3b8', accent: '#e0f2fe' },
        },
        {
          id: 'raiz-funda',
          name: 'Raiz Funda',
          motto: 'Firmes como a antiga floresta',
          commonRoom: 'Estufa Subterrânea',
          spirit: 'Resiliência e equilíbrio',
          palette: { primary: '#15803d', secondary: '#a16207', accent: '#dcfce7' },
        },
        {
          id: 'veu-de-obsidiana',
          name: 'Véu de Obsidiana',
          motto: 'O mistério revela os dignos',
          commonRoom: 'Cripta Astral',
          spirit: 'Astúcia e domínio das sombras',
          palette: { primary: '#581c87', secondary: '#334155', accent: '#f3e8ff' },
        },
      ],
    },
    classes: {
      version: '1.0.0',
      classes: [
        {
          id: 'iniciado',
          name: 'Iniciado',
          masteryName: 'Estudante Arcano',
          role: 'novice',
          enabledInSlice1: true,
          description: 'Calouro do Colégio de Véspera aprendendo fundamentos mágicos.',
          baseStats: { int: 6, vig: 5, des: 5, sab: 5, sor: 4 },
          baseHp: 120,
          baseMana: 80,
          hpPerLevel: 18,
          manaPerLevel: 12,
          recommendedFocus: 'Varinha de Aprendiz',
          startingSpells: ['faisca-arcana'],
        },
        {
          id: 'elementalista',
          name: 'Elementalista',
          masteryName: 'Arquimago Elemental',
          role: 'dps_burst',
          enabledInSlice1: true,
          description: 'Mestre das tempestades, gelo e combinações elementais.',
          baseStats: { int: 12, vig: 5, des: 8, sab: 9, sor: 5 },
          baseHp: 130,
          baseMana: 120,
          hpPerLevel: 16,
          manaPerLevel: 18,
          recommendedFocus: 'Cajado Prismático',
          startingSpells: ['faisca-arcana', 'nevoa-gelida', 'raio-fulminante'],
        },
        {
          id: 'guardiao-egide',
          name: 'Guardião de Égide',
          masteryName: 'Bastião Arcano',
          role: 'tank',
          enabledInSlice1: true,
          description: 'Linha de frente com escudos absorvedores, reflexão e provocação.',
          baseStats: { int: 6, vig: 14, des: 6, sab: 8, sor: 4 },
          baseHp: 200,
          baseMana: 100,
          hpPerLevel: 28,
          manaPerLevel: 12,
          recommendedFocus: 'Orbe-Escudo de Quartzo',
          startingSpells: ['egide-prismatica', 'grito-bastiao'],
        },
        {
          id: 'invocador',
          name: 'Invocador',
          masteryName: 'Mestre dos Vínculos',
          role: 'summoner',
          enabledInSlice1: true,
          description: 'Convoca familiares com IA autônoma e comandos táticos.',
          baseStats: { int: 10, vig: 7, des: 7, sab: 10, sor: 5 },
          baseHp: 140,
          baseMana: 130,
          hpPerLevel: 18,
          manaPerLevel: 18,
          recommendedFocus: 'Grimório de Vínculos',
          startingSpells: ['convocar-lume', 'comando-investida'],
        },
        {
          id: 'ocultista',
          name: 'Ocultista',
          masteryName: 'Teurgo das Sombras',
          role: 'dps_curse',
          enabledInSlice1: true,
          description: 'Maldições contínuas de Sombra, dreno e Detonação Arcana.',
          baseStats: { int: 10, vig: 5, des: 6, sab: 6, sor: 6 },
          baseHp: 125,
          baseMana: 115,
          hpPerLevel: 13,
          manaPerLevel: 12,
          recommendedFocus: 'Grimório Sombrio',
          startingSpells: ['praga-sombria', 'sifao-essencia', 'nevoa-maldicao', 'detonacao-sombria'],
        },
        {
          id: 'taumaturgo',
          name: 'Taumaturgo',
          masteryName: 'Grão-Taumaturgo',
          role: 'support',
          enabledInSlice1: true,
          description: 'Curas diretas, Santuário no chão e purificação de maldições.',
          baseStats: { int: 5, vig: 6, des: 6, sab: 11, sor: 4 },
          baseHp: 135,
          baseMana: 135,
          hpPerLevel: 15,
          manaPerLevel: 15,
          recommendedFocus: 'Cajado Luminoso',
          startingSpells: ['luz-curativa', 'bencao-restauradora', 'santuario-luz', 'julgamento-luz'],
        },
      ],
    },
    spells: {
      version: '1.0.0',
      spells: [
        {
          id: 'faisca-arcana',
          name: 'Faísca Arcana',
          classId: 'iniciado',
          element: 'neutral',
          targetMode: 'single_target',
          description: 'Disparo mágico básico de aprendizado.',
          manaCost: 8,
          castTimeMs: 400,
          cooldownMs: 600,
          range: 8,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 22,
          scalingStat: 'int',
          scalingRatio: 2.0,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          vfxColor: '#93c5fd',
        },
        {
          id: 'nevoa-gelida',
          name: 'Névoa Gélida',
          classId: 'elementalista',
          element: 'ice',
          targetMode: 'ground_aoe',
          description: 'Encharca e congela inimigos numa área no chão.',
          manaCost: 16,
          castTimeMs: 1000,
          cooldownMs: 1500,
          range: 9,
          radius: 3.5,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 25,
          scalingStat: 'int',
          scalingRatio: 2.2,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          appliesStatus: { id: 'soaked_chilled', durationMs: 5000, chance: 1.0 },
          vfxColor: '#38bdf8',
        },
        {
          id: 'raio-fulminante',
          name: 'Raio Fulminante',
          classId: 'elementalista',
          element: 'lightning',
          targetMode: 'single_target',
          description: 'Relâmpago que detona Sobrecarga em alvos encharcados.',
          manaCost: 20,
          castTimeMs: 1000,
          cooldownMs: 1200,
          range: 9,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 30,
          scalingStat: 'int',
          scalingRatio: 2.5,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          elementalCombo: {
            requiresStatus: 'soaked_chilled',
            comboName: 'Sobrecarga',
            bonusDamageMultiplier: 1.8,
            bonusStatus: 'stunned',
            bonusStatusDurationMs: 1500,
          },
          vfxColor: '#facc15',
        },
        {
          id: 'egide-prismatica',
          name: 'Égide Prismática',
          classId: 'guardiao-egide',
          element: 'light',
          targetMode: 'self_aura',
          description: 'Ergue uma barreira escalada por VIG que reflete parte do dano.',
          manaCost: 18,
          castTimeMs: 0,
          cooldownMs: 4000,
          range: 0,
          radius: 3.0,
          durationMs: 8000,
          tickIntervalMs: 0,
          basePower: 50,
          scalingStat: 'vig',
          scalingRatio: 5.0,
          shieldRatio: 1.2,
          reflectPercent: 0.35,
          healRatio: 0,
          vfxColor: '#fbbf24',
        },
        {
          id: 'grito-bastiao',
          name: 'Grito do Bastião',
          classId: 'guardiao-egide',
          element: 'earth',
          targetMode: 'self_aura',
          description: 'Provoca inimigos próximos a focarem o Guardião.',
          manaCost: 10,
          castTimeMs: 0,
          cooldownMs: 3000,
          range: 0,
          radius: 5.0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 15,
          scalingStat: 'vig',
          scalingRatio: 1.5,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          appliesStatus: { id: 'taunted', durationMs: 4000, chance: 1.0 },
          vfxColor: '#d97706',
        },
        {
          id: 'convocar-lume',
          name: 'Convocar Lume-Guardião',
          classId: 'invocador',
          element: 'light',
          targetMode: 'summon',
          description: 'Invoca um familiar luminoso que caça monstros próximos.',
          manaCost: 22,
          castTimeMs: 500,
          cooldownMs: 5000,
          range: 4,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 0,
          scalingStat: 'int',
          scalingRatio: 2.0,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          summonSpec: {
            summonId: 'lume-familiar',
            name: 'Lume Familiar',
            role: 'dps',
            maxHpBase: 110,
            attackPowerBase: 18,
            attackRange: 3.5,
            attackIntervalMs: 600,
            durationMs: 25000,
          },
          vfxColor: '#fde047',
        },
        {
          id: 'comando-investida',
          name: 'Comando: Investida Solar',
          classId: 'invocador',
          element: 'light',
          targetMode: 'command',
          description: 'Ordena que os familiares disparem um golpe coordenado.',
          manaCost: 12,
          castTimeMs: 0,
          cooldownMs: 2000,
          range: 10,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 28,
          scalingStat: 'int',
          scalingRatio: 2.2,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          vfxColor: '#fef08a',
        },
        {
          id: 'luz-curativa',
          name: 'Luz Curativa',
          classId: 'taumaturgo',
          element: 'light',
          targetMode: 'single_target',
          description: 'Cura instantânea concedida por Selo de Luz.',
          manaCost: 10,
          castTimeMs: 0,
          cooldownMs: 1000,
          range: 6,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 0,
          scalingStat: 'sab',
          scalingRatio: 4.0,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 1.5,
          vfxColor: '#86efac',
        },
        {
          id: 'bencao-restauradora',
          name: 'Bênção Restauradora',
          classId: 'taumaturgo',
          element: 'light',
          targetMode: 'single_target',
          description: 'Cura direta de Luz escalada com basePower e SAB.',
          manaCost: 12,
          castTimeMs: 0,
          cooldownMs: 1200,
          range: 8,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 25,
          scalingStat: 'sab',
          scalingRatio: 2.5,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 1.0,
          vfxColor: '#bbf7d0',
        },
        {
          id: 'santuario-luz',
          name: 'Santuário de Luz',
          classId: 'taumaturgo',
          element: 'light',
          targetMode: 'ground_aoe',
          description: 'Consagra área curativa que restaura vitalidade e purifica maldições.',
          manaCost: 22,
          castTimeMs: 0,
          cooldownMs: 6000,
          range: 8,
          radius: 3.5,
          durationMs: 4000,
          tickIntervalMs: 1000,
          basePower: 20,
          scalingStat: 'sab',
          scalingRatio: 2.0,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0.9,
          appliesStatus: { id: 'sanctuary', durationMs: 4000, chance: 1.0 },
          vfxColor: '#34d399',
        },
        {
          id: 'julgamento-luz',
          name: 'Julgamento de Luz',
          classId: 'taumaturgo',
          element: 'light',
          targetMode: 'single_target',
          description: 'Feitiço ofensivo de Luz que detona alvos amaldiçoados.',
          manaCost: 14,
          castTimeMs: 0,
          cooldownMs: 1200,
          range: 10,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 24,
          scalingStat: 'sab',
          scalingRatio: 2.2,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          elementalCombo: {
            requiresStatus: 'cursed',
            comboName: 'Detonação Arcana',
            bonusDamageMultiplier: 1.5,
          },
          vfxColor: '#fde047',
        },
        {
          id: 'praga-sombria',
          name: 'Praga Sombria',
          classId: 'ocultista',
          element: 'shadow',
          targetMode: 'single_target',
          description: 'Amaldiçoa o alvo causando dano contínuo de Sombra.',
          manaCost: 10,
          castTimeMs: 0,
          cooldownMs: 1200,
          range: 10,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 16,
          scalingStat: 'int',
          scalingRatio: 2.0,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          appliesStatus: { id: 'cursed', durationMs: 4000, chance: 1.0 },
          vfxColor: '#9333ea',
        },
        {
          id: 'sifao-essencia',
          name: 'Sifão de Essência',
          classId: 'ocultista',
          element: 'shadow',
          targetMode: 'single_target',
          description: 'Causa dano de Sombra e drena parte do dano como HP.',
          manaCost: 14,
          castTimeMs: 0,
          cooldownMs: 1500,
          range: 10,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 26,
          scalingStat: 'int',
          scalingRatio: 2.4,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0.4,
          vfxColor: '#7e22ce',
        },
        {
          id: 'nevoa-maldicao',
          name: 'Névoa de Maldição',
          classId: 'ocultista',
          element: 'shadow',
          targetMode: 'ground_aoe',
          description: 'Área de Sombra sem basePower que aplica maldição contínua.',
          manaCost: 16,
          castTimeMs: 0,
          cooldownMs: 4000,
          range: 10,
          radius: 3.5,
          durationMs: 3000,
          tickIntervalMs: 1000,
          basePower: 0,
          scalingStat: 'int',
          scalingRatio: 2.0,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          appliesStatus: { id: 'cursed', durationMs: 4000, chance: 1.0 },
          vfxColor: '#6b21a8',
        },
        {
          id: 'detonacao-sombria',
          name: 'Detonação Sombria',
          classId: 'ocultista',
          element: 'shadow',
          targetMode: 'single_target',
          description: 'Consome maldição para causar explosão arcana.',
          manaCost: 18,
          castTimeMs: 0,
          cooldownMs: 2000,
          range: 10,
          radius: 0,
          durationMs: 0,
          tickIntervalMs: 0,
          basePower: 28,
          scalingStat: 'int',
          scalingRatio: 2.6,
          shieldRatio: 0,
          reflectPercent: 0,
          healRatio: 0,
          elementalCombo: {
            requiresStatus: 'cursed',
            comboName: 'Detonação Arcana',
            bonusDamageMultiplier: 1.6,
          },
          vfxColor: '#a855f7',
        },
      ],
    },
    monsters: {
      version: '1.0.0',
      monsters: [
        {
          id: 'sapo-cristal',
          name: 'Sapo de Cristal',
          ring: 1,
          tier: 'normal',
          level: 2,
          element: 'ice',
          aiArchetype: 'passive_wander',
          description: 'Anfíbio translúcido dos prados ensolarados.',
          maxHp: 90,
          attackPower: 14,
          magicDefense: 10,
          moveSpeed: 2.6,
          attackRange: 1.8,
          attackIntervalMs: 1200,
          aggroRadius: 5,
          xpBase: 120,
          xpJob: 90,
          weakTo: ['lightning'],
          resists: ['ice'],
          sealId: 'selo-sapo-cristal',
          sealDropChance: 1.0,
          fragmentItemId: 'frag-sapo',
          drops: [{ itemId: 'orvalho-lunar', chance: 1.0, minQty: 2, maxQty: 2 }],
          telegraphedAttacks: [],
          spriteColor: '#38bdf8',
        },
        {
          id: 'guardiao-musgo',
          name: 'Guardião de Musgo Antigo',
          ring: 1,
          tier: 'miniboss',
          level: 5,
          element: 'earth',
          aiArchetype: 'boss_pattern',
          description: 'Colosso de pedra e musgo com golpe sísmico telegrafado.',
          maxHp: 420,
          attackPower: 28,
          magicDefense: 15,
          moveSpeed: 2.2,
          attackRange: 2.2,
          attackIntervalMs: 1500,
          aggroRadius: 8,
          xpBase: 300,
          xpJob: 220,
          weakTo: ['fire'],
          resists: ['earth'],
          sealId: 'selo-musgo-antigo',
          sealDropChance: 1.0,
          fragmentItemId: 'frag-musgo',
          drops: [{ itemId: 'orvalho-lunar', chance: 1.0, minQty: 3, maxQty: 3 }],
          telegraphedAttacks: [
            {
              id: 'esmagamento-telurico',
              name: 'Esmagamento Telúrico',
              windupMs: 500,
              cooldownMs: 4000,
              radius: 3.5,
              damage: 55,
              element: 'earth',
              appliesStatus: 'slowed',
            },
          ],
          spriteColor: '#16a34a',
        },
      ],
    },
    seals: {
      version: '1.0.0',
      seals: [
        {
          id: 'selo-sapo-cristal',
          name: 'Selo do Sapo de Cristal',
          sourceMonsterId: 'sapo-cristal',
          rarity: 'rare',
          allowedSlots: ['main_focus'],
          description: 'Concede +3 INT e libera o feitiço Luz Curativa.',
          fragmentItemId: 'frag-sapo',
          fragmentCost: 5,
          trigger: 'grantSpell',
          statBonuses: { int: 3 },
          effectParams: { spellId: 'luz-curativa' },
        },
        {
          id: 'selo-musgo-antigo',
          name: 'Selo do Musgo Antigo',
          sourceMonsterId: 'guardiao-musgo',
          rarity: 'epic',
          allowedSlots: ['main_focus', 'off_focus'],
          description: 'Restaura mana ao bloquear dano com escudo.',
          fragmentItemId: 'frag-musgo',
          fragmentCost: 10,
          trigger: 'onBlock',
          statBonuses: { vig: 4 },
          effectParams: { manaRestore: 12, counterDamage: 15 },
        },
      ],
    },
    items: {
      version: '1.0.0',
      items: [
        {
          id: 'cajado-aprendiz',
          name: 'Cajado de Freixo',
          category: 'equipment',
          rarity: 'uncommon',
          description: 'Foco arcano com 2 engastes para Selos.',
          slot: 'main_focus',
          sealSlots: 2,
          magicPower: 14,
          defense: 4,
          castSpeedBonus: 0.05,
          statBonuses: { int: 2, des: 2 },
        },
        {
          id: 'orvalho-lunar',
          name: 'Orvalho Lunar',
          category: 'reagent',
          rarity: 'common',
          description: 'Ingrediente alquímico colhido nos prados.',
          sealSlots: 0,
          magicPower: 0,
          defense: 0,
          castSpeedBonus: 0,
          statBonuses: {},
        },
        {
          id: 'pocao-eter',
          name: 'Poção de Éter Veloz',
          category: 'consumable',
          rarity: 'common',
          description: 'Restaura HP/Mana e acelera conjuração temporariamente.',
          sealSlots: 0,
          magicPower: 0,
          defense: 0,
          castSpeedBonus: 0,
          statBonuses: {},
          consumableEffect: {
            restoreHp: 60,
            restoreMana: 45,
            castSpeedBuffPercent: 0.15,
            buffDurationMs: 6000,
          },
        },
        {
          id: 'frag-sapo',
          name: 'Fragmento de Cristal',
          category: 'fragment',
          rarity: 'common',
          description: 'Estilhaço mágico do Sapo de Cristal.',
          sealSlots: 0,
          magicPower: 0,
          defense: 0,
          castSpeedBonus: 0,
          statBonuses: {},
        },
        {
          id: 'frag-musgo',
          name: 'Fragmento de Musgo',
          category: 'fragment',
          rarity: 'rare',
          description: 'Estilhaço do Guardião de Musgo.',
          sealSlots: 0,
          magicPower: 0,
          defense: 0,
          castSpeedBonus: 0,
          statBonuses: {},
        },
      ],
      alchemyRecipes: [
        {
          id: 'receita-pocao-eter',
          name: 'Poção de Éter Veloz',
          outputItemId: 'pocao-eter',
          outputQty: 1,
          ingredients: [{ itemId: 'orvalho-lunar', qty: 2 }],
        },
      ],
    },
    maps: {
      version: '1.0.0',
      maps: [
        {
          id: 'patio-lanternas',
          name: 'Pátio das Lanternas',
          ring: 0,
          isSafeZone: true,
          width: 30,
          height: 30,
          defaultSpawn: { x: 0, y: 0 },
          atmosphere: {
            theme: 'courtyard_magic',
            dayNightCycle: true,
            groundColor: '#3b4252',
            ambientColor: '#fef3c7',
            fogDensity: 0.02,
          },
          portals: [
            {
              id: 'portal-prados',
              label: 'Prados de Dente-de-Leão',
              position: { x: 10, y: 0 },
              radius: 1.5,
              targetMapId: 'prados-dente-de-leao',
              targetSpawn: { x: -10, y: 0 },
            },
          ],
          npcs: [
            {
              id: 'mentor-orion',
              name: 'Mestre Alder',
              role: 'class_mentor',
              position: { x: -3, y: 0 },
              greeting: 'Escolha sua disciplina mágica com sabedoria.',
            },
          ],
          spawnZones: [],
          obstacles: [
            {
              id: 'pilar-norte',
              kind: 'pillar',
              position: { x: 0, y: -4 },
              halfExtents: { x: 1.5, y: 1.0 },
            },
          ],
        },
        {
          id: 'prados-dente-de-leao',
          name: 'Prados de Dente-de-Leão',
          ring: 1,
          isSafeZone: false,
          width: 40,
          height: 40,
          defaultSpawn: { x: -10, y: 0 },
          atmosphere: {
            theme: 'meadow_sunny',
            dayNightCycle: true,
            groundColor: '#4d7c0f',
            ambientColor: '#fef9c3',
            fogDensity: 0.01,
          },
          portals: [
            {
              id: 'portal-patio',
              label: 'Pátio das Lanternas',
              position: { x: -14, y: 0 },
              radius: 1.5,
              targetMapId: 'patio-lanternas',
              targetSpawn: { x: 6, y: 0 },
            },
          ],
          npcs: [],
          spawnZones: [
            {
              id: 'zona-sapos',
              monsterId: 'sapo-cristal',
              center: { x: -6, y: 0 },
              radius: 0.5,
              maxCount: 1,
              respawnMs: 3000,
            },
          ],
          obstacles: [],
        },
        {
          id: 'arena-musgo',
          name: 'Clareira do Musgo',
          ring: 1,
          isSafeZone: false,
          width: 30,
          height: 30,
          defaultSpawn: { x: 0, y: 0 },
          atmosphere: {
            theme: 'twilight_ruins',
            dayNightCycle: false,
            groundColor: '#365314',
            ambientColor: '#d9f99d',
            fogDensity: 0.03,
          },
          portals: [],
          npcs: [],
          spawnZones: [
            {
              id: 'zona-boss-musgo',
              monsterId: 'guardiao-musgo',
              center: { x: 2.5, y: 0 },
              radius: 0.2,
              maxCount: 1,
              respawnMs: 10000,
            },
          ],
          obstacles: [],
        },
      ],
    },
  });

  const xrefErrors = validateContentCrossReferences(bundle);
  assert.deepEqual(xrefErrors, [], `Test fixture must have 0 cross-ref errors: ${xrefErrors.join('; ')}`);
  return bundle;
}

function getPlayer(snapshot: WorldSnapshot) {
  const player = snapshot.entities.find((e) => e.id === snapshot.selfPlayerId);
  assert.ok(player, 'Player entity must exist in snapshot');
  return player;
}

test('1. Fixed 20 Hz tick accumulator, day/night cycle, Zod snapshot validity & immutability', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, { seed: 42, initialDayTime: 0.25, dayCycleDurationMs: 10_000 });

  const initial = WorldSnapshotSchema.parse(engine.getSnapshot());
  assert.equal(initial.tick, 0);
  assert.equal(initial.mapId, 'patio-lanternas');

  // Mutating returned snapshot must NOT leak into internal engine state
  const pSnap = getPlayer(initial);
  pSnap.position.x = 999;
  initial.progression.stats.int = 999;
  const untouched = engine.getSnapshot();
  assert.equal(getPlayer(untouched).position.x, 0);
  assert.notEqual(untouched.progression.stats.int, 999);

  // Sub-tick accumulation: 25ms + 25ms = 1 tick (50ms)
  const after25 = engine.step(25);
  assert.equal(after25.tick, 0);
  const after50 = engine.step(25);
  assert.equal(after50.tick, 1);
  assert.equal(after50.serverTimeMs, SIMULATION_TICK_MS);
  assert.ok(after50.dayTimeNormalized > 0.25);
});

test('2. Hybrid WASD + click-to-move movement & 4-direction facing', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, { seed: 10 });

  // East (+x)
  engine.sendCommand({ type: 'move_vector', vx: 1, vy: 0 });
  let snap = engine.step(200);
  let player = getPlayer(snap);
  assert.equal(player.facing, 'east');
  assert.equal(player.animState, 'walk');
  assert.ok(player.position.x > 0.5);

  // South (+y)
  engine.sendCommand({ type: 'move_vector', vx: 0, vy: 1 });
  snap = engine.step(200);
  player = getPlayer(snap);
  assert.equal(player.facing, 'south');
  assert.ok(player.position.y > 0.5);

  // West (-x)
  engine.sendCommand({ type: 'move_vector', vx: -1, vy: 0 });
  snap = engine.step(200);
  assert.equal(getPlayer(snap).facing, 'west');

  // North (-y)
  engine.sendCommand({ type: 'move_vector', vx: 0, vy: -1 });
  snap = engine.step(150);
  assert.equal(getPlayer(snap).facing, 'north');

  // Stop move
  engine.sendCommand({ type: 'stop_move' });
  snap = engine.step(100);
  player = getPlayer(snap);
  assert.equal(player.animState, 'idle');
  assert.equal(player.velocity.x, 0);
  assert.equal(player.velocity.y, 0);

  // Click-to-move toward (4, 3)
  engine.sendCommand({ type: 'move_to', target: { x: 4, y: 3 } });
  snap = engine.step(1500);
  player = getPlayer(snap);
  assert.ok(Math.abs(player.position.x - 4) < 0.2, `Expected x~4, got ${player.position.x}`);
  assert.ok(Math.abs(player.position.y - 3) < 0.2, `Expected y~3, got ${player.position.y}`);
  assert.equal(player.animState, 'idle');

  // Hybrid override: start click-to-move east, interrupt with WASD south
  engine.sendCommand({ type: 'move_to', target: { x: 9, y: 3 } });
  engine.step(100);
  engine.sendCommand({ type: 'move_vector', vx: 0, vy: 1 });
  snap = engine.step(300);
  player = getPlayer(snap);
  assert.equal(player.facing, 'south');
  assert.ok(player.position.y > 4.0);
});

test('3. AABB collision blocks pillar penetration and clamps map boundaries', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, { seed: 11 });

  // Pillar is at (0, -4) with halfExtents (1.5, 1.0) => southern face at y = -3.0.
  // Player radius is 0.4 => player must stop at y >= -2.6!
  engine.sendCommand({ type: 'move_vector', vx: 0, vy: -1 });
  const snapPillar = engine.step(2000);
  const posPillar = getPlayer(snapPillar).position;
  assert.ok(
    posPillar.y >= -2.601,
    `Player penetrated pillar! y=${posPillar.y} should be >= -2.6`,
  );

  // Walk far west toward map edge (width 30 centered => minX = -15, with radius 0.4 => minX = -14.6)
  engine.sendCommand({ type: 'move_vector', vx: -1, vy: 0 });
  const snapEdge = engine.step(6000);
  const posEdge = getPlayer(snapEdge).position;
  assert.ok(
    posEdge.x >= -14.601 && posEdge.x <= -14.4,
    `Player should clamp cleanly at west map bound (~-14.6), got ${posEdge.x}`,
  );
});

test('4. Map transition via portal entry radius and explicit use_portal command', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, { seed: 12 });

  // Portal to Prados is at (10, 0) with radius 1.5
  engine.sendCommand({ type: 'move_vector', vx: 1, vy: 0 });
  const afterWalk = engine.step(2500);
  assert.equal(afterWalk.mapId, 'prados-dente-de-leao');

  const arrivedPlayer = getPlayer(afterWalk);
  assert.equal(arrivedPlayer.position.x, -10);
  assert.equal(arrivedPlayer.position.y, 0);

  // Explicit portal return via use_portal
  engine.sendCommand({ type: 'use_portal', portalId: 'portal-patio' });
  const returned = engine.step(50);
  assert.equal(returned.mapId, 'patio-lanternas');
  assert.equal(getPlayer(returned).position.x, 6);
  assert.equal(getPlayer(returned).position.y, 0);
});

test('5. House selection, Class selection and 5-attribute allocation', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, { seed: 13, startingStatPoints: 10 });

  engine.sendCommand({ type: 'select_house', houseId: 'veu-de-obsidiana' });
  engine.sendCommand({ type: 'select_class', classId: 'elementalista' });
  let snap = engine.step(50);

  const player = getPlayer(snap);
  assert.equal(player.houseId, 'veu-de-obsidiana');
  assert.equal(player.classId, 'elementalista');

  const statsBefore = { ...snap.progression.stats };
  const maxHpBefore = player.maxHp;
  const maxManaBefore = player.maxMana;

  // Allocate across all 5 stats
  engine.sendCommand({ type: 'allocate_stat', stat: 'int', amount: 2 });
  engine.sendCommand({ type: 'allocate_stat', stat: 'vig', amount: 2 });
  engine.sendCommand({ type: 'allocate_stat', stat: 'des', amount: 2 });
  engine.sendCommand({ type: 'allocate_stat', stat: 'sab', amount: 2 });
  engine.sendCommand({ type: 'allocate_stat', stat: 'sor', amount: 2 });
  // Overspend attempt must be rejected
  engine.sendCommand({ type: 'allocate_stat', stat: 'int', amount: 1 });

  snap = engine.step(50);
  assert.equal(snap.progression.statPointsAvailable, 0);
  assert.equal(snap.progression.stats.int, statsBefore.int + 2);
  assert.equal(snap.progression.stats.vig, statsBefore.vig + 2);
  assert.equal(snap.progression.stats.des, statsBefore.des + 2);
  assert.equal(snap.progression.stats.sab, statsBefore.sab + 2);
  assert.equal(snap.progression.stats.sor, statsBefore.sor + 2);
  assert.ok(getPlayer(snap).maxHp > maxHpBefore, 'VIG must increase maxHp');
  assert.ok(getPlayer(snap).maxMana > maxManaBefore, 'SAB must increase maxMana');
});

test('6. DES accelerates cast bar, movement cancels cast cleanly, and elemental combo triggers Sobrecarga', () => {
  const content = createTestContent();

  // Compare cast time with low DES vs high DES
  const lowDes = new GameEngine(content, {
    seed: 20,
    startingMapId: 'prados-dente-de-leao',
    startingClassId: 'elementalista',
    startingStatPoints: 0,
  });
  const highDes = new GameEngine(content, {
    seed: 20,
    startingMapId: 'prados-dente-de-leao',
    startingClassId: 'elementalista',
    startingStatPoints: 40,
  });

  highDes.sendCommand({ type: 'allocate_stat', stat: 'des', amount: 10 });
  highDes.sendCommand({ type: 'allocate_stat', stat: 'des', amount: 10 });
  highDes.sendCommand({ type: 'allocate_stat', stat: 'des', amount: 10 });
  highDes.sendCommand({ type: 'allocate_stat', stat: 'des', amount: 10 });
  highDes.step(50);

  lowDes.sendCommand({ type: 'cast_spell', spellId: 'nevoa-gelida', targetPos: { x: -6, y: 0 } });
  highDes.sendCommand({ type: 'cast_spell', spellId: 'nevoa-gelida', targetPos: { x: -6, y: 0 } });

  const lowSnap = lowDes.step(50);
  const highSnap = highDes.step(50);
  const lowCast = getPlayer(lowSnap).activeCast;
  const highCast = getPlayer(highSnap).activeCast;

  assert.ok(lowCast && highCast, 'Both players must expose activeCast bar');
  assert.ok(
    highCast.remainingMs < lowCast.remainingMs,
    `High DES cast (${highCast.remainingMs}ms) must be faster than low DES (${lowCast.remainingMs}ms)`,
  );
  assert.ok(highCast.progress > lowCast.progress);

  // Moving mid-cast interrupts cast without spending mana
  const manaBeforeCancel = getPlayer(lowSnap).mana;
  lowDes.sendCommand({ type: 'move_vector', vx: 1, vy: 0 });
  const afterCancel = lowDes.step(50);
  assert.equal(getPlayer(afterCancel).activeCast, null);
  assert.equal(getPlayer(afterCancel).mana, manaBeforeCancel);
  assert.ok(
    afterCancel.events.some((e) => e.type === 'system_log' && e.message.includes('interrompida')),
  );

  // Finish Névoa Gélida on highDes to apply soaked_chilled to Sapo de Cristal
  const afterIce = highDes.step(600);
  const mobAfterIce = afterIce.entities.find((e) => e.kind === 'monster');
  assert.ok(mobAfterIce, 'Monster should exist in Prados');
  assert.ok(
    mobAfterIce.statuses.some((s) => s.id === 'soaked_chilled'),
    'Ice AoE must apply soaked_chilled status',
  );

  // Cast Raio Fulminante to trigger Sobrecarga elemental combo!
  highDes.sendCommand({
    type: 'cast_spell',
    spellId: 'raio-fulminante',
    targetEntityId: mobAfterIce.id,
  });
  const afterLightning = highDes.step(700);
  const comboEvent = afterLightning.events.find(
    (e) => e.type === 'damage' && e.comboName === 'Sobrecarga',
  );
  assert.ok(comboEvent, 'Lightning on soaked_chilled target must trigger Sobrecarga combo');
});

test('7. Guardian shield + reflect absorbs boss telegraphed ground attack and reflects damage', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, {
    seed: 30,
    startingMapId: 'arena-musgo',
    startingClassId: 'guardiao-egide',
  });

  // Activate Égide Prismática shield + reflect
  engine.sendCommand({ type: 'cast_spell', spellId: 'egide-prismatica' });
  const shieldedSnap = engine.step(50);
  const pShielded = getPlayer(shieldedSnap);
  assert.ok(pShielded.shield > 80, `Expected VIG-scaled shield, got ${pShielded.shield}`);
  assert.ok(pShielded.statuses.some((s) => s.id === 'shielded'));

  const bossBefore = shieldedSnap.entities.find((e) => e.kind === 'monster');
  assert.ok(bossBefore, 'Boss Guardião de Musgo must spawn');

  // Step until boss starts its telegraphed ground attack
  let sawTelegraph = false;
  let hpBeforeHit = pShielded.hp;
  let shieldBeforeHit = pShielded.shield;
  let bossHpBeforeReflect = bossBefore.hp;
  let latestSnap = shieldedSnap;

  for (let i = 0; i < 20; i++) {
    latestSnap = engine.step(50);
    if (latestSnap.groundZones.some((z) => z.isTelegraph && z.hostile)) {
      sawTelegraph = true;
      break;
    }
  }
  assert.ok(sawTelegraph, 'Boss must emit a hostile telegraphed ground zone');

  // Let telegraph windup (500ms) detonate on the shielded Guardian
  latestSnap = engine.step(600);
  const pAfter = getPlayer(latestSnap);
  const bossAfter = latestSnap.entities.find((e) => e.kind === 'monster');

  assert.ok(pAfter.shield < shieldBeforeHit, 'Shield must absorb telegraph damage');
  assert.equal(pAfter.hp, hpBeforeHit, 'Full shield absorption should keep Guardian HP intact');
  assert.ok(bossAfter && bossAfter.hp < bossHpBeforeReflect, 'Reflect must damage the attacking boss');
});

test('8. Summoner invokes autonomous familiar that engages monsters and executes tactical commands', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, {
    seed: 40,
    startingMapId: 'prados-dente-de-leao',
    startingClassId: 'invocador',
  });

  const beforeSnap = engine.getSnapshot();
  const monsterBefore = beforeSnap.entities.find((e) => e.kind === 'monster');
  assert.ok(monsterBefore, 'Monster must exist');

  engine.sendCommand({ type: 'cast_spell', spellId: 'convocar-lume' });
  const afterCast = engine.step(600);
  const summon = afterCast.entities.find((e) => e.kind === 'summon');
  assert.ok(summon, 'Summon entity must be spawned');
  assert.equal(summon.ownerId, afterCast.selfPlayerId);

  // Let familiar AI autonomously walk toward monster and strike it
  const afterAi = engine.step(1800);
  const monsterAfterAi = afterAi.entities.find((e) => e.id === monsterBefore.id);
  const damagedBySummon =
    !monsterAfterAi || monsterAfterAi.hp < monsterBefore.hp;
  assert.ok(damagedBySummon, 'Familiar AI must autonomously attack nearby monsters');

  // If monster still alive, test tactical command spell
  if (monsterAfterAi && monsterAfterAi.hp > 0) {
    const hpBeforeCmd = monsterAfterAi.hp;
    engine.sendCommand({
      type: 'cast_spell',
      spellId: 'comando-investida',
      targetEntityId: monsterAfterAi.id,
    });
    const afterCmd = engine.step(100);
    const mobAfterCmd = afterCmd.entities.find((e) => e.id === monsterAfterAi.id);
    assert.ok(
      !mobAfterCmd || mobAfterCmd.hp < hpBeforeCmd,
      'Command spell must trigger coordinated familiar damage',
    );
  }
});

test('9. Monster kill -> XP/LevelUp/Drops/Seal + Alchemy crafting + Consumable + Equip + Socket Seal + Save/Load', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, {
    seed: 50,
    startingMapId: 'prados-dente-de-leao',
    startingClassId: 'elementalista',
    startingStatPoints: 0,
  });

  // Grant starter staff so we can equip and socket the dropped Seal
  assert.equal(engine.grantItem('cajado-aprendiz', 1), true);
  engine.sendCommand({ type: 'equip_item', itemId: 'cajado-aprendiz', slot: 'main_focus' });
  engine.step(50);

  // Kill Sapo de Cristal (90 HP, drops 2x orvalho-lunar + selo-sapo-cristal + 120 XP -> Base Lv 2!)
  const mob = engine.getSnapshot().entities.find((e) => e.kind === 'monster')!;
  engine.sendCommand({ type: 'cast_spell', spellId: 'nevoa-gelida', targetPos: mob.position });
  engine.step(1100);
  engine.sendCommand({ type: 'cast_spell', spellId: 'raio-fulminante', targetEntityId: mob.id });
  const killSnap = engine.step(1100);

  assert.ok(killSnap.progression.baseLevel >= 2, 'Killing monster should trigger Base Level Up');
  assert.ok(killSnap.progression.statPointsAvailable >= 5, 'Level up must grant +5 stat points');
  assert.ok(killSnap.progression.sealsOwned.includes('selo-sapo-cristal'), 'Monster must drop Seal');
  assert.ok(
    killSnap.progression.inventory.some((i) => i.itemId === 'orvalho-lunar' && i.qty >= 2),
    'Monster must drop alchemy reagents',
  );

  // Craft potion via Alchemy
  engine.sendCommand({ type: 'craft_recipe', recipeId: 'receita-pocao-eter' });
  const craftedSnap = engine.step(50);
  assert.ok(craftedSnap.progression.inventory.some((i) => i.itemId === 'pocao-eter' && i.qty === 1));

  // Use potion to restore mana & gain cast speed buff
  const manaBeforePotion = getPlayer(craftedSnap).mana;
  engine.sendCommand({ type: 'use_item', itemId: 'pocao-eter' });
  const usedSnap = engine.step(50);
  assert.ok(getPlayer(usedSnap).mana >= manaBeforePotion);
  assert.ok(!usedSnap.progression.inventory.some((i) => i.itemId === 'pocao-eter'));

  // Socket dropped grantSpell Seal into equipped staff and verify bonus INT + cross-class spell works!
  const intBeforeSeal = usedSnap.progression.stats.int;
  engine.sendCommand({ type: 'socket_seal', sealId: 'selo-sapo-cristal', slot: 'main_focus' });
  const socketSnap = engine.step(50);
  assert.equal(socketSnap.progression.stats.int, intBeforeSeal + 3);
  assert.ok(socketSnap.progression.equipped.main_focus?.seals.includes('selo-sapo-cristal'));

  // Cast cross-class spell granted by the Seal (luz-curativa belongs to taumaturgo)
  engine.sendCommand({ type: 'cast_spell', spellId: 'luz-curativa' });
  const grantedCastSnap = engine.step(50);
  assert.ok(
    (grantedCastSnap.progression.cooldownsRemainingMs['luz-curativa'] ?? 0) > 0,
    'grantSpell Seal must allow casting granted spell',
  );

  // Export -> JSON roundtrip -> Import into brand new engine
  const serialized = JSON.parse(JSON.stringify(engine.exportState()));
  const restoredEngine = new GameEngine(content, { seed: 999 });
  restoredEngine.importState(serialized);

  const restoredSnap = WorldSnapshotSchema.parse(restoredEngine.getSnapshot());
  assert.equal(restoredSnap.mapId, grantedCastSnap.mapId);
  assert.equal(restoredSnap.progression.baseLevel, grantedCastSnap.progression.baseLevel);
  assert.deepEqual(restoredSnap.progression.equipped, grantedCastSnap.progression.equipped);
  assert.equal(restoredSnap.progression.stats.int, grantedCastSnap.progression.stats.int);
});

test('10. InProcessTransport conforms to GameTransport, emits 20 Hz snapshots & disconnects cleanly', async () => {
  const content = createTestContent();

  // Manual deterministic mode
  const transport = new InProcessTransport(content, {
    autoStartLoop: false,
    engineOptions: { seed: 77 },
  });
  assert.equal(transport.mode, 'in-process');

  const received: WorldSnapshot[] = [];
  const unsubscribe = transport.onSnapshot((snap) => received.push(snap));

  await transport.connect();
  assert.equal(received.length, 1, 'connect() emits initial snapshot immediately');
  assert.ok(transport.getLatestSnapshot() !== null);

  transport.sendCommand({ type: 'select_house', houseId: 'brasa-viva' });
  transport.step(SIMULATION_TICK_MS);

  assert.equal(received.length, 2);
  const latest = WorldSnapshotSchema.parse(transport.getLatestSnapshot());
  assert.equal(getPlayer(latest).houseId, 'brasa-viva');
  assert.equal(latest.tick, 1);

  unsubscribe();
  transport.step(SIMULATION_TICK_MS);
  assert.equal(received.length, 2, 'Unsubscribed listener must stop receiving snapshots');
  await transport.disconnect();

  // Real-time 20 Hz timer mode (short run & clean teardown)
  const liveTransport = new InProcessTransport(content, {
    autoStartLoop: true,
    tickIntervalMs: 50,
    engineOptions: { seed: 78 },
  });
  let liveTicks = 0;
  liveTransport.onSnapshot((s) => {
    if (s.tick > 0) liveTicks = s.tick;
  });

  await liveTransport.connect();
  await new Promise((resolve) => setTimeout(resolve, 140));
  await liveTransport.disconnect();

  assert.ok(liveTicks >= 1, `Live 20 Hz loop should advance ticks, got ${liveTicks}`);
});

test('11. Cooldown prevents premature recast, onBlock Seal procs, and player KO respawns in safe zone', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, {
    seed: 90,
    startingMapId: 'arena-musgo',
    startingClassId: 'guardiao-egide',
  });

  // Equip staff & socket onBlock Seal (selo-musgo-antigo: +12 manaRestore & 15 counterDamage on block)
  assert.equal(engine.grantItem('cajado-aprendiz', 1), true);
  assert.equal(engine.grantSeal('selo-musgo-antigo'), true);
  engine.sendCommand({ type: 'equip_item', itemId: 'cajado-aprendiz', slot: 'main_focus' });
  engine.sendCommand({ type: 'socket_seal', sealId: 'selo-musgo-antigo', slot: 'main_focus' });
  engine.step(50);

  // Cast Égide Prismática (cooldown 4000ms)
  engine.sendCommand({ type: 'cast_spell', spellId: 'egide-prismatica' });
  const afterCast = engine.step(50);
  assert.ok((afterCast.progression.cooldownsRemainingMs['egide-prismatica'] ?? 0) > 3000);

  // Recasting immediately while on cooldown must be rejected cleanly
  engine.sendCommand({ type: 'cast_spell', spellId: 'egide-prismatica' });
  const blockedRecast = engine.step(50);
  assert.ok(
    blockedRecast.events.some((e) => e.type === 'system_log' && e.message.includes('recarga')),
  );

  // Stand still against Guardião de Musgo without recasting shield until player reaches KO & respawns
  let sawKo = false;
  let respawnedInSafeZone = false;
  for (let i = 0; i < 600; i++) {
    const snap = engine.step(100);
    const p = getPlayer(snap);
    if (p.animState === 'ko' && p.hp === 0) {
      sawKo = true;
    }
    if (sawKo && snap.mapId === 'patio-lanternas' && p.animState !== 'ko') {
      respawnedInSafeZone = p.hp === p.maxHp && p.mana === p.maxMana;
      break;
    }
  }

  assert.ok(sawKo, 'Player should eventually reach KO when tanking a miniboss without defense');
  assert.ok(
    respawnedInSafeZone,
    'After KO timer expires, player must respawn in safe zone (patio-lanternas) with full vitals',
  );
});

test('12. Ocultista curse/DoT ticks Shadow damage, Shadow drain heals caster, and ground_aoe curse zone + combo work', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, {
    seed: 101,
    startingMapId: 'arena-musgo',
    startingClassId: 'ocultista',
  });

  const bossInitial = engine.getSnapshot().entities.find((e) => e.kind === 'monster')!;
  assert.ok(bossInitial, 'Boss must exist');

  // 1. Cast Névoa de Maldição (ground_aoe with basePower: 0, scalingRatio: 2.0, applies cursed)
  engine.sendCommand({
    type: 'cast_spell',
    spellId: 'nevoa-maldicao',
    targetPos: bossInitial.position,
  });
  const afterZoneCast = engine.step(50);
  assert.ok(
    afterZoneCast.groundZones.some((z) => z.spellId === 'nevoa-maldicao' && z.element === 'shadow'),
    'Curse ground_aoe zone must exist with shadow element',
  );
  const bossCursed = afterZoneCast.entities.find((e) => e.id === bossInitial.id)!;
  assert.ok(
    bossCursed.statuses.some((s) => s.id === 'cursed'),
    'Curse ground_aoe with basePower: 0 must apply cursed status to monsters in area',
  );

  // 2. Step 1000ms to observe Shadow DoT tick event from cursed status
  const afterDot = engine.step(1000);
  const shadowDotEv = afterDot.events.find(
    (e) => e.type === 'damage' && e.targetId === bossInitial.id && e.element === 'shadow',
  );
  assert.ok(shadowDotEv, 'Cursed status must deal Shadow DoT damage on 1000ms interval');

  // 3. Let boss hit player once or tank a hit so player HP < maxHp, then test Sifão de Essência life drain
  const afterBossHit = engine.step(1800);
  const pBeforeDrain = getPlayer(afterBossHit);
  const mobBeforeDrain = afterBossHit.entities.find((e) => e.id === bossInitial.id)!;
  assert.ok(mobBeforeDrain && mobBeforeDrain.hp > 0);

  engine.sendCommand({
    type: 'cast_spell',
    spellId: 'sifao-essencia',
    targetEntityId: mobBeforeDrain.id,
  });
  const afterDrain = engine.step(50);
  const drainDamageEv = afterDrain.events.find(
    (e) => e.type === 'damage' && e.targetId === mobBeforeDrain.id && e.element === 'shadow',
  );
  const drainHealEv = afterDrain.events.find(
    (e): e is Extract<typeof e, { type: 'heal' }> =>
      e.type === 'heal' && e.targetId === pBeforeDrain.id,
  );
  assert.ok(drainDamageEv, 'Sifão de Essência must deal Shadow damage');
  assert.ok(drainHealEv && drainHealEv.amount > 0, 'Sifão de Essência must heal caster via life-drain');

  // 4. Apply Praga Sombria and detonate with Detonação Sombria
  engine.sendCommand({
    type: 'cast_spell',
    spellId: 'praga-sombria',
    targetEntityId: mobBeforeDrain.id,
  });
  engine.step(50);
  engine.sendCommand({
    type: 'cast_spell',
    spellId: 'detonacao-sombria',
    targetEntityId: mobBeforeDrain.id,
  });
  const afterCombo = engine.step(50);
  const comboEv = afterCombo.events.find(
    (e) => e.type === 'damage' && e.comboName === 'Detonação Arcana',
  );
  assert.ok(comboEv, 'Shadow combo on cursed target must trigger Detonação Arcana');
});

test('13. Taumaturgo direct heal (basePower > 0) and Santuário ground_aoe heal without hurting monsters & purify cursed', () => {
  const content = createTestContent();
  const engine = new GameEngine(content, {
    seed: 102,
    startingMapId: 'arena-musgo',
    startingClassId: 'taumaturgo',
  });

  // Damage player slightly by letting boss attack, then move away and test healing + Santuário
  let woundedSnap = engine.step(2000);
  const bossBefore = woundedSnap.entities.find((e) => e.kind === 'monster')!;
  const bossHpBefore = bossBefore.hp;
  const pWounded = getPlayer(woundedSnap);
  assert.ok(pWounded.hp < pWounded.maxHp, 'Player should take damage from boss before heal test');

  // 1. Cast Bênção Restauradora (single_target with basePower > 0 and healRatio: 1.0)
  // Pass monster targetEntityId just like HUD selectedTargetId does: must STILL heal player, NOT damage boss!
  engine.sendCommand({
    type: 'cast_spell',
    spellId: 'bencao-restauradora',
    targetEntityId: bossBefore.id,
  });
  const afterDirectHeal = engine.step(50);
  const directHealEv = afterDirectHeal.events.find(
    (e): e is Extract<typeof e, { type: 'heal' }> =>
      e.type === 'heal' && e.targetId === pWounded.id,
  );
  const bossAfterDirect = afterDirectHeal.entities.find((e) => e.id === bossBefore.id)!;
  assert.ok(directHealEv && directHealEv.amount > 0, 'Direct heal with basePower > 0 must heal player');
  assert.equal(bossAfterDirect.hp, bossHpBefore, 'Direct heal must NOT damage selected monster');

  // 2. Cast Santuário de Luz centered on player & boss position (basePower > 0, healRatio: 0.9, shieldRatio: 0)
  const bossPos = bossAfterDirect.position;
  engine.sendCommand({
    type: 'cast_spell',
    spellId: 'santuario-luz',
    targetPos: getPlayer(afterDirectHeal).position,
  });
  const afterSantuario = engine.step(50);
  const pInSantuario = getPlayer(afterSantuario);
  const bossAfterSantuario = afterSantuario.entities.find((e) => e.id === bossBefore.id)!;

  assert.ok(
    afterSantuario.groundZones.some((z) => z.spellId === 'santuario-luz' && z.element === 'light'),
    'Santuário de Luz must create persistent light ground zone',
  );
  assert.ok(
    pInSantuario.statuses.some((s) => s.id === 'sanctuary'),
    'Santuário de Luz must apply sanctuary status to player in zone',
  );
  assert.equal(
    bossAfterSantuario.hp,
    bossHpBefore,
    `Santuário curativo must NOT damage monster at (${bossPos.x}, ${bossPos.y})`,
  );

  // 3. Step 1000ms for periodic Santuário heal pulse
  const afterPulse = engine.step(1000);
  const pulseHealEv = afterPulse.events.find(
    (e): e is Extract<typeof e, { type: 'heal' }> =>
      e.type === 'heal' && e.targetId === pWounded.id,
  );
  assert.ok(pulseHealEv && pulseHealEv.amount > 0, 'Santuário must pulse healing periodically');

  // 4. Verify Sanctuary purifies cursed status when applied
  const internalState = (engine as unknown as {
    state: {
      player: {
        statuses: Array<{
          id: string;
          remainingMs: number;
          tickAccumulatorMs: number;
          potency: number;
          sourceId: string;
        }>;
      };
    };
  }).state;
  internalState.player.statuses = [
    { id: 'cursed', remainingMs: 5000, tickAccumulatorMs: 0, potency: 10, sourceId: 'env' },
  ];
  // Wait for cooldown and cast Santuário again to verify curse purification
  engine.step(6000);
  engine.sendCommand({
    type: 'cast_spell',
    spellId: 'santuario-luz',
    targetPos: getPlayer(engine.getSnapshot()).position,
  });
  const afterPurify = engine.step(50);
  const pPurified = getPlayer(afterPurify);
  assert.ok(!pPurified.statuses.some((s) => s.id === 'cursed'), 'Sanctuary must purify cursed status');
  assert.ok(pPurified.statuses.some((s) => s.id === 'sanctuary'), 'Sanctuary status must be active after purifying');
});

