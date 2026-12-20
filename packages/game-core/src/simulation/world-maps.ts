import { SIMULATION_TICK_MS, type MapDef, type Vec2 } from '@feporag/shared';
import type { z } from 'zod';
import { cloneVec2, computeMapBounds, distanceVec2, resolveSafePosition } from './math.js';
import type { PendingRespawn } from './types.js';
import { PLAYER_RADIUS, MONSTER_RADIUS, SUMMON_RADIUS, type EngineState, type MapSpawnZone, emitLog, nextEntityId } from './engine-context.js';

export function getCurrentMap(ctx: EngineState): MapDef {
  const map = ctx.mapsById.get(ctx.currentMapId);
  if (!map) {
    throw new Error(`Active map "${ctx.currentMapId}" not found.`);
  }
  return map;
}

export function tickRespawns(ctx: EngineState): void {
  if (ctx.pendingRespawns.length === 0) return;

  const map = getCurrentMap(ctx);
  const stillPending: PendingRespawn[] = [];

  for (const entry of ctx.pendingRespawns) {
    entry.remainingMs -= SIMULATION_TICK_MS;
    if (entry.remainingMs <= 0) {
      const zone = map.spawnZones.find((z) => z.id === entry.spawnZoneId);
      if (zone) {
        spawnMonsterInZone(ctx, zone, map);
      }
    } else {
      stillPending.push(entry);
    }
  }

  ctx.pendingRespawns = stillPending;
}

export function checkPortalProximity(ctx: EngineState, map: MapDef): void {
  // Re-arm portals once the player steps outside their trigger radius
  for (const suppressedId of Array.from(ctx.player.suppressedPortalIds)) {
    const portal = map.portals.find((p) => p.id === suppressedId);
    if (!portal || distanceVec2(ctx.player.position, portal.position) > portal.radius + 0.35) {
      ctx.player.suppressedPortalIds.delete(suppressedId);
    }
  }

  if (ctx.player.portalCooldownMs > 0) return;

  for (const portal of map.portals) {
    if (ctx.player.suppressedPortalIds.has(portal.id)) continue;
    if (distanceVec2(ctx.player.position, portal.position) <= portal.radius) {
      transitionToMap(ctx, portal.targetMapId, portal.targetSpawn);
      return;
    }
  }
}

export function transitionToMap(ctx: EngineState, targetMapId: string, targetSpawn: Vec2): void {
  const targetMap = ctx.mapsById.get(targetMapId);
  if (!targetMap) {
    emitLog(ctx, `Mapa destino "${targetMapId}" não encontrado.`);
    return;
  }

  ctx.currentMapId = targetMap.id;
  ctx.currentMapBounds = computeMapBounds(targetMap);

  const safePos = resolveSafePosition(
    targetSpawn,
    PLAYER_RADIUS,
    targetMap,
    ctx.currentMapBounds,
  );

  ctx.player.position = safePos;
  ctx.player.velocity = { x: 0, y: 0 };
  ctx.player.moveVector = { x: 0, y: 0 };
  ctx.player.moveTarget = null;
  ctx.player.activeCast = null;
  ctx.player.stuckTicks = 0;
  ctx.player.portalCooldownMs = 400;
  suppressOverlappingPortals(ctx, targetMap);

  // Bring active summons to the new map beside the player
  let idx = 0;
  for (const summon of ctx.summons.values()) {
    idx += 1;
    summon.position = resolveSafePosition(
      { x: safePos.x + idx * 0.9, y: safePos.y + 0.6 },
      SUMMON_RADIUS,
      targetMap,
      ctx.currentMapBounds,
    );
    summon.velocity = { x: 0, y: 0 };
    summon.commandTargetId = null;
  }

  ctx.monsters.clear();
  ctx.groundZones.clear();
  ctx.pendingRespawns = [];
  populateMapSpawns(ctx, targetMap);

  emitLog(ctx, `Você chegou em ${targetMap.name}.`);
}

export function suppressOverlappingPortals(ctx: EngineState, map: MapDef): void {
  ctx.player.suppressedPortalIds.clear();
  for (const portal of map.portals) {
    if (distanceVec2(ctx.player.position, portal.position) <= portal.radius + 0.35) {
      ctx.player.suppressedPortalIds.add(portal.id);
    }
  }
}

export function populateMapSpawns(ctx: EngineState, map: MapDef): void {
  for (const zone of map.spawnZones) {
    for (let i = 0; i < zone.maxCount; i++) {
      spawnMonsterInZone(ctx, zone, map);
    }
  }
}

export function spawnMonsterInZone(ctx: EngineState, zone: MapSpawnZone, map: MapDef): void {
  const def = ctx.monstersById.get(zone.monsterId);
  if (!def) return;

  const angle = ctx.rng.nextRange(0, Math.PI * 2);
  const dist = ctx.rng.nextRange(0, zone.radius);
  const desired: Vec2 = {
    x: zone.center.x + Math.cos(angle) * dist,
    y: zone.center.y + Math.sin(angle) * dist,
  };
  const safePos = resolveSafePosition(desired, MONSTER_RADIUS, map, ctx.currentMapBounds);
  const id = nextEntityId(ctx, 'mob');

  ctx.monsters.set(id, {
    id,
    defId: def.id,
    name: def.name,
    spawnZoneId: zone.id,
    homePosition: cloneVec2(safePos),
    position: safePos,
    velocity: { x: 0, y: 0 },
    facing: 'south',
    animState: 'idle',
    hp: def.maxHp,
    maxHp: def.maxHp,
    shield: 0,
    aggroTargetId: null,
    patrolTarget: null,
    patrolWaitMs: ctx.rng.nextInt(800, 2400),
    attackCooldownMs: 0,
    telegraphCooldowns: new Map<string, number>(),
    activeCast: null,
    statuses: [],
    hitTimerMs: 0,
    koDespawnMs: 0,
  });
}

export function resolveInitialMap(ctx: EngineState, mapId?: string): MapDef {
  if (mapId) {
    const requested = ctx.mapsById.get(mapId);
    if (requested) return requested;
  }
  return findSafeZoneMap(ctx) ?? ctx.content.maps.maps[0]!;
}

export function findSafeZoneMap(ctx: EngineState): MapDef | undefined {
  for (const map of ctx.mapsById.values()) {
    if (map.isSafeZone) return map;
  }
  return undefined;
}
