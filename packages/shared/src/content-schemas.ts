import { z } from 'zod';
import {
  ClassIdSchema,
  ElementTypeSchema,
  EquipSlotSchema,
  HexColorSchema,
  HouseIdSchema,
  StatKeySchema,
  StatsBlockSchema,
  StatusEffectIdSchema,
  Vec2Schema,
} from './primitives.js';

export const HouseDefSchema = z.object({
  id: HouseIdSchema,
  name: z.string().min(2),
  motto: z.string().min(3),
  commonRoom: z.string().min(2),
  spirit: z.string().min(3),
  palette: z.object({
    primary: HexColorSchema,
    secondary: HexColorSchema,
    accent: HexColorSchema,
  }),
});
export type HouseDef = z.infer<typeof HouseDefSchema>;

export const HousesFileSchema = z.object({
  version: z.string().min(1),
  houses: z.array(HouseDefSchema).length(4),
});
export type HousesFile = z.infer<typeof HousesFileSchema>;

export const ClassDefSchema = z.object({
  id: ClassIdSchema,
  name: z.string().min(2),
  masteryName: z.string().min(2),
  role: z.enum(['novice', 'tank', 'dps_burst', 'dps_curse', 'support', 'summoner']),
  enabledInSlice1: z.boolean(),
  description: z.string().min(5),
  baseStats: StatsBlockSchema,
  baseHp: z.number().int().positive(),
  baseMana: z.number().int().positive(),
  hpPerLevel: z.number().int().positive(),
  manaPerLevel: z.number().int().positive(),
  recommendedFocus: z.string().min(2),
  startingSpells: z.array(z.string().min(2)),
});
export type ClassDef = z.infer<typeof ClassDefSchema>;

export const ClassesFileSchema = z.object({
  version: z.string().min(1),
  classes: z.array(ClassDefSchema).min(4),
});
export type ClassesFile = z.infer<typeof ClassesFileSchema>;

export const SpellTargetModeSchema = z.enum([
  'single_target',
  'ground_aoe',
  'self_aura',
  'summon',
  'command',
]);

export const SpellDefSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  classId: ClassIdSchema,
  element: ElementTypeSchema,
  targetMode: SpellTargetModeSchema,
  description: z.string().min(5),
  manaCost: z.number().int().min(0),
  castTimeMs: z.number().int().min(0),
  cooldownMs: z.number().int().min(0),
  range: z.number().min(0),
  radius: z.number().min(0).default(0),
  durationMs: z.number().int().min(0).default(0),
  tickIntervalMs: z.number().int().min(0).default(0),
  basePower: z.number().min(0),
  scalingStat: StatKeySchema,
  scalingRatio: z.number().min(0),
  secondaryStat: StatKeySchema.optional(),
  secondaryRatio: z.number().min(0).optional(),
  shieldRatio: z.number().min(0).default(0),
  reflectPercent: z.number().min(0).max(1).default(0),
  healRatio: z.number().min(0).default(0),
  appliesStatus: z
    .object({
      id: StatusEffectIdSchema,
      durationMs: z.number().int().positive(),
      chance: z.number().min(0).max(1),
    })
    .optional(),
  elementalCombo: z
    .object({
      requiresStatus: StatusEffectIdSchema,
      comboName: z.string().min(2),
      bonusDamageMultiplier: z.number().min(1),
      bonusStatus: StatusEffectIdSchema.optional(),
      bonusStatusDurationMs: z.number().int().positive().optional(),
    })
    .optional(),
  summonSpec: z
    .object({
      summonId: z.string().min(2),
      name: z.string().min(2),
      role: z.enum(['tank', 'dps', 'support']),
      maxHpBase: z.number().int().positive(),
      attackPowerBase: z.number().positive(),
      attackRange: z.number().positive(),
      attackIntervalMs: z.number().int().positive(),
      durationMs: z.number().int().positive(),
    })
    .optional(),
  vfxColor: HexColorSchema,
});
export type SpellDef = z.infer<typeof SpellDefSchema>;

export const SpellsFileSchema = z.object({
  version: z.string().min(1),
  spells: z.array(SpellDefSchema).min(1),
});
export type SpellsFile = z.infer<typeof SpellsFileSchema>;

export const MonsterDropSchema = z.object({
  itemId: z.string().min(2),
  chance: z.number().min(0).max(1),
  minQty: z.number().int().min(1).default(1),
  maxQty: z.number().int().min(1).default(1),
});

export const MonsterTelegraphAttackSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  windupMs: z.number().int().positive(),
  cooldownMs: z.number().int().positive(),
  radius: z.number().positive(),
  damage: z.number().positive(),
  element: ElementTypeSchema,
  appliesStatus: StatusEffectIdSchema.optional(),
});

export const MonsterDefSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  ring: z.number().int().min(1).max(3),
  tier: z.enum(['normal', 'elite', 'miniboss', 'mvp']),
  level: z.number().int().min(1),
  element: ElementTypeSchema,
  aiArchetype: z.enum(['passive_wander', 'territorial_melee', 'ranged_caster', 'boss_pattern']),
  description: z.string().min(5),
  maxHp: z.number().int().positive(),
  attackPower: z.number().positive(),
  magicDefense: z.number().min(0),
  moveSpeed: z.number().positive(),
  attackRange: z.number().positive(),
  attackIntervalMs: z.number().int().positive(),
  aggroRadius: z.number().min(0),
  xpBase: z.number().int().positive(),
  xpJob: z.number().int().positive(),
  weakTo: z.array(ElementTypeSchema).default([]),
  resists: z.array(ElementTypeSchema).default([]),
  sealId: z.string().min(2),
  sealDropChance: z.number().min(0).max(1),
  fragmentItemId: z.string().min(2),
  drops: z.array(MonsterDropSchema).default([]),
  telegraphedAttacks: z.array(MonsterTelegraphAttackSchema).default([]),
  spriteColor: HexColorSchema,
});
export type MonsterDef = z.infer<typeof MonsterDefSchema>;

export const MonstersFileSchema = z.object({
  version: z.string().min(1),
  monsters: z.array(MonsterDefSchema).min(1),
});
export type MonstersFile = z.infer<typeof MonstersFileSchema>;

export const SealTriggerSchema = z.enum([
  'passive',
  'onCast',
  'onHit',
  'onBlock',
  'onSummon',
  'grantSpell',
]);

export const SealDefSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  sourceMonsterId: z.string().min(2),
  rarity: z.enum(['common', 'rare', 'epic', 'legendary']),
  allowedSlots: z.array(EquipSlotSchema).min(1),
  description: z.string().min(5),
  fragmentItemId: z.string().min(2),
  fragmentCost: z.number().int().positive(),
  trigger: SealTriggerSchema,
  statBonuses: z.record(StatKeySchema, z.number().int()).default({}),
  effectParams: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});
export type SealDef = z.infer<typeof SealDefSchema>;

export const SealsFileSchema = z.object({
  version: z.string().min(1),
  seals: z.array(SealDefSchema).min(1),
});
export type SealsFile = z.infer<typeof SealsFileSchema>;

export const ItemDefSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  category: z.enum(['equipment', 'consumable', 'reagent', 'fragment']),
  rarity: z.enum(['common', 'uncommon', 'rare', 'epic']),
  description: z.string().min(4),
  slot: EquipSlotSchema.optional(),
  sealSlots: z.number().int().min(0).max(3).default(0),
  magicPower: z.number().min(0).default(0),
  defense: z.number().min(0).default(0),
  castSpeedBonus: z.number().min(0).max(0.5).default(0),
  statBonuses: z.record(StatKeySchema, z.number().int()).default({}),
  consumableEffect: z
    .object({
      restoreHp: z.number().int().min(0).default(0),
      restoreMana: z.number().int().min(0).default(0),
      castSpeedBuffPercent: z.number().min(0).max(0.5).default(0),
      buffDurationMs: z.number().int().min(0).default(0),
    })
    .optional(),
});
export type ItemDef = z.infer<typeof ItemDefSchema>;

export const AlchemyRecipeSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  outputItemId: z.string().min(2),
  outputQty: z.number().int().min(1),
  ingredients: z
    .array(
      z.object({
        itemId: z.string().min(2),
        qty: z.number().int().min(1),
      }),
    )
    .min(1),
});
export type AlchemyRecipe = z.infer<typeof AlchemyRecipeSchema>;

export const ItemsFileSchema = z.object({
  version: z.string().min(1),
  items: z.array(ItemDefSchema).min(1),
  alchemyRecipes: z.array(AlchemyRecipeSchema).default([]),
});
export type ItemsFile = z.infer<typeof ItemsFileSchema>;

export const MapPortalSchema = z.object({
  id: z.string().min(2),
  label: z.string().min(2),
  position: Vec2Schema,
  radius: z.number().positive(),
  targetMapId: z.string().min(2),
  targetSpawn: Vec2Schema,
});

export const MapNpcSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  role: z.enum(['class_mentor', 'house_warden', 'alchemist', 'seal_curator', 'quest']),
  position: Vec2Schema,
  greeting: z.string().min(3),
});

export const MapSpawnZoneSchema = z.object({
  id: z.string().min(2),
  monsterId: z.string().min(2),
  center: Vec2Schema,
  radius: z.number().positive(),
  maxCount: z.number().int().min(1),
  respawnMs: z.number().int().positive(),
});

export const MapObstacleSchema = z.object({
  id: z.string().min(2),
  kind: z.enum(['wall', 'pillar', 'fountain', 'tree', 'rock', 'archway']),
  position: Vec2Schema,
  halfExtents: Vec2Schema,
});

export const MapDefSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  ring: z.number().int().min(0).max(3),
  isSafeZone: z.boolean(),
  width: z.number().positive(),
  height: z.number().positive(),
  defaultSpawn: Vec2Schema,
  atmosphere: z.object({
    theme: z.enum(['courtyard_magic', 'meadow_sunny', 'twilight_ruins', 'veil_abyss']),
    dayNightCycle: z.boolean(),
    groundColor: HexColorSchema,
    ambientColor: HexColorSchema,
    fogDensity: z.number().min(0).max(0.2),
  }),
  portals: z.array(MapPortalSchema).default([]),
  npcs: z.array(MapNpcSchema).default([]),
  spawnZones: z.array(MapSpawnZoneSchema).default([]),
  obstacles: z.array(MapObstacleSchema).default([]),
});
export type MapDef = z.infer<typeof MapDefSchema>;

export const MapsFileSchema = z.object({
  version: z.string().min(1),
  maps: z.array(MapDefSchema).min(1),
});
export type MapsFile = z.infer<typeof MapsFileSchema>;

export const ContentBundleSchema = z.object({
  houses: HousesFileSchema,
  classes: ClassesFileSchema,
  spells: SpellsFileSchema,
  monsters: MonstersFileSchema,
  seals: SealsFileSchema,
  items: ItemsFileSchema,
  maps: MapsFileSchema,
});
export type ContentBundle = z.infer<typeof ContentBundleSchema>;

export function validateContentCrossReferences(bundle: ContentBundle): string[] {
  const errors: string[] = [];

  const spellIds = new Set(bundle.spells.spells.map((s) => s.id));
  const monsterIds = new Set(bundle.monsters.monsters.map((m) => m.id));
  const sealIds = new Set(bundle.seals.seals.map((s) => s.id));
  const itemIds = new Set(bundle.items.items.map((i) => i.id));
  const mapIds = new Set(bundle.maps.maps.map((m) => m.id));

  for (const cls of bundle.classes.classes) {
    for (const spellId of cls.startingSpells) {
      if (!spellIds.has(spellId)) {
        errors.push(`Classe "${cls.id}" referencia feitiço inexistente "${spellId}".`);
      }
    }
  }

  for (const monster of bundle.monsters.monsters) {
    if (!sealIds.has(monster.sealId)) {
      errors.push(`Monstro "${monster.id}" referencia Selo inexistente "${monster.sealId}".`);
    }
    if (!itemIds.has(monster.fragmentItemId)) {
      errors.push(`Monstro "${monster.id}" referencia fragmento inexistente "${monster.fragmentItemId}".`);
    }
    for (const drop of monster.drops) {
      if (!itemIds.has(drop.itemId)) {
        errors.push(`Monstro "${monster.id}" dropa item inexistente "${drop.itemId}".`);
      }
    }
  }

  for (const seal of bundle.seals.seals) {
    if (!monsterIds.has(seal.sourceMonsterId)) {
      errors.push(`Selo "${seal.id}" referencia monstro inexistente "${seal.sourceMonsterId}".`);
    }
    if (!itemIds.has(seal.fragmentItemId)) {
      errors.push(`Selo "${seal.id}" referencia fragmento inexistente "${seal.fragmentItemId}".`);
    }
  }

  for (const recipe of bundle.items.alchemyRecipes) {
    if (!itemIds.has(recipe.outputItemId)) {
      errors.push(`Receita "${recipe.id}" produz item inexistente "${recipe.outputItemId}".`);
    }
    for (const ing of recipe.ingredients) {
      if (!itemIds.has(ing.itemId)) {
        errors.push(`Receita "${recipe.id}" exige ingrediente inexistente "${ing.itemId}".`);
      }
    }
  }

  for (const map of bundle.maps.maps) {
    for (const portal of map.portals) {
      if (!mapIds.has(portal.targetMapId)) {
        errors.push(`Portal "${portal.id}" no mapa "${map.id}" aponta para mapa inexistente "${portal.targetMapId}".`);
      }
    }
    for (const zone of map.spawnZones) {
      if (!monsterIds.has(zone.monsterId)) {
        errors.push(`Zona de spawn "${zone.id}" no mapa "${map.id}" aponta para monstro inexistente "${zone.monsterId}".`);
      }
    }
  }

  return errors;
}
