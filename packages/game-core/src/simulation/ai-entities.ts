import { SIMULATION_TICK_MS, type ElementType, type MapDef, type MonsterDef, type Vec2 } from '@feporag/shared';
import { applyDefenseMitigation, computeElementMultiplier } from './formulas.js';
import { cloneVec2, directionFromDelta, distanceVec2, moveWithCollision, resolveSafePosition } from './math.js';
import type { MonsterStateInternal } from './types.js';
import { PLAYER_RADIUS, MONSTER_RADIUS, SUMMON_RADIUS, SUMMON_MOVE_SPEED, type EngineState, emitLog, applyStatus, hasStatus, tickStatusList, healPlayer, findNearestAliveMonster } from './engine-context.js';
import { getCurrentMap } from './world-maps.js';
import { applyDamageToMonster, applyDamageToPlayer, applyDamageToSummon } from './combat-damage.js';

export function tickSummons(ctx: EngineState): void {
  const map = getCurrentMap(ctx);
  const dtSec = SIMULATION_TICK_MS / 1000;

  for (const [id, summon] of ctx.summons.entries()) {
    summon.remainingMs -= SIMULATION_TICK_MS;
    if (summon.remainingMs <= 0 || summon.hp <= 0) {
      ctx.summons.delete(id);
      emitLog(ctx, `${summon.name} retornou ao éter.`);
      continue;
    }

    if (summon.attackCooldownMs > 0) {
      summon.attackCooldownMs = Math.max(0, summon.attackCooldownMs - SIMULATION_TICK_MS);
    }
    if (summon.hitTimerMs > 0) {
      summon.hitTimerMs = Math.max(0, summon.hitTimerMs - SIMULATION_TICK_MS);
    }
    if (summon.castAnimMs > 0) {
      summon.castAnimMs = Math.max(0, summon.castAnimMs - SIMULATION_TICK_MS);
    }

    tickStatusList(ctx, summon.statuses, () => {});
    if (hasStatus(ctx, summon.statuses, 'stunned')) {
      summon.velocity = { x: 0, y: 0 };
      summon.animState = 'hit';
      continue;
    }

    // Support summon heals wounded owner when ready
    if (
      summon.role === 'support' &&
      summon.attackCooldownMs <= 0 &&
      ctx.player.animState !== 'ko' &&
      ctx.player.hp < ctx.player.maxHp * 0.85
    ) {
      healPlayer(ctx, Math.max(8, Math.round(summon.attackPower * 0.9)));
      summon.attackCooldownMs = summon.attackIntervalMs;
      summon.castAnimMs = 250;
      summon.animState = 'cast';
      continue;
    }

    // Acquire combat target
    let target = summon.commandTargetId ? ctx.monsters.get(summon.commandTargetId) : undefined;
    if (!target || target.hp <= 0) {
      summon.commandTargetId = null;
      target = findNearestAliveMonster(ctx, summon.position, 10);
    }

    if (target) {
      const dist = distanceVec2(summon.position, target.position);
      if (dist > summon.attackRange) {
        const step = SUMMON_MOVE_SPEED * dtSec;
        const dx = ((target.position.x - summon.position.x) / dist) * Math.min(step, dist);
        const dy = ((target.position.y - summon.position.y) / dist) * Math.min(step, dist);
        const nextPos = moveWithCollision(
          summon.position,
          dx,
          dy,
          SUMMON_RADIUS,
          map,
          ctx.currentMapBounds,
        );
        summon.facing = directionFromDelta(dx, dy, summon.facing);
        summon.velocity = {
          x: (nextPos.x - summon.position.x) / dtSec,
          y: (nextPos.y - summon.position.y) / dtSec,
        };
        summon.position = nextPos;
        summon.animState = 'walk';
      } else {
        summon.velocity = { x: 0, y: 0 };
        summon.facing = directionFromDelta(
          target.position.x - summon.position.x,
          target.position.y - summon.position.y,
          summon.facing,
        );

        if (summon.attackCooldownMs <= 0) {
          const targetDef = ctx.monstersById.get(target.defId);
          const mult = computeElementMultiplier(summon.element, targetDef);
          let effectiveDef = targetDef?.magicDefense ?? 0;
          if (hasStatus(ctx, target.statuses, 'cursed')) {
            effectiveDef *= 0.8;
          }
          const dmg = applyDefenseMitigation(
            summon.attackPower * mult,
            effectiveDef,
          );
          applyDamageToMonster(ctx, target, dmg, summon.element, summon.id, false);
          if (summon.role === 'tank' && target.hp > 0) {
            applyStatus(ctx, target.statuses, target.id, 'taunted', 3000, 0, summon.id);
            target.aggroTargetId = summon.id;
          }
          summon.attackCooldownMs = summon.attackIntervalMs;
          summon.castAnimMs = 220;
        }

        summon.animState =
          summon.hitTimerMs > 0 ? 'hit' : summon.castAnimMs > 0 ? 'cast' : 'idle';
      }
    } else {
      // Follow owner smoothly
      const distToOwner = distanceVec2(summon.position, ctx.player.position);
      if (distToOwner > 2.2) {
        const step = SUMMON_MOVE_SPEED * dtSec;
        const dx =
          ((ctx.player.position.x - summon.position.x) / distToOwner) *
          Math.min(step, distToOwner - 1.6);
        const dy =
          ((ctx.player.position.y - summon.position.y) / distToOwner) *
          Math.min(step, distToOwner - 1.6);
        const nextPos = moveWithCollision(
          summon.position,
          dx,
          dy,
          SUMMON_RADIUS,
          map,
          ctx.currentMapBounds,
        );
        summon.facing = directionFromDelta(dx, dy, summon.facing);
        summon.velocity = {
          x: (nextPos.x - summon.position.x) / dtSec,
          y: (nextPos.y - summon.position.y) / dtSec,
        };
        summon.position = nextPos;
        summon.animState = 'walk';
      } else {
        summon.velocity = { x: 0, y: 0 };
        summon.animState = summon.castAnimMs > 0 ? 'cast' : 'idle';
      }
    }
  }
}

export function tickMonsters(ctx: EngineState): void {
  const map = getCurrentMap(ctx);
  const dtSec = SIMULATION_TICK_MS / 1000;

  for (const [id, monster] of ctx.monsters.entries()) {
    // Despawn KO monsters after brief death animation
    if (monster.hp <= 0) {
      monster.koDespawnMs -= SIMULATION_TICK_MS;
      if (monster.koDespawnMs <= 0) {
        ctx.monsters.delete(id);
      }
      continue;
    }

    if (monster.attackCooldownMs > 0) {
      monster.attackCooldownMs = Math.max(0, monster.attackCooldownMs - SIMULATION_TICK_MS);
    }
    if (monster.hitTimerMs > 0) {
      monster.hitTimerMs = Math.max(0, monster.hitTimerMs - SIMULATION_TICK_MS);
    }
    for (const [tid, rem] of monster.telegraphCooldowns.entries()) {
      const next = rem - SIMULATION_TICK_MS;
      if (next <= 0) monster.telegraphCooldowns.delete(tid);
      else monster.telegraphCooldowns.set(tid, next);
    }

    // Tick statuses (burning, cursed DoTs)
    const monsterDefForDot = ctx.monstersById.get(monster.defId);
    tickStatusList(ctx, monster.statuses, (status) => {
      if (monster.hp <= 0) return;
      if (status.id === 'burning' || status.id === 'cursed') {
        const elem: ElementType = status.id === 'burning' ? 'fire' : 'shadow';
        const elemMult = computeElementMultiplier(elem, monsterDefForDot);
        let effectiveDef = monsterDefForDot?.magicDefense ?? 0;
        if (hasStatus(ctx, monster.statuses, 'cursed')) {
          effectiveDef *= 0.8;
        }
        const dotDmg = applyDefenseMitigation(Math.max(1, status.potency) * elemMult, effectiveDef);
        applyDamageToMonster(ctx, monster, dotDmg, elem, status.sourceId, false);
      }
    });

    if (monster.hp <= 0) continue;

    if (hasStatus(ctx, monster.statuses, 'stunned')) {
      cancelMonsterTelegraph(ctx, monster);
      monster.velocity = { x: 0, y: 0 };
      monster.animState = 'hit';
      continue;
    }

    const def = ctx.monstersById.get(monster.defId);
    if (!def) continue;

    // Advance active telegraphed ground attack
    if (monster.activeCast && monster.activeCast.isMonsterTelegraph) {
      monster.activeCast.elapsedMs += SIMULATION_TICK_MS;
      monster.velocity = { x: 0, y: 0 };
      monster.animState = 'cast';

      if (monster.activeCast.elapsedMs >= monster.activeCast.totalMs) {
        detonateMonsterTelegraph(ctx, monster, monster.activeCast);
        monster.activeCast = null;
        monster.animState = 'idle';
      }
      continue;
    }

    // Acquire or validate aggro target
    let target = resolveMonsterTarget(ctx, monster, def, map);

    if (target) {
      const dist = distanceVec2(monster.position, target.position);
      const leashDist = Math.max(14, def.aggroRadius * 2.2);

      if (
        !hasStatus(ctx, monster.statuses, 'taunted') &&
        distanceVec2(monster.position, monster.homePosition) > leashDist
      ) {
        monster.aggroTargetId = null;
        target = null;
      } else {
        // Check ready telegraphed attack
        const readyTelegraph = def.telegraphedAttacks.find(
          (t) =>
            (monster.telegraphCooldowns.get(t.id) ?? 0) <= 0 &&
            dist <= Math.max(def.attackRange + 2.5, t.radius + 2.5),
        );

        if (readyTelegraph) {
          startMonsterTelegraph(ctx, monster, readyTelegraph, target.position);
          continue;
        }

        if (dist > def.attackRange) {
          const speed =
            def.moveSpeed * (hasStatus(ctx, monster.statuses, 'slowed') ? 0.6 : 1.0);
          const step = speed * dtSec;
          const dx = ((target.position.x - monster.position.x) / dist) * Math.min(step, dist);
          const dy = ((target.position.y - monster.position.y) / dist) * Math.min(step, dist);
          const nextPos = moveWithCollision(
            monster.position,
            dx,
            dy,
            MONSTER_RADIUS,
            map,
            ctx.currentMapBounds,
          );
          monster.facing = directionFromDelta(dx, dy, monster.facing);
          monster.velocity = {
            x: (nextPos.x - monster.position.x) / dtSec,
            y: (nextPos.y - monster.position.y) / dtSec,
          };
          monster.position = nextPos;
          monster.animState = monster.hitTimerMs > 0 ? 'hit' : 'walk';
        } else {
          monster.velocity = { x: 0, y: 0 };
          monster.facing = directionFromDelta(
            target.position.x - monster.position.x,
            target.position.y - monster.position.y,
            monster.facing,
          );

          if (monster.attackCooldownMs <= 0) {
            if (target.kind === 'player') {
              applyDamageToPlayer(ctx, def.attackPower, def.element, monster);
            } else {
              const summon = ctx.summons.get(target.id);
              if (summon) {
                applyDamageToSummon(ctx, summon, def.attackPower, def.element, monster.id);
              }
            }
            monster.attackCooldownMs = def.attackIntervalMs;
          }
          monster.animState = monster.hitTimerMs > 0 ? 'hit' : 'idle';
        }
        continue;
      }
    }

    // Idle patrol around spawn homePosition
    tickMonsterPatrol(ctx, monster, def, map, dtSec);
  }
}

export function tickMonsterPatrol(
  ctx: EngineState,
  monster: MonsterStateInternal,
  def: MonsterDef,
  map: MapDef,
  dtSec: number,
): void {
  if (!monster.patrolTarget) {
    monster.patrolWaitMs -= SIMULATION_TICK_MS;
    monster.velocity = { x: 0, y: 0 };
    monster.animState = monster.hitTimerMs > 0 ? 'hit' : 'idle';

    if (monster.patrolWaitMs <= 0) {
      const angle = ctx.rng.nextRange(0, Math.PI * 2);
      const radius = ctx.rng.nextRange(0.8, 3.2);
      monster.patrolTarget = resolveSafePosition(
        {
          x: monster.homePosition.x + Math.cos(angle) * radius,
          y: monster.homePosition.y + Math.sin(angle) * radius,
        },
        MONSTER_RADIUS,
        map,
        ctx.currentMapBounds,
      );
    }
    return;
  }

  const dist = distanceVec2(monster.position, monster.patrolTarget);
  const speed = def.moveSpeed * 0.45 * (hasStatus(ctx, monster.statuses, 'slowed') ? 0.6 : 1.0);
  const step = speed * dtSec;

  if (dist <= Math.max(0.15, step)) {
    monster.patrolTarget = null;
    monster.patrolWaitMs = ctx.rng.nextInt(1400, 3200);
    monster.velocity = { x: 0, y: 0 };
    monster.animState = 'idle';
    return;
  }

  const dx = ((monster.patrolTarget.x - monster.position.x) / dist) * step;
  const dy = ((monster.patrolTarget.y - monster.position.y) / dist) * step;
  const nextPos = moveWithCollision(
    monster.position,
    dx,
    dy,
    MONSTER_RADIUS,
    map,
    ctx.currentMapBounds,
  );

  if (distanceVec2(monster.position, nextPos) < 0.005) {
    monster.patrolTarget = null;
    monster.patrolWaitMs = 1200;
    monster.velocity = { x: 0, y: 0 };
    monster.animState = 'idle';
    return;
  }

  monster.facing = directionFromDelta(dx, dy, monster.facing);
  monster.velocity = {
    x: (nextPos.x - monster.position.x) / dtSec,
    y: (nextPos.y - monster.position.y) / dtSec,
  };
  monster.position = nextPos;
  monster.animState = monster.hitTimerMs > 0 ? 'hit' : 'walk';
}

export function startMonsterTelegraph(
  ctx: EngineState,
  monster: MonsterStateInternal,
  telegraph: MonsterDef['telegraphedAttacks'][number],
  targetPos: Vec2,
): void {
  const lockedPos = cloneVec2(targetPos);
  const zoneId = `telegraph-${monster.id}-${telegraph.id}`;

  monster.facing = directionFromDelta(
    lockedPos.x - monster.position.x,
    lockedPos.y - monster.position.y,
    monster.facing,
  );
  monster.velocity = { x: 0, y: 0 };
  monster.animState = 'cast';
  monster.activeCast = {
    spellId: telegraph.id,
    spellName: telegraph.name,
    element: telegraph.element,
    totalMs: telegraph.windupMs,
    elapsedMs: 0,
    targetPos: lockedPos,
    radius: telegraph.radius,
    isMonsterTelegraph: true,
    telegraphId: zoneId,
    telegraphDamage: telegraph.damage,
    telegraphStatus: telegraph.appliesStatus,
  };

  ctx.groundZones.set(zoneId, {
    id: zoneId,
    sourceEntityId: monster.id,
    spellId: telegraph.id,
    element: telegraph.element,
    hostile: true,
    position: lockedPos,
    radius: telegraph.radius,
    remainingMs: telegraph.windupMs,
    tickIntervalMs: 0,
    nextTickMs: 0,
    isTelegraph: true,
    damageOverride: telegraph.damage,
    appliesStatusOverride: telegraph.appliesStatus,
  });
}

export function detonateMonsterTelegraph(
  ctx: EngineState,
  monster: MonsterStateInternal,
  cast: NonNullable<MonsterStateInternal['activeCast']>,
): void {
  if (cast.telegraphId) {
    ctx.groundZones.delete(cast.telegraphId);
  }

  const def = ctx.monstersById.get(monster.defId);
  const telegraph = def?.telegraphedAttacks.find((t) => t.id === cast.spellId);
  if (telegraph) {
    monster.telegraphCooldowns.set(telegraph.id, telegraph.cooldownMs);
  }

  const center = cast.targetPos ?? monster.position;
  const damage = cast.telegraphDamage ?? def?.attackPower ?? 10;

  if (
    ctx.player.animState !== 'ko' &&
    distanceVec2(center, ctx.player.position) <= cast.radius + PLAYER_RADIUS
  ) {
    applyDamageToPlayer(ctx, damage, cast.element, monster, cast.telegraphStatus);
  }

  for (const summon of ctx.summons.values()) {
    if (distanceVec2(center, summon.position) <= cast.radius + SUMMON_RADIUS) {
      applyDamageToSummon(ctx, summon, damage, cast.element, monster.id);
    }
  }
}

export function cancelMonsterTelegraph(ctx: EngineState, monster: MonsterStateInternal): void {
  if (monster.activeCast?.telegraphId) {
    ctx.groundZones.delete(monster.activeCast.telegraphId);
  }
  monster.activeCast = null;
}

export function resolveMonsterTarget(
  ctx: EngineState,
  monster: MonsterStateInternal,
  def: MonsterDef,
  map: MapDef,
): { id: string; kind: 'player' | 'summon'; position: Vec2 } | null {
  if (map.isSafeZone) return null;

  // Validate current aggro target
  if (monster.aggroTargetId) {
    if (monster.aggroTargetId === ctx.player.id && ctx.player.animState !== 'ko') {
      return { id: ctx.player.id, kind: 'player', position: ctx.player.position };
    }
    const summon = ctx.summons.get(monster.aggroTargetId);
    if (summon && summon.hp > 0) {
      return { id: summon.id, kind: 'summon', position: summon.position };
    }
    monster.aggroTargetId = null;
  }

  if (def.aiArchetype === 'passive_wander' || def.aggroRadius <= 0) {
    return null;
  }

  let best: { id: string; kind: 'player' | 'summon'; position: Vec2; dist: number } | null = null;

  if (ctx.player.animState !== 'ko') {
    const pDist = distanceVec2(monster.position, ctx.player.position);
    if (pDist <= def.aggroRadius) {
      best = {
        id: ctx.player.id,
        kind: 'player',
        position: ctx.player.position,
        dist: pDist,
      };
    }
  }

  for (const summon of ctx.summons.values()) {
    if (summon.hp <= 0) continue;
    const sDist = distanceVec2(monster.position, summon.position);
    if (sDist <= def.aggroRadius && (!best || sDist < best.dist)) {
      best = { id: summon.id, kind: 'summon', position: summon.position, dist: sDist };
    }
  }

  if (best) {
    monster.aggroTargetId = best.id;
    return { id: best.id, kind: best.kind, position: best.position };
  }
  return null;
}
