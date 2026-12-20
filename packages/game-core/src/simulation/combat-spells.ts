import { SIMULATION_TICK_MS, type SpellDef, type Vec2 } from '@feporag/shared';
import { computeDotPotency, computeEffectiveCastTimeMs, computeHealAmount, computeShieldAmount, computeSpellRawPower, getNumericParam, isFriendlySupportSpell, isHostileSpell } from './formulas.js';
import { clamp, cloneVec2, directionFromDelta, distanceVec2, resolveSafePosition } from './math.js';
import { PLAYER_RADIUS, MONSTER_RADIUS, SUMMON_RADIUS, MAX_ACTIVE_SUMMONS, HOSTILE_STATUSES, type EngineState, emitLog, nextEntityId, applyStatus, hasStatus, healPlayer, healSummon, canPlayerCastSpell, findNearestAliveMonster } from './engine-context.js';
import { getCurrentMap } from './world-maps.js';
import { applyPlayerSpellHitToMonster, triggerOnCastSeals } from './combat-damage.js';

export function handleCastSpell(
  ctx: EngineState,
  spellId: string,
  targetEntityId?: string,
  targetPos?: Vec2,
): void {
  if (ctx.player.animState === 'ko' || hasStatus(ctx, ctx.player.statuses, 'stunned')) {
    return;
  }

  const spell = ctx.spellsById.get(spellId);
  if (!spell) {
    emitLog(ctx, `Feitiço desconhecido: ${spellId}.`);
    return;
  }

  if (!canPlayerCastSpell(ctx, spell)) {
    emitLog(ctx, `Sua disciplina atual não domina "${spell.name}".`);
    return;
  }

  if (ctx.player.activeCast) {
    emitLog(ctx, 'Você já está conjurando um feitiço.');
    return;
  }

  const cdRem = ctx.player.cooldownsRemainingMs.get(spell.id) ?? 0;
  if (cdRem > 0) {
    emitLog(ctx, `${spell.name} ainda está em recarga.`);
    return;
  }

  if (ctx.player.mana < spell.manaCost) {
    emitLog(ctx, `Mana insuficiente para conjurar ${spell.name}.`);
    return;
  }

  // Resolve target & validate range
  let resolvedTargetId = targetEntityId;
  let resolvedPos = targetPos ? cloneVec2(targetPos) : undefined;

  if (spell.targetMode === 'single_target') {
    if (isFriendlySupportSpell(spell)) {
      const targetSummon = resolvedTargetId ? ctx.summons.get(resolvedTargetId) : undefined;
      if (
        targetSummon &&
        targetSummon.hp > 0 &&
        (spell.range <= 0 || distanceVec2(ctx.player.position, targetSummon.position) <= spell.range + SUMMON_RADIUS)
      ) {
        resolvedTargetId = targetSummon.id;
        resolvedPos = cloneVec2(targetSummon.position);
      } else {
        resolvedTargetId = ctx.player.id;
        resolvedPos = cloneVec2(ctx.player.position);
      }
    } else {
      const targetMonster =
        (resolvedTargetId ? ctx.monsters.get(resolvedTargetId) : undefined) ??
        findNearestAliveMonster(ctx, ctx.player.position, spell.range);
      if (!targetMonster || targetMonster.hp <= 0) {
        emitLog(ctx, `Nenhum alvo válido ao alcance de ${spell.name}.`);
        return;
      }
      const dist = distanceVec2(ctx.player.position, targetMonster.position);
      if (dist > spell.range + MONSTER_RADIUS) {
        emitLog(ctx, `Alvo fora do alcance de ${spell.name}.`);
        return;
      }
      resolvedTargetId = targetMonster.id;
      resolvedPos = cloneVec2(targetMonster.position);
    }
  } else if (spell.targetMode === 'ground_aoe') {
    if (!resolvedPos) {
      const targetMonster =
        (resolvedTargetId ? ctx.monsters.get(resolvedTargetId) : undefined) ??
        findNearestAliveMonster(ctx, ctx.player.position, spell.range);
      resolvedPos = targetMonster
        ? cloneVec2(targetMonster.position)
        : cloneVec2(ctx.player.position);
    }
    const dist = distanceVec2(ctx.player.position, resolvedPos);
    if (spell.range > 0 && dist > spell.range) {
      const ratio = spell.range / dist;
      resolvedPos = {
        x: ctx.player.position.x + (resolvedPos.x - ctx.player.position.x) * ratio,
        y: ctx.player.position.y + (resolvedPos.y - ctx.player.position.y) * ratio,
      };
    }
  } else if (spell.targetMode === 'command') {
    if (ctx.summons.size === 0) {
      emitLog(ctx, 'Nenhum familiar ativo para receber o comando.');
      return;
    }
    const targetMonster =
      (resolvedTargetId ? ctx.monsters.get(resolvedTargetId) : undefined) ??
      findNearestAliveMonster(ctx, resolvedPos ?? ctx.player.position, Math.max(spell.range, 8));
    resolvedTargetId = targetMonster?.id;
    resolvedPos = targetMonster
      ? cloneVec2(targetMonster.position)
      : cloneVec2(resolvedPos ?? ctx.player.position);
  } else {
    resolvedPos = cloneVec2(resolvedPos ?? ctx.player.position);
  }

  // Face cast target
  if (resolvedPos) {
    ctx.player.facing = directionFromDelta(
      resolvedPos.x - ctx.player.position.x,
      resolvedPos.y - ctx.player.position.y,
      ctx.player.facing,
    );
  }

  const effectiveCastMs = computeEffectiveCastTimeMs(
    spell.castTimeMs,
    ctx.derivedStats.castSpeedReduction,
  );

  if (effectiveCastMs <= 0) {
    resolvePlayerSpell(ctx, spell, resolvedTargetId, resolvedPos);
    return;
  }

  // Begin timed cast: halt voluntary walking
  ctx.player.moveVector = { x: 0, y: 0 };
  ctx.player.moveTarget = null;
  ctx.player.velocity = { x: 0, y: 0 };
  ctx.player.animState = 'cast';
  ctx.player.activeCast = {
    spellId: spell.id,
    spellName: spell.name,
    element: spell.element,
    totalMs: effectiveCastMs,
    elapsedMs: 0,
    targetEntityId: resolvedTargetId,
    targetPos: resolvedPos,
    radius: spell.radius,
  };
}

export function resolvePlayerSpell(
  ctx: EngineState,
  spell: SpellDef,
  targetEntityId?: string,
  targetPos?: Vec2,
): void {
  if (ctx.player.mana < spell.manaCost) {
    emitLog(ctx, `Mana insuficiente para finalizar ${spell.name}.`);
    return;
  }

  ctx.player.mana = Math.max(0, ctx.player.mana - spell.manaCost);
  if (spell.cooldownMs > 0) {
    ctx.player.cooldownsRemainingMs.set(spell.id, spell.cooldownMs);
  }
  ctx.player.lastCombatMs = ctx.serverTimeMs;

  // Event-driven Seals: onCast triggers
  triggerOnCastSeals(ctx, spell);

  const castCenter = targetPos ? cloneVec2(targetPos) : cloneVec2(ctx.player.position);

  switch (spell.targetMode) {
    case 'single_target': {
      if (isFriendlySupportSpell(spell)) {
        if (spell.healRatio > 0) {
          const healAmt = computeHealAmount(spell, ctx.derivedStats.effectiveStats);
          const targetSummon =
            targetEntityId && targetEntityId !== ctx.player.id
              ? ctx.summons.get(targetEntityId)
              : undefined;
          if (targetSummon && targetSummon.hp > 0) {
            healSummon(ctx, targetSummon, healAmt);
          } else {
            healPlayer(ctx, healAmt);
          }
        }
        if (spell.shieldRatio > 0) {
          const shieldAmount = computeShieldAmount(spell, ctx.derivedStats.effectiveStats);
          const shieldDur = spell.durationMs > 0 ? spell.durationMs : 6000;
          ctx.player.shield = Math.max(ctx.player.shield, shieldAmount);
          ctx.player.reflectPercent = Math.max(ctx.player.reflectPercent, spell.reflectPercent);
          applyStatus(ctx, ctx.player.statuses, ctx.player.id, 'shielded', shieldDur, 0, ctx.player.id);
        }
        if (spell.appliesStatus && !HOSTILE_STATUSES.has(spell.appliesStatus.id)) {
          applyStatus(
            ctx,
            ctx.player.statuses,
            ctx.player.id,
            spell.appliesStatus.id,
            spell.appliesStatus.durationMs,
            0,
            ctx.player.id,
          );
        }
      } else {
        const target = targetEntityId ? ctx.monsters.get(targetEntityId) : undefined;
        if (target && target.hp > 0) {
          applyPlayerSpellHitToMonster(ctx, spell, target);
        }
      }
      break;
    }

    case 'ground_aoe': {
      const radius = Math.max(0.5, spell.radius);
      if (spell.durationMs > 0) {
        const zoneId = nextEntityId(ctx, 'zone');
        ctx.groundZones.set(zoneId, {
          id: zoneId,
          sourceEntityId: ctx.player.id,
          spellId: spell.id,
          element: spell.element,
          hostile: false,
          position: castCenter,
          radius,
          remainingMs: spell.durationMs,
          tickIntervalMs: spell.tickIntervalMs,
          nextTickMs: spell.tickIntervalMs,
          isTelegraph: false,
        });
        // Pulse immediately on cast completion so player gets instant impact feedback
        pulseFriendlyGroundZone(ctx, spell, castCenter, radius);
      } else {
        pulseFriendlyGroundZone(ctx, spell, castCenter, radius);
        // Short visual impact zone for HD-2D renderer
        const visualId = nextEntityId(ctx, 'zone');
        ctx.groundZones.set(visualId, {
          id: visualId,
          sourceEntityId: ctx.player.id,
          spellId: spell.id,
          element: spell.element,
          hostile: false,
          position: castCenter,
          radius,
          remainingMs: 350,
          tickIntervalMs: 0,
          nextTickMs: 0,
          isTelegraph: false,
        });
      }
      break;
    }

    case 'self_aura': {
      resolveSelfAuraSpell(ctx, spell);
      break;
    }

    case 'summon': {
      resolveSummonSpell(ctx, spell, castCenter);
      break;
    }

    case 'command': {
      resolveCommandSpell(ctx, spell, targetEntityId);
      break;
    }
  }
}

export function resolveSelfAuraSpell(ctx: EngineState, spell: SpellDef): void {
  const auraDuration = spell.durationMs > 0 ? spell.durationMs : 8000;

  if (spell.shieldRatio > 0) {
    const shieldAmount = computeShieldAmount(spell, ctx.derivedStats.effectiveStats);
    ctx.player.shield = Math.max(ctx.player.shield, shieldAmount);
    ctx.player.reflectPercent = Math.max(ctx.player.reflectPercent, spell.reflectPercent);
    applyStatus(ctx, ctx.player.statuses, ctx.player.id, 'shielded', auraDuration, 0, ctx.player.id);
  }

  if (spell.healRatio > 0 && spell.element !== 'shadow') {
    const healAmt = computeHealAmount(spell, ctx.derivedStats.effectiveStats);
    healPlayer(ctx, healAmt);
    if (spell.radius > 0) {
      for (const summon of ctx.summons.values()) {
        if (distanceVec2(ctx.player.position, summon.position) <= spell.radius + SUMMON_RADIUS) {
          healSummon(ctx, summon, healAmt);
        }
      }
    }
  }

  // Protective dome / persistent aura zone on ground
  if (
    spell.radius > 0 &&
    spell.durationMs > 0 &&
    (spell.shieldRatio > 0 || spell.healRatio > 0 || spell.tickIntervalMs > 0)
  ) {
    const zoneId = nextEntityId(ctx, 'zone');
    ctx.groundZones.set(zoneId, {
      id: zoneId,
      sourceEntityId: ctx.player.id,
      spellId: spell.id,
      element: spell.element,
      hostile: false,
      position: cloneVec2(ctx.player.position),
      radius: spell.radius,
      remainingMs: spell.durationMs,
      tickIntervalMs: spell.tickIntervalMs,
      nextTickMs: spell.tickIntervalMs,
      isTelegraph: false,
    });
  }

  // Hostile radial aura effects (taunt, shockwave, curse nova, drain nova, offensive nova)
  if (spell.radius > 0) {
    const hasHostileStatus =
      spell.appliesStatus !== undefined && HOSTILE_STATUSES.has(spell.appliesStatus.id);
    const isOffensiveDamage =
      isHostileSpell(spell) && (spell.basePower > 0 || spell.scalingRatio > 0);

    if (hasHostileStatus || isOffensiveDamage) {
      const rawPower = computeSpellRawPower(
        spell,
        ctx.derivedStats.effectiveStats,
        ctx.derivedStats.magicPower,
      );
      for (const monster of ctx.monsters.values()) {
        if (monster.hp <= 0) continue;
        if (distanceVec2(ctx.player.position, monster.position) > spell.radius + MONSTER_RADIUS) {
          continue;
        }

        if (isOffensiveDamage) {
          applyPlayerSpellHitToMonster(ctx, spell, monster);
        } else if (spell.appliesStatus && hasHostileStatus) {
          const chance = clamp(
            spell.appliesStatus.chance + ctx.derivedStats.statusBonusChance,
            0,
            1,
          );
          if (ctx.rng.next() < chance) {
            const potency =
              spell.appliesStatus.id === 'burning' || spell.appliesStatus.id === 'cursed'
                ? computeDotPotency(rawPower)
                : 0;
            applyStatus(ctx,
              monster.statuses,
              monster.id,
              spell.appliesStatus.id,
              spell.appliesStatus.durationMs,
              potency,
              ctx.player.id,
            );
            if (spell.appliesStatus.id === 'taunted') {
              monster.aggroTargetId = ctx.player.id;
            }
          }
        }
      }
    }
  }

  // Self buff status (e.g., sanctuary)
  if (spell.appliesStatus && !HOSTILE_STATUSES.has(spell.appliesStatus.id)) {
    applyStatus(ctx,
      ctx.player.statuses,
      ctx.player.id,
      spell.appliesStatus.id,
      spell.appliesStatus.durationMs,
      0,
      ctx.player.id,
    );
  }
}

export function resolveSummonSpell(ctx: EngineState, spell: SpellDef, castCenter: Vec2): void {
  const spec = spell.summonSpec;
  if (!spec) return;

  // Replace existing summon of same archetype so summons stay clean and bounded
  for (const [id, existing] of ctx.summons.entries()) {
    if (existing.defId === spec.summonId) {
      ctx.summons.delete(id);
    }
  }

  if (ctx.summons.size >= MAX_ACTIVE_SUMMONS) {
    const oldestKey = ctx.summons.keys().next().value;
    if (oldestKey) ctx.summons.delete(oldestKey);
  }

  const stats = ctx.derivedStats.effectiveStats;
  let maxHp = Math.round(spec.maxHpBase + stats.vig * 8 + stats.int * 4);
  let attackPower =
    spec.attackPowerBase + stats[spell.scalingStat] * spell.scalingRatio + ctx.derivedStats.magicPower * 0.4;

  // Event-driven Seals: onSummon triggers
  for (const seal of ctx.derivedStats.socketedSeals) {
    if (seal.trigger !== 'onSummon') continue;
    const hpPct = getNumericParam(seal.effectParams, 'bonusHpPercent', 0);
    const atkPct = getNumericParam(seal.effectParams, 'bonusAttackPercent', 0);
    if (hpPct > 0) maxHp = Math.round(maxHp * (1 + hpPct));
    if (atkPct > 0) attackPower *= 1 + atkPct;
  }

  const map = getCurrentMap(ctx);
  const desired =
    distanceVec2(castCenter, ctx.player.position) > 0.4
      ? castCenter
      : { x: ctx.player.position.x + 1.2, y: ctx.player.position.y + 0.5 };
  const spawnPos = resolveSafePosition(desired, SUMMON_RADIUS, map, ctx.currentMapBounds);

  const summonId = nextEntityId(ctx, 'summon');
  ctx.summons.set(summonId, {
    id: summonId,
    defId: spec.summonId,
    name: spec.name,
    ownerId: ctx.player.id,
    role: spec.role,
    element: spell.element,
    position: spawnPos,
    velocity: { x: 0, y: 0 },
    facing: ctx.player.facing,
    animState: 'idle',
    hp: maxHp,
    maxHp,
    attackPower: Math.max(1, Math.round(attackPower)),
    attackRange: spec.attackRange,
    attackIntervalMs: spec.attackIntervalMs,
    attackCooldownMs: 200,
    remainingMs: spec.durationMs,
    commandTargetId: null,
    statuses: [],
    hitTimerMs: 0,
    castAnimMs: 0,
  });

  emitLog(ctx, `${spec.name} foi invocado!`);
}

export function resolveCommandSpell(ctx: EngineState, spell: SpellDef, targetEntityId?: string): void {
  const targetMonster = targetEntityId ? ctx.monsters.get(targetEntityId) : undefined;
  const activeTarget = targetMonster && targetMonster.hp > 0 ? targetMonster : undefined;

  for (const summon of ctx.summons.values()) {
    if (activeTarget) {
      summon.commandTargetId = activeTarget.id;
    }

    if (spell.healRatio > 0) {
      const healAmt = computeHealAmount(spell, ctx.derivedStats.effectiveStats);
      healSummon(ctx, summon, healAmt);
    }

    if (activeTarget && spell.basePower > 0) {
      summon.castAnimMs = 250;
      summon.facing = directionFromDelta(
        activeTarget.position.x - summon.position.x,
        activeTarget.position.y - summon.position.y,
        summon.facing,
      );
      applyPlayerSpellHitToMonster(ctx, spell, activeTarget, summon.id);
    }
  }
}

export function pulseFriendlyGroundZone(ctx: EngineState, spell: SpellDef, center: Vec2, radius: number): void {
  const playerInZone = distanceVec2(center, ctx.player.position) <= radius + PLAYER_RADIUS;

  if (spell.element !== 'shadow') {
    if (spell.healRatio > 0) {
      const healAmt = computeHealAmount(spell, ctx.derivedStats.effectiveStats);
      if (playerInZone) {
        healPlayer(ctx, healAmt);
      }
      for (const summon of ctx.summons.values()) {
        if (distanceVec2(center, summon.position) <= radius + SUMMON_RADIUS) {
          healSummon(ctx, summon, healAmt);
        }
      }
    }

    if (spell.shieldRatio > 0 && playerInZone) {
      const shieldAmount = computeShieldAmount(spell, ctx.derivedStats.effectiveStats);
      const shieldDur = spell.durationMs > 0 ? spell.durationMs : 6000;
      ctx.player.shield = Math.max(ctx.player.shield, shieldAmount);
      ctx.player.reflectPercent = Math.max(ctx.player.reflectPercent, spell.reflectPercent);
      applyStatus(ctx, ctx.player.statuses, ctx.player.id, 'shielded', shieldDur, 0, ctx.player.id);
    }

    if (spell.appliesStatus && !HOSTILE_STATUSES.has(spell.appliesStatus.id) && playerInZone) {
      applyStatus(
        ctx,
        ctx.player.statuses,
        ctx.player.id,
        spell.appliesStatus.id,
        spell.appliesStatus.durationMs,
        0,
        ctx.player.id,
      );
    }
  }

  if (isHostileSpell(spell)) {
    for (const monster of ctx.monsters.values()) {
      if (monster.hp <= 0) continue;
      if (distanceVec2(center, monster.position) <= radius + MONSTER_RADIUS) {
        applyPlayerSpellHitToMonster(ctx, spell, monster);
      }
    }
  }
}

export function tickGroundZones(ctx: EngineState): void {
  for (const [zoneId, zone] of ctx.groundZones.entries()) {
    zone.remainingMs -= SIMULATION_TICK_MS;

    if (!zone.isTelegraph && zone.tickIntervalMs > 0 && zone.remainingMs > 0) {
      zone.nextTickMs -= SIMULATION_TICK_MS;
      if (zone.nextTickMs <= 0) {
        zone.nextTickMs += zone.tickIntervalMs;
        const spell = ctx.spellsById.get(zone.spellId);
        if (spell && !zone.hostile) {
          pulseFriendlyGroundZone(ctx, spell, zone.position, zone.radius);
        }
      }
    }

    if (zone.remainingMs <= 0) {
      ctx.groundZones.delete(zoneId);
    }
  }
}
