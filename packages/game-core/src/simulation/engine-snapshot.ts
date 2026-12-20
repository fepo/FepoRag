import { SIMULATION_TICK_MS, type EntitySnapshot, type EquipSlot, type GroundZoneSnapshot, type PlayerProgressionSnapshot, type WorldSnapshot } from '@feporag/shared';
import { EQUIP_SLOTS, xpForBaseLevel, xpForJobLevel } from './formulas.js';
import { clamp, cloneVec2, computeMapBounds, resolveSafePosition } from './math.js';
import type { EquippedSlotInternal, GameSaveState } from './types.js';
import { PLAYER_RADIUS, roundMetric, cloneCombatEvent, type EngineState, recomputePlayerDerivedStats, serializeActiveCast, resolveInitialClass, resolveInitialHouse } from './engine-context.js';
import { getCurrentMap, resolveInitialMap, suppressOverlappingPortals, populateMapSpawns, tickRespawns } from './world-maps.js';
import { tickGroundZones } from './combat-spells.js';
import { tickSummons, tickMonsters } from './ai-entities.js';
import { processCommand, tickPlayerTimersAndRegen, tickPlayerCastAndMovement } from './player-commands.js';

/**
 * Builds a deeply cloned, immutable-safe WorldSnapshot compliant with WorldSnapshotSchema.
 */
export function getSnapshot(ctx: EngineState): WorldSnapshot {
  const map = getCurrentMap(ctx);
  const entities: EntitySnapshot[] = [];

  // 1. Player entity
  entities.push({
    id: ctx.player.id,
    kind: 'player',
    defId: ctx.player.classId,
    name: ctx.player.name,
    position: cloneVec2(ctx.player.position),
    velocity: cloneVec2(ctx.player.velocity),
    facing: ctx.player.facing,
    animState: ctx.player.animState,
    hp: roundMetric(ctx.player.hp),
    maxHp: ctx.player.maxHp,
    mana: roundMetric(ctx.player.mana),
    maxMana: ctx.player.maxMana,
    shield: roundMetric(ctx.player.shield),
    houseId: ctx.player.houseId,
    classId: ctx.player.classId,
    activeCast: serializeActiveCast(ctx, ctx.player.activeCast),
    statuses: ctx.player.statuses.map((s) => ({
      id: s.id,
      remainingMs: Math.max(0, Math.round(s.remainingMs)),
    })),
  });

  // 2. Map NPCs
  for (const npc of map.npcs) {
    entities.push({
      id: `npc-${npc.id}`,
      kind: 'npc',
      defId: npc.id,
      name: npc.name,
      position: cloneVec2(npc.position),
      velocity: { x: 0, y: 0 },
      facing: 'south',
      animState: 'idle',
      hp: 100,
      maxHp: 100,
      mana: 0,
      maxMana: 0,
      shield: 0,
      activeCast: null,
      statuses: [],
    });
  }

  // 3. Active Summons
  for (const summon of ctx.summons.values()) {
    entities.push({
      id: summon.id,
      kind: 'summon',
      defId: summon.defId,
      name: summon.name,
      position: cloneVec2(summon.position),
      velocity: cloneVec2(summon.velocity),
      facing: summon.facing,
      animState: summon.animState,
      hp: roundMetric(summon.hp),
      maxHp: summon.maxHp,
      mana: 0,
      maxMana: 0,
      shield: 0,
      ownerId: summon.ownerId,
      activeCast: null,
      statuses: summon.statuses.map((s) => ({
        id: s.id,
        remainingMs: Math.max(0, Math.round(s.remainingMs)),
      })),
    });
  }

  // 4. Monsters
  for (const monster of ctx.monsters.values()) {
    entities.push({
      id: monster.id,
      kind: 'monster',
      defId: monster.defId,
      name: monster.name,
      position: cloneVec2(monster.position),
      velocity: cloneVec2(monster.velocity),
      facing: monster.facing,
      animState: monster.animState,
      hp: roundMetric(monster.hp),
      maxHp: monster.maxHp,
      mana: 0,
      maxMana: 0,
      shield: roundMetric(monster.shield),
      activeCast: serializeActiveCast(ctx, monster.activeCast),
      statuses: monster.statuses.map((s) => ({
        id: s.id,
        remainingMs: Math.max(0, Math.round(s.remainingMs)),
      })),
    });
  }

  const groundZones: GroundZoneSnapshot[] = [];
  for (const zone of ctx.groundZones.values()) {
    groundZones.push({
      id: zone.id,
      sourceEntityId: zone.sourceEntityId,
      spellId: zone.spellId,
      element: zone.element,
      hostile: zone.hostile,
      position: cloneVec2(zone.position),
      radius: zone.radius,
      remainingMs: Math.max(0, Math.round(zone.remainingMs)),
      isTelegraph: zone.isTelegraph,
    });
  }

  const cooldownsRemainingMs: Record<string, number> = {};
  for (const [spellId, rem] of ctx.player.cooldownsRemainingMs.entries()) {
    if (rem > 0) {
      cooldownsRemainingMs[spellId] = Math.round(rem);
    }
  }

  const inventory = Array.from(ctx.player.inventory.entries())
    .filter(([, qty]) => qty > 0)
    .map(([itemId, qty]) => ({ itemId, qty }));

  const equipped: Partial<Record<EquipSlot, EquippedSlotInternal>> = {};
  for (const slot of EQUIP_SLOTS) {
    const gear = ctx.player.equipped[slot];
    if (gear) {
      equipped[slot] = { itemId: gear.itemId, seals: [...gear.seals] };
    }
  }

  const progression: PlayerProgressionSnapshot = {
    baseLevel: ctx.player.baseLevel,
    jobLevel: ctx.player.jobLevel,
    xpBase: ctx.player.xpBase,
    xpBaseNext: xpForBaseLevel(ctx.player.baseLevel),
    xpJob: ctx.player.xpJob,
    xpJobNext: xpForJobLevel(ctx.player.jobLevel),
    statPointsAvailable: ctx.player.statPointsAvailable,
    stats: { ...ctx.derivedStats.effectiveStats },
    cooldownsRemainingMs,
    inventory,
    sealsOwned: [...ctx.player.sealsOwned],
    equipped: equipped as Record<EquipSlot, EquippedSlotInternal>,
  };

  const events = ctx.lastTickEvents.map((ev) => cloneCombatEvent(ev));

  return {
    tick: ctx.tick,
    serverTimeMs: ctx.serverTimeMs,
    dayTimeNormalized: ctx.dayTimeNormalized,
    mapId: ctx.currentMapId,
    selfPlayerId: ctx.player.id,
    entities,
    groundZones,
    progression,
    events,
  };
}

/**
 * Exports a pure JSON-serializable snapshot for local persistence (IndexedDB / file save).
 */
export function exportState(ctx: EngineState): GameSaveState {
  const equipped: Partial<Record<EquipSlot, EquippedSlotInternal>> = {};
  for (const slot of EQUIP_SLOTS) {
    const gear = ctx.player.equipped[slot];
    if (gear) {
      equipped[slot] = { itemId: gear.itemId, seals: [...gear.seals] };
    }
  }

  const cooldownsRemainingMs: Record<string, number> = {};
  for (const [spellId, rem] of ctx.player.cooldownsRemainingMs.entries()) {
    if (rem > 0) cooldownsRemainingMs[spellId] = Math.round(rem);
  }

  return {
    version: 1,
    tick: ctx.tick,
    serverTimeMs: ctx.serverTimeMs,
    dayTimeNormalized: ctx.dayTimeNormalized,
    rngState: ctx.rng.getState(),
    mapId: ctx.currentMapId,
    player: {
      id: ctx.player.id,
      name: ctx.player.name,
      houseId: ctx.player.houseId,
      classId: ctx.player.classId,
      position: cloneVec2(ctx.player.position),
      facing: ctx.player.facing,
      hp: roundMetric(ctx.player.hp),
      mana: roundMetric(ctx.player.mana),
      baseLevel: ctx.player.baseLevel,
      jobLevel: ctx.player.jobLevel,
      xpBase: ctx.player.xpBase,
      xpJob: ctx.player.xpJob,
      statPointsAvailable: ctx.player.statPointsAvailable,
      allocatedStats: { ...ctx.player.allocatedStats },
      inventory: Array.from(ctx.player.inventory.entries()).map(([itemId, qty]) => ({
        itemId,
        qty,
      })),
      sealsOwned: [...ctx.player.sealsOwned],
      equipped,
      cooldownsRemainingMs,
    },
  };
}

/**
 * Restores engine state from a previously exported GameSaveState.
 */
export function importState(ctx: EngineState, save: GameSaveState): void {
  if (save.version !== 1) {
    throw new Error(`Unsupported save version: ${String(save.version)}`);
  }

  const targetMap = ctx.mapsById.get(save.mapId) ?? resolveInitialMap(ctx);
  const targetClass = ctx.classesById.get(save.player.classId) ?? resolveInitialClass(ctx);
  const targetHouse = ctx.housesById.get(save.player.houseId) ?? resolveInitialHouse(ctx);

  ctx.tick = Math.max(0, Math.floor(save.tick));
  ctx.serverTimeMs = Math.max(0, Math.floor(save.serverTimeMs));
  ctx.accumulatorMs = 0;
  ctx.dayTimeNormalized = clamp(save.dayTimeNormalized, 0, 0.999999);
  ctx.rng.setState(save.rngState);

  ctx.currentMapId = targetMap.id;
  ctx.currentMapBounds = computeMapBounds(targetMap);

  const safePos = resolveSafePosition(
    save.player.position,
    PLAYER_RADIUS,
    targetMap,
    ctx.currentMapBounds,
  );

  const inventory = new Map<string, number>();
  for (const entry of save.player.inventory) {
    if (entry.qty > 0 && ctx.itemsById.has(entry.itemId)) {
      inventory.set(entry.itemId, Math.floor(entry.qty));
    }
  }

  const equipped: Partial<Record<EquipSlot, EquippedSlotInternal>> = {};
  for (const slot of EQUIP_SLOTS) {
    const gear = save.player.equipped[slot];
    if (gear && ctx.itemsById.has(gear.itemId)) {
      const validSeals = gear.seals.filter((id) => ctx.sealsById.has(id));
      equipped[slot] = { itemId: gear.itemId, seals: validSeals };
    }
  }

  const cooldownsRemainingMs = new Map<string, number>();
  for (const [spellId, rem] of Object.entries(save.player.cooldownsRemainingMs)) {
    if (rem > 0 && ctx.spellsById.has(spellId)) {
      cooldownsRemainingMs.set(spellId, rem);
    }
  }

  ctx.player = {
    ...ctx.player,
    id: save.player.id,
    name: save.player.name,
    houseId: targetHouse.id,
    classId: targetClass.id,
    position: safePos,
    velocity: { x: 0, y: 0 },
    facing: save.player.facing,
    animState: 'idle',
    shield: 0,
    reflectPercent: 0,
    baseLevel: Math.max(1, Math.floor(save.player.baseLevel)),
    jobLevel: Math.max(1, Math.floor(save.player.jobLevel)),
    xpBase: Math.max(0, Math.floor(save.player.xpBase)),
    xpJob: Math.max(0, Math.floor(save.player.xpJob)),
    statPointsAvailable: Math.max(0, Math.floor(save.player.statPointsAvailable)),
    allocatedStats: {
      int: Math.max(0, Math.floor(save.player.allocatedStats.int)),
      vig: Math.max(0, Math.floor(save.player.allocatedStats.vig)),
      des: Math.max(0, Math.floor(save.player.allocatedStats.des)),
      sab: Math.max(0, Math.floor(save.player.allocatedStats.sab)),
      sor: Math.max(0, Math.floor(save.player.allocatedStats.sor)),
    },
    inventory,
    sealsOwned: save.player.sealsOwned.filter((id) => ctx.sealsById.has(id)),
    equipped,
    cooldownsRemainingMs,
    activeCast: null,
    statuses: [],
    moveVector: { x: 0, y: 0 },
    moveTarget: null,
    stuckTicks: 0,
    hitTimerMs: 0,
    koRespawnMs: 0,
    castSpeedBuffPercent: 0,
    castSpeedBuffRemainingMs: 0,
    portalCooldownMs: 400,
    suppressedPortalIds: new Set<string>(),
  };

  ctx.derivedStats = recomputePlayerDerivedStats(ctx, false);
  ctx.player.hp = clamp(save.player.hp, 1, ctx.player.maxHp);
  ctx.player.mana = clamp(save.player.mana, 0, ctx.player.maxMana);

  ctx.commandQueue.length = 0;
  ctx.summons.clear();
  ctx.groundZones.clear();
  ctx.monsters.clear();
  ctx.pendingRespawns = [];
  ctx.lastTickEvents = [{ type: 'system_log', message: 'Progresso carregado com sucesso.' }];

  suppressOverlappingPortals(ctx, targetMap);
  populateMapSpawns(ctx, targetMap);
}

export function runSingleTick(ctx: EngineState): void {
  ctx.tick += 1;
  ctx.serverTimeMs += SIMULATION_TICK_MS;

  const map = getCurrentMap(ctx);
  if (map.atmosphere.dayNightCycle) {
    ctx.dayTimeNormalized =
      (ctx.dayTimeNormalized + SIMULATION_TICK_MS / ctx.dayCycleDurationMs) % 1;
  }

  // 1. Drain queued client commands
  while (ctx.commandQueue.length > 0) {
    const cmd = ctx.commandQueue.shift();
    if (cmd) {
      processCommand(ctx, cmd);
    }
  }

  // 2. Player timers, cooldowns, buffs, statuses & respawn
  tickPlayerTimersAndRegen(ctx);

  // 3. Player casting or movement (plus automatic portal detection)
  tickPlayerCastAndMovement(ctx);

  // 4. Persistent ground zones (AoE pulses & expiry)
  tickGroundZones(ctx);

  // 5. Summons AI
  tickSummons(ctx);

  // 6. Monsters AI, telegraphs & respawns
  tickMonsters(ctx);
  tickRespawns(ctx);
}
