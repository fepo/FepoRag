import type {
  ClassDef,
  ElementType,
  EquipSlot,
  ItemDef,
  MonsterDef,
  SealDef,
  SpellDef,
  StatKey,
  StatsBlock,
  StatusEffectId,
} from '@feporag/shared';
import type { EquippedSlotInternal } from './types.js';
import { clamp } from './math.js';

export const HOSTILE_STATUSES: ReadonlySet<StatusEffectId> = new Set([
  'soaked_chilled',
  'burning',
  'shocked',
  'cursed',
  'taunted',
  'slowed',
  'stunned',
]);

export const STAT_KEYS: readonly StatKey[] = ['int', 'vig', 'des', 'sab', 'sor'];
export const EQUIP_SLOTS: readonly EquipSlot[] = [
  'main_focus',
  'off_focus',
  'cloak',
  'hat',
  'accessory_1',
  'accessory_2',
];

export interface DerivedPlayerStats {
  effectiveStats: StatsBlock;
  maxHp: number;
  maxMana: number;
  magicPower: number;
  magicDefense: number;
  castSpeedReduction: number;
  critChance: number;
  critMultiplier: number;
  statusBonusChance: number;
  hpRegenPerSec: number;
  manaRegenPerSec: number;
  socketedSeals: SealDef[];
  grantedSpellIds: Set<string>;
}

export function xpForBaseLevel(level: number): number {
  return Math.round(100 * Math.pow(Math.max(1, level), 1.5));
}

export function xpForJobLevel(level: number): number {
  return Math.round(70 * Math.pow(Math.max(1, level), 1.45));
}

export function getNumericParam(
  params: Record<string, string | number | boolean>,
  key: string,
  fallback = 0,
): number {
  const val = params[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

export function getStringParam(
  params: Record<string, string | number | boolean>,
  key: string,
): string | undefined {
  const val = params[key];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

/**
 * Pure derivation of all player combat stats from class data, allocated attributes,
 * equipped items, socketed Seals, and temporary consumable cast buffs.
 */
export function computeDerivedPlayerStats(
  classDef: ClassDef,
  baseLevel: number,
  allocatedStats: StatsBlock,
  equipped: Partial<Record<EquipSlot, EquippedSlotInternal>>,
  itemsById: Map<string, ItemDef>,
  sealsById: Map<string, SealDef>,
  consumableCastBuffPercent: number,
): DerivedPlayerStats {
  const effectiveStats: StatsBlock = {
    int: classDef.baseStats.int + allocatedStats.int,
    vig: classDef.baseStats.vig + allocatedStats.vig,
    des: classDef.baseStats.des + allocatedStats.des,
    sab: classDef.baseStats.sab + allocatedStats.sab,
    sor: classDef.baseStats.sor + allocatedStats.sor,
  };

  let magicPower = 0;
  let gearDefense = 0;
  let gearCastBonus = 0;
  let sealCritBonus = 0;
  let sealMaxHpBonus = 0;
  let sealMaxManaBonus = 0;
  const socketedSeals: SealDef[] = [];
  const grantedSpellIds = new Set<string>();

  for (const slot of EQUIP_SLOTS) {
    const entry = equipped[slot];
    if (!entry) continue;

    const item = itemsById.get(entry.itemId);
    if (item) {
      magicPower += item.magicPower;
      gearDefense += item.defense;
      gearCastBonus += item.castSpeedBonus;
      for (const key of STAT_KEYS) {
        const bonus = item.statBonuses[key];
        if (bonus) effectiveStats[key] += bonus;
      }
    }

    for (const sealId of entry.seals) {
      const seal = sealsById.get(sealId);
      if (!seal) continue;
      socketedSeals.push(seal);

      for (const key of STAT_KEYS) {
        const bonus = seal.statBonuses[key];
        if (bonus) effectiveStats[key] += bonus;
      }

      if (seal.trigger === 'passive') {
        magicPower += getNumericParam(seal.effectParams, 'magicPowerBonus', 0);
        gearDefense += getNumericParam(seal.effectParams, 'defenseBonus', 0);
        gearCastBonus += getNumericParam(seal.effectParams, 'castSpeedBonus', 0);
        sealCritBonus += getNumericParam(seal.effectParams, 'critChanceBonus', 0);
        sealMaxHpBonus += getNumericParam(seal.effectParams, 'maxHpBonus', 0);
        sealMaxManaBonus += getNumericParam(seal.effectParams, 'maxManaBonus', 0);
      } else if (seal.trigger === 'grantSpell') {
        const granted = getStringParam(seal.effectParams, 'spellId');
        if (granted) grantedSpellIds.add(granted);
      }
    }
  }

  // Ensure every stat respects >= 1 invariant
  for (const key of STAT_KEYS) {
    if (effectiveStats[key] < 1) effectiveStats[key] = 1;
  }

  const maxHp = Math.max(
    1,
    Math.round(
      classDef.baseHp +
        (baseLevel - 1) * classDef.hpPerLevel +
        effectiveStats.vig * 14 +
        sealMaxHpBonus,
    ),
  );

  const maxMana = Math.max(
    0,
    Math.round(
      classDef.baseMana +
        (baseLevel - 1) * classDef.manaPerLevel +
        effectiveStats.sab * 10 +
        sealMaxManaBonus,
    ),
  );

  const magicDefense = effectiveStats.vig * 1.2 + effectiveStats.sab * 0.6 + gearDefense;

  // DES reduces cast time with smooth diminishing returns
  const desReduction = (effectiveStats.des - 1) / (effectiveStats.des + 35);
  const castSpeedReduction = clamp(
    desReduction + gearCastBonus + consumableCastBuffPercent,
    0,
    0.85,
  );

  const critChance = clamp(0.05 + effectiveStats.sor * 0.008 + sealCritBonus, 0, 0.75);
  const critMultiplier = 1.5 + Math.min(0.5, effectiveStats.sor * 0.005);
  const statusBonusChance = Math.min(0.35, effectiveStats.sor * 0.005);

  const hpRegenPerSec = 2.0 + effectiveStats.vig * 0.25;
  const manaRegenPerSec = 3.0 + effectiveStats.sab * 0.55;

  return {
    effectiveStats,
    maxHp,
    maxMana,
    magicPower,
    magicDefense,
    castSpeedReduction,
    critChance,
    critMultiplier,
    statusBonusChance,
    hpRegenPerSec,
    manaRegenPerSec,
    socketedSeals,
    grantedSpellIds,
  };
}

export function computeEffectiveCastTimeMs(
  baseCastTimeMs: number,
  castSpeedReduction: number,
): number {
  if (baseCastTimeMs <= 0) return 0;
  return Math.max(100, Math.round(baseCastTimeMs * (1 - clamp(castSpeedReduction, 0, 0.85))));
}

export function computeSpellRawPower(
  spell: SpellDef,
  stats: StatsBlock,
  gearMagicPower: number,
): number {
  const primary = stats[spell.scalingStat];
  const secondary = spell.secondaryStat ? stats[spell.secondaryStat] : 0;
  return (
    spell.basePower +
    primary * spell.scalingRatio +
    secondary * (spell.secondaryRatio ?? 0) +
    gearMagicPower
  );
}

export function computeShieldAmount(spell: SpellDef, stats: StatsBlock): number {
  if (spell.shieldRatio <= 0) return 0;
  const primary = stats[spell.scalingStat];
  const secondary = spell.secondaryStat ? stats[spell.secondaryStat] : 0;
  const base =
    spell.basePower + primary * spell.scalingRatio + secondary * (spell.secondaryRatio ?? 0);
  return Math.max(1, Math.round(base * spell.shieldRatio));
}

export function computeHealAmount(spell: SpellDef, stats: StatsBlock): number {
  if (spell.healRatio <= 0) return 0;
  const primary = stats[spell.scalingStat];
  const secondary = spell.secondaryStat ? stats[spell.secondaryStat] : 0;
  const base =
    spell.basePower + primary * spell.scalingRatio + secondary * (spell.secondaryRatio ?? 0);
  return Math.max(1, Math.round(base * spell.healRatio));
}

export function computeElementMultiplier(
  attackElement: ElementType,
  monsterDef?: MonsterDef,
): number {
  if (!monsterDef || attackElement === 'neutral') return 1.0;
  if (monsterDef.weakTo.includes(attackElement)) return 1.35;
  if (monsterDef.resists.includes(attackElement)) return 0.65;
  return 1.0;
}

export function applyDefenseMitigation(rawDamage: number, magicDefense: number): number {
  const mitigation = 100 / (100 + Math.max(0, magicDefense));
  return Math.max(1, Math.round(rawDamage * mitigation));
}

export function computeDotPotency(rawPower: number): number {
  return Math.max(4, Math.round(rawPower * 0.2));
}

/**
 * Classifies whether a spell inflicts hostile effects/damage (including Shadow life-drain),
 * distinguishing pure healing/sanctuary/shield support spells even when basePower > 0.
 */
export function isHostileSpell(spell: SpellDef): boolean {
  if (spell.elementalCombo !== undefined) return true;
  if (spell.appliesStatus !== undefined && HOSTILE_STATUSES.has(spell.appliesStatus.id)) {
    return true;
  }
  if (spell.element === 'shadow' && (spell.basePower > 0 || spell.scalingRatio > 0)) {
    return true;
  }
  return spell.shieldRatio === 0 && spell.healRatio === 0 && (spell.basePower > 0 || spell.scalingRatio > 0);
}

export function isFriendlySupportSpell(spell: SpellDef): boolean {
  if (isHostileSpell(spell)) return false;
  return (
    spell.healRatio > 0 ||
    spell.shieldRatio > 0 ||
    (spell.appliesStatus !== undefined && !HOSTILE_STATUSES.has(spell.appliesStatus.id))
  );
}
