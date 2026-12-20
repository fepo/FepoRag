import type { ElementType, SpellDef, StatusEffectId } from '@feporag/shared';
import type { z } from 'zod';
import { applyDefenseMitigation, computeDotPotency, computeElementMultiplier, computeSpellRawPower, getNumericParam, getStringParam, isHostileSpell, xpForBaseLevel, xpForJobLevel } from './formulas.js';
import { clamp, cloneVec2 } from './math.js';
import type { MonsterStateInternal, SummonStateInternal } from './types.js';
import { PLAYER_KO_RESPAWN_MS, MONSTER_KO_DESPAWN_MS, VALID_STATUS_IDS, type EngineState, recomputePlayerDerivedStats, addInventoryItem, emitLog, applyStatus, hasStatus, removeStatus, healPlayer } from './engine-context.js';
import { getCurrentMap } from './world-maps.js';
import { cancelMonsterTelegraph } from './ai-entities.js';

export function applyPlayerSpellHitToMonster(
  ctx: EngineState,
  spell: SpellDef,
  monster: MonsterStateInternal,
  sourceId: string = ctx.player.id,
): void {
  if (monster.hp <= 0) return;

  const monsterDef = ctx.monstersById.get(monster.defId);
  let rawPower = computeSpellRawPower(
    spell,
    ctx.derivedStats.effectiveStats,
    ctx.derivedStats.magicPower,
  );

  // Event-driven Seals: onHit damage bonus
  let onHitBonusPct = 0;
  for (const seal of ctx.derivedStats.socketedSeals) {
    if (seal.trigger === 'onHit') {
      onHitBonusPct += getNumericParam(seal.effectParams, 'bonusDamagePercent', 0);
    }
  }
  rawPower *= 1 + onHitBonusPct;

  const elementMult = computeElementMultiplier(spell.element, monsterDef);

  // Elemental Combo check (100% data-driven from SpellDef.elementalCombo)
  let comboMult = 1.0;
  let comboName: string | undefined;
  let consumedStatus: StatusEffectId | undefined;

  if (spell.elementalCombo && hasStatus(ctx, monster.statuses, spell.elementalCombo.requiresStatus)) {
    comboMult = spell.elementalCombo.bonusDamageMultiplier;
    comboName = spell.elementalCombo.comboName;
    consumedStatus = spell.elementalCombo.requiresStatus;
    removeStatus(ctx, monster.statuses, consumedStatus);

    if (spell.elementalCombo.bonusStatus) {
      const bonusPotency =
        spell.elementalCombo.bonusStatus === 'burning' || spell.elementalCombo.bonusStatus === 'cursed'
          ? computeDotPotency(rawPower)
          : 0;
      applyStatus(ctx,
        monster.statuses,
        monster.id,
        spell.elementalCombo.bonusStatus,
        spell.elementalCombo.bonusStatusDurationMs ?? 1500,
        bonusPotency,
        sourceId,
      );
    }
  }

  const shockedMult = hasStatus(ctx, monster.statuses, 'shocked') ? 1.15 : 1.0;
  const isCrit = ctx.rng.next() < ctx.derivedStats.critChance;
  const critMult = isCrit ? ctx.derivedStats.critMultiplier : 1.0;

  let effectiveDef = monsterDef?.magicDefense ?? 0;
  if (hasStatus(ctx, monster.statuses, 'cursed')) {
    effectiveDef *= 0.8;
  }

  const finalDamage = applyDefenseMitigation(
    rawPower * elementMult * comboMult * shockedMult * critMult,
    effectiveDef,
  );

  applyDamageToMonster(ctx, monster, finalDamage, spell.element, sourceId, isCrit, comboName);

  // Apply spell status effect if target survived
  if (monster.hp > 0 && spell.appliesStatus && spell.appliesStatus.id !== consumedStatus) {
    const chance = clamp(
      spell.appliesStatus.chance + ctx.derivedStats.statusBonusChance,
      0,
      1,
    );
    if (ctx.rng.next() < chance) {
      const dotPotency = computeDotPotency(rawPower);
      applyStatus(ctx,
        monster.statuses,
        monster.id,
        spell.appliesStatus.id,
        spell.appliesStatus.durationMs,
        dotPotency,
        sourceId,
      );
      if (spell.appliesStatus.id === 'taunted') {
        monster.aggroTargetId = sourceId;
      }
    }
  }

  // Offensive life-drain / siphon spells heal the caster proportionally to damage dealt
  if (spell.healRatio > 0 && spell.targetMode !== 'command' && isHostileSpell(spell) && finalDamage > 0) {
    const drainHeal = Math.max(1, Math.round(finalDamage * spell.healRatio));
    healPlayer(ctx, drainHeal);
  }

  // Event-driven Seals: onHit sustain & extra status procs
  triggerOnHitSeals(ctx, monster, finalDamage);
}

export function applyDamageToMonster(
  ctx: EngineState,
  monster: MonsterStateInternal,
  amount: number,
  element: ElementType,
  sourceId: string,
  isCrit: boolean,
  comboName?: string,
): void {
  if (monster.hp <= 0) return;

  const actual = Math.max(1, Math.round(amount));
  monster.hp = Math.max(0, monster.hp - actual);
  monster.hitTimerMs = 180;
  ctx.player.lastCombatMs = ctx.serverTimeMs;

  if (!hasStatus(ctx, monster.statuses, 'taunted')) {
    monster.aggroTargetId = sourceId;
  }

  ctx.lastTickEvents.push({
    type: 'damage',
    targetId: monster.id,
    sourceId,
    amount: actual,
    element,
    isCrit,
    ...(comboName ? { comboName } : {}),
    position: cloneVec2(monster.position),
  });

  if (monster.hp <= 0) {
    handleMonsterDeath(ctx, monster);
  }
}

export function handleMonsterDeath(ctx: EngineState, monster: MonsterStateInternal): void {
  monster.animState = 'ko';
  monster.velocity = { x: 0, y: 0 };
  monster.koDespawnMs = MONSTER_KO_DESPAWN_MS;
  monster.statuses = [];
  cancelMonsterTelegraph(ctx, monster);

  const def = ctx.monstersById.get(monster.defId);
  if (!def) return;

  // Award XP
  awardPlayerXp(ctx, def.xpBase, def.xpJob);

  // Roll drops (items)
  const luckDropBonus = Math.min(0.15, ctx.derivedStats.effectiveStats.sor * 0.002);
  for (const drop of def.drops) {
    const chance = clamp(drop.chance + luckDropBonus, 0, 1);
    if (ctx.rng.next() < chance) {
      const qty = ctx.rng.nextInt(drop.minQty, drop.maxQty);
      addInventoryItem(ctx, drop.itemId, qty);
      ctx.lastTickEvents.push({
        type: 'loot_gained',
        itemId: drop.itemId,
        qty,
        isSeal: false,
      });
    }
  }

  // Roll Seal drop
  if (ctx.sealsById.has(def.sealId) && ctx.rng.next() < clamp(def.sealDropChance + luckDropBonus * 0.25, 0, 1)) {
    ctx.player.sealsOwned.push(def.sealId);
    ctx.lastTickEvents.push({
      type: 'loot_gained',
      itemId: def.sealId,
      qty: 1,
      isSeal: true,
    });
    const seal = ctx.sealsById.get(def.sealId);
    emitLog(ctx, `Selo raro obtido: ${seal?.name ?? def.sealId}!`);
  }

  // Schedule zone respawn
  const map = getCurrentMap(ctx);
  const zone = map.spawnZones.find((z) => z.id === monster.spawnZoneId);
  if (zone) {
    ctx.pendingRespawns.push({
      spawnZoneId: zone.id,
      monsterId: zone.monsterId,
      remainingMs: zone.respawnMs,
    });
  }
}

export function awardPlayerXp(ctx: EngineState, xpBaseGain: number, xpJobGain: number): void {
  ctx.player.xpBase += xpBaseGain;
  ctx.player.xpJob += xpJobGain;

  let leveled = false;
  while (ctx.player.xpBase >= xpForBaseLevel(ctx.player.baseLevel)) {
    ctx.player.xpBase -= xpForBaseLevel(ctx.player.baseLevel);
    ctx.player.baseLevel += 1;
    ctx.player.statPointsAvailable += 5;
    leveled = true;
  }

  while (ctx.player.xpJob >= xpForJobLevel(ctx.player.jobLevel)) {
    ctx.player.xpJob -= xpForJobLevel(ctx.player.jobLevel);
    ctx.player.jobLevel += 1;
    leveled = true;
  }

  if (leveled) {
    ctx.derivedStats = recomputePlayerDerivedStats(ctx, false);
    ctx.player.hp = ctx.player.maxHp;
    ctx.player.mana = ctx.player.maxMana;
    ctx.lastTickEvents.push({
      type: 'level_up',
      entityId: ctx.player.id,
      baseLevel: ctx.player.baseLevel,
      jobLevel: ctx.player.jobLevel,
    });
    emitLog(ctx,
      `Subiu de nível! Base Nv.${ctx.player.baseLevel} / Disciplina Nv.${ctx.player.jobLevel}.`,
    );
  }
}

export function applyDamageToPlayer(
  ctx: EngineState,
  rawAmount: number,
  element: ElementType,
  sourceMonster: MonsterStateInternal | undefined,
  appliesStatus?: StatusEffectId,
): void {
  if (ctx.player.animState === 'ko') return;

  const mitigated = applyDefenseMitigation(rawAmount, ctx.derivedStats.magicDefense);
  let remaining = mitigated;
  let absorbed = 0;

  if (ctx.player.shield > 0) {
    absorbed = Math.min(ctx.player.shield, remaining);
    ctx.player.shield = Math.max(0, ctx.player.shield - absorbed);
    remaining = Math.max(0, remaining - absorbed);

    if (absorbed > 0 && ctx.player.reflectPercent > 0 && sourceMonster && sourceMonster.hp > 0) {
      const reflected = Math.max(1, Math.round(absorbed * ctx.player.reflectPercent));
      applyDamageToMonster(ctx, sourceMonster, reflected, 'light', ctx.player.id, false);
    }

    if (absorbed > 0) {
      triggerOnBlockSeals(ctx, sourceMonster);
    }

    if (ctx.player.shield <= 0) {
      ctx.player.reflectPercent = 0;
      removeStatus(ctx, ctx.player.statuses, 'shielded');
    }
  }

  ctx.player.hp = Math.max(0, ctx.player.hp - remaining);
  ctx.player.lastCombatMs = ctx.serverTimeMs;
  if (remaining > 0) {
    ctx.player.hitTimerMs = 180;
  }

  ctx.lastTickEvents.push({
    type: 'damage',
    targetId: ctx.player.id,
    sourceId: sourceMonster?.id ?? 'environment',
    amount: remaining,
    element,
    isCrit: false,
    position: cloneVec2(ctx.player.position),
  });

  if (appliesStatus && ctx.player.hp > 0 && remaining > 0) {
    applyStatus(ctx,
      ctx.player.statuses,
      ctx.player.id,
      appliesStatus,
      2500,
      Math.max(3, Math.round(rawAmount * 0.15)),
      sourceMonster?.id ?? 'environment',
    );
  }

  if (ctx.player.hp <= 0) {
    ctx.player.animState = 'ko';
    ctx.player.activeCast = null;
    ctx.player.moveVector = { x: 0, y: 0 };
    ctx.player.moveTarget = null;
    ctx.player.velocity = { x: 0, y: 0 };
    ctx.player.shield = 0;
    ctx.player.reflectPercent = 0;
    ctx.player.koRespawnMs = PLAYER_KO_RESPAWN_MS;
    emitLog(ctx, 'Você foi derrotado! Retornando ao santuário...');
  }
}

export function applyDamageToSummon(
  ctx: EngineState,
  summon: SummonStateInternal,
  rawAmount: number,
  element: ElementType,
  sourceId: string,
): void {
  if (summon.hp <= 0) return;

  const dmg = Math.max(1, Math.round(rawAmount));
  summon.hp = Math.max(0, summon.hp - dmg);
  summon.hitTimerMs = 160;

  ctx.lastTickEvents.push({
    type: 'damage',
    targetId: summon.id,
    sourceId,
    amount: dmg,
    element,
    isCrit: false,
    position: cloneVec2(summon.position),
  });

  if (summon.hp <= 0) {
    ctx.summons.delete(summon.id);
    emitLog(ctx, `${summon.name} foi dissipado.`);
  }
}

export function triggerOnCastSeals(ctx: EngineState, spell: SpellDef): void {
  for (const seal of ctx.derivedStats.socketedSeals) {
    if (seal.trigger !== 'onCast') continue;

    const manaRefundPct = getNumericParam(seal.effectParams, 'manaRefundPercent', 0);
    if (manaRefundPct > 0 && spell.manaCost > 0) {
      ctx.player.mana = Math.min(
        ctx.player.maxMana,
        ctx.player.mana + Math.round(spell.manaCost * manaRefundPct),
      );
    }

    const bonusShield = getNumericParam(seal.effectParams, 'bonusShield', 0);
    if (bonusShield > 0) {
      ctx.player.shield += bonusShield;
      applyStatus(ctx, ctx.player.statuses, ctx.player.id, 'shielded', 5000, 0, ctx.player.id);
    }

    const healSelf = getNumericParam(seal.effectParams, 'healSelf', 0);
    if (healSelf > 0) {
      healPlayer(ctx, healSelf);
    }
  }
}

export function triggerOnHitSeals(ctx: EngineState, monster: MonsterStateInternal, damageDealt: number): void {
  for (const seal of ctx.derivedStats.socketedSeals) {
    if (seal.trigger !== 'onHit') continue;

    const lifesteal = getNumericParam(seal.effectParams, 'lifestealPercent', 0);
    if (lifesteal > 0) {
      healPlayer(ctx, Math.max(1, Math.round(damageDealt * lifesteal)));
    }

    const manaOnHit = getNumericParam(seal.effectParams, 'manaOnHit', 0);
    if (manaOnHit > 0) {
      ctx.player.mana = Math.min(ctx.player.maxMana, ctx.player.mana + manaOnHit);
    }

    const extraStatus = getStringParam(seal.effectParams, 'applyStatus');
    if (extraStatus && VALID_STATUS_IDS.has(extraStatus) && monster.hp > 0) {
      const chance = getNumericParam(seal.effectParams, 'chance', 0.25);
      const durationMs = getNumericParam(seal.effectParams, 'durationMs', 3000);
      if (ctx.rng.next() < chance) {
        applyStatus(ctx,
          monster.statuses,
          monster.id,
          extraStatus as StatusEffectId,
          durationMs,
          Math.max(4, Math.round(damageDealt * 0.15)),
          ctx.player.id,
        );
      }
    }
  }
}

export function triggerOnBlockSeals(ctx: EngineState, attacker: MonsterStateInternal | undefined): void {
  for (const seal of ctx.derivedStats.socketedSeals) {
    if (seal.trigger !== 'onBlock') continue;

    const manaRestore = getNumericParam(seal.effectParams, 'manaRestore', 0);
    if (manaRestore > 0) {
      ctx.player.mana = Math.min(ctx.player.maxMana, ctx.player.mana + manaRestore);
    }

    const healAmount = getNumericParam(seal.effectParams, 'healAmount', 0);
    if (healAmount > 0) {
      healPlayer(ctx, healAmount);
    }

    const counterDamage = getNumericParam(seal.effectParams, 'counterDamage', 0);
    if (counterDamage > 0 && attacker && attacker.hp > 0) {
      applyDamageToMonster(ctx, attacker, counterDamage, 'light', ctx.player.id, false);
    }
  }
}
