import { ClientCommandSchema, SIMULATION_TICK_MS, type ClientCommand, type ContentBundle, type MapDef, type WorldSnapshot } from '@feporag/shared';
import { clamp, computeMapBounds, resolveSafePosition } from './math.js';
import { SeededRng } from './rng.js';
import type { GameEngineOptions, GameSaveState } from './types.js';
import { PLAYER_RADIUS, DEFAULT_DAY_CYCLE_MS, COMBAT_REGEN_DELAY_MS, type EngineState, recomputePlayerDerivedStats, indexContent, resolveInitialClass, resolveInitialHouse } from './engine-context.js';
import { getCurrentMap, resolveInitialMap, suppressOverlappingPortals, populateMapSpawns } from './world-maps.js';
import { grantItem, grantSeal } from './player-commands.js';
import { runSingleTick, getSnapshot, exportState, importState } from './engine-snapshot.js';

export class GameEngine {
  private readonly state: EngineState;

  constructor(content: ContentBundle, options: GameEngineOptions = {}) {
    const ctx = {
      housesById: new Map(),
      classesById: new Map(),
      spellsById: new Map(),
      monstersById: new Map(),
      sealsById: new Map(),
      itemsById: new Map(),
      recipesById: new Map(),
      mapsById: new Map(),
      commandQueue: [],
      tick: 0,
      serverTimeMs: 0,
      accumulatorMs: 0,
      entityIdCounter: 1,
      monsters: new Map(),
      summons: new Map(),
      groundZones: new Map(),
      pendingRespawns: [],
      lastTickEvents: [],
    } as unknown as EngineState;
    this.state = ctx;
    ctx.content = content;
    indexContent(ctx, content);

    if (ctx.mapsById.size === 0) {
      throw new Error('ContentBundle must contain at least one map.');
    }
    if (ctx.classesById.size === 0) {
      throw new Error('ContentBundle must contain at least one class.');
    }

    ctx.rng = new SeededRng(options.seed ?? 1337);
    ctx.dayCycleDurationMs = Math.max(1000, options.dayCycleDurationMs ?? DEFAULT_DAY_CYCLE_MS);
    ctx.dayTimeNormalized = clamp(options.initialDayTime ?? 0.28, 0, 0.999999);

    const startMap = resolveInitialMap(ctx, options.startingMapId);
    ctx.currentMapId = startMap.id;
    ctx.currentMapBounds = computeMapBounds(startMap);

    const startClass = resolveInitialClass(ctx, options.startingClassId);
    const startHouse = resolveInitialHouse(ctx, options.startingHouseId);
    const startPos = resolveSafePosition(
      startMap.defaultSpawn,
      PLAYER_RADIUS,
      startMap,
      ctx.currentMapBounds,
    );

    ctx.player = {
      id: options.playerId ?? 'player-1',
      name: options.playerName ?? 'Aprendiz de Véspera',
      houseId: startHouse.id,
      classId: startClass.id,
      position: startPos,
      velocity: { x: 0, y: 0 },
      facing: 'south',
      animState: 'idle',
      hp: startClass.baseHp,
      maxHp: startClass.baseHp,
      mana: startClass.baseMana,
      maxMana: startClass.baseMana,
      shield: 0,
      reflectPercent: 0,
      baseLevel: 1,
      jobLevel: 1,
      xpBase: 0,
      xpJob: 0,
      statPointsAvailable: options.startingStatPoints ?? 5,
      allocatedStats: { int: 0, vig: 0, des: 0, sab: 0, sor: 0 },
      inventory: new Map<string, number>(),
      sealsOwned: [],
      equipped: {},
      cooldownsRemainingMs: new Map<string, number>(),
      activeCast: null,
      statuses: [],
      moveVector: { x: 0, y: 0 },
      moveTarget: null,
      stuckTicks: 0,
      hitTimerMs: 0,
      koRespawnMs: 0,
      lastCombatMs: -COMBAT_REGEN_DELAY_MS,
      castSpeedBuffPercent: 0,
      castSpeedBuffRemainingMs: 0,
      portalCooldownMs: 0,
      suppressedPortalIds: new Set<string>(),
    };

    ctx.derivedStats = recomputePlayerDerivedStats(ctx, true);
    suppressOverlappingPortals(ctx, startMap);
    populateMapSpawns(ctx, startMap);
  }

  /**
   * Queues a validated client command for execution on the next fixed simulation tick.
   */
  sendCommand(command: ClientCommand): boolean {
    const ctx = this.state;
    const parsed = ClientCommandSchema.safeParse(command);
    if (!parsed.success) {
      return false;
    }
    ctx.commandQueue.push(parsed.data);
    return true;
  }

  /**
   * Advances the simulation by `dtMs` using a fixed 20 Hz (50 ms) accumulator.
   */
  step(dtMs: number): WorldSnapshot {
    const ctx = this.state;
    if (!Number.isFinite(dtMs) || dtMs < 0) {
      return getSnapshot(ctx);
    }

    ctx.accumulatorMs += dtMs;
    const ticksToRun = Math.floor((ctx.accumulatorMs + 1e-6) / SIMULATION_TICK_MS);

    if (ticksToRun > 0) {
      ctx.lastTickEvents = [];
      for (let i = 0; i < ticksToRun; i++) {
        ctx.accumulatorMs = Math.max(0, ctx.accumulatorMs - SIMULATION_TICK_MS);
        runSingleTick(ctx);
      }
    }

    return getSnapshot(ctx);
  }

  /**
   * Builds a deeply cloned, immutable-safe WorldSnapshot compliant with WorldSnapshotSchema.
   */
  getSnapshot(): WorldSnapshot {
    return getSnapshot(this.state);
  }

  getCurrentMap(): MapDef {
    return getCurrentMap(this.state);
  }

  /**
   * Authoritative helper to grant an item defined in ContentBundle (starter kits, quests, tests).
   */
  grantItem(itemId: string, qty = 1): boolean {
    return grantItem(this.state, itemId, qty);
  }

  /**
   * Authoritative helper to grant a Seal defined in ContentBundle.
   */
  grantSeal(sealId: string): boolean {
    return grantSeal(this.state, sealId);
  }

  /**
   * Exports a pure JSON-serializable snapshot for local persistence (IndexedDB / file save).
   */
  exportState(): GameSaveState {
    return exportState(this.state);
  }

  /**
   * Restores engine state from a previously exported GameSaveState.
   */
  importState(save: GameSaveState): void {
    importState(this.state, save);
  }
}
