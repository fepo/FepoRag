import {
  ClientCommandSchema,
  SIMULATION_TICK_MS,
  type ActiveCastSnapshot,
  type ClassDef,
  type ClassId,
  type ClientCommand,
  type CombatEvent,
  type ContentBundle,
  type ElementType,
  type EntitySnapshot,
  type EquipSlot,
  type GroundZoneSnapshot,
  type HouseDef,
  type HouseId,
  type ItemDef,
  type MapDef,
  type MapSpawnZoneSchema,
  type MonsterDef,
  type PlayerProgressionSnapshot,
  type SealDef,
  type SpellDef,
  type StatusEffectId,
  type Vec2,
  type WorldSnapshot,
} from '@feporag/shared';
import type { z } from 'zod';
import {
  EQUIP_SLOTS,
  STAT_KEYS,
  applyDefenseMitigation,
  computeDerivedPlayerStats,
  computeEffectiveCastTimeMs,
  computeElementMultiplier,
  computeHealAmount,
  computeShieldAmount,
  computeSpellRawPower,
  getNumericParam,
  getStringParam,
  xpForBaseLevel,
  xpForJobLevel,
  type DerivedPlayerStats,
} from './formulas.js';
import {
  clamp,
  cloneVec2,
  computeMapBounds,
  directionFromDelta,
  distanceVec2,
  moveWithCollision,
  resolveSafePosition,
  type MapBounds,
} from './math.js';
import { SeededRng } from './rng.js';
import type {
  ActiveStatusInternal,
  EquippedSlotInternal,
  GameEngineOptions,
  GameSaveState,
  GroundZoneInternal,
  MonsterStateInternal,
  PendingRespawn,
  PlayerStateInternal,
  SummonStateInternal,
} from './types.js';

type MapSpawnZone = z.infer<typeof MapSpawnZoneSchema>;

const PLAYER_RADIUS = 0.4;
const MONSTER_RADIUS = 0.45;
const SUMMON_RADIUS = 0.35;
const PLAYER_BASE_MOVE_SPEED = 4.8;
const SUMMON_MOVE_SPEED = 5.4;
const DEFAULT_DAY_CYCLE_MS = 600_000;
const STATUS_DOT_INTERVAL_MS = 1000;
const PLAYER_KO_RESPAWN_MS = 2000;
const MONSTER_KO_DESPAWN_MS = 500;
const COMBAT_REGEN_DELAY_MS = 4000;
const MAX_ACTIVE_SUMMONS = 3;

const HOSTILE_STATUSES: ReadonlySet<StatusEffectId> = new Set([
  'soaked_chilled',
  'burning',
  'shocked',
  'cursed',
  'taunted',
  'slowed',
  'stunned',
]);

const VALID_STATUS_IDS: ReadonlySet<string> = new Set<StatusEffectId>([
  'soaked_chilled',
  'burning',
  'shocked',
  'cursed',
  'taunted',
  'slowed',
  'shielded',
  'sanctuary',
  'stunned',
]);

export class GameEngine {
  private readonly content: ContentBundle;
  private readonly housesById = new Map<HouseId, HouseDef>();
  private readonly classesById = new Map<ClassId, ClassDef>();
  private readonly spellsById = new Map<string, SpellDef>();
  private readonly monstersById = new Map<string, MonsterDef>();
  private readonly sealsById = new Map<string, SealDef>();
  private readonly itemsById = new Map<string, ItemDef>();
  private readonly recipesById = new Map<string, ContentBundle['items']['alchemyRecipes'][number]>();
  private readonly mapsById = new Map<string, MapDef>();

  private readonly rng: SeededRng;
  private readonly dayCycleDurationMs: number;
  private readonly commandQueue: ClientCommand[] = [];

  private tick = 0;
  private serverTimeMs = 0;
  private accumulatorMs = 0;
  private dayTimeNormalized: number;
  private entityIdCounter = 1;

  private currentMapId: string;
  private currentMapBounds: MapBounds;
  private player: PlayerStateInternal;
  private derivedStats: DerivedPlayerStats;
  private monsters = new Map<string, MonsterStateInternal>();
  private summons = new Map<string, SummonStateInternal>();
  private groundZones = new Map<string, GroundZoneInternal>();
  private pendingRespawns: PendingRespawn[] = [];
  private lastTickEvents: CombatEvent[] = [];

  constructor(content: ContentBundle, options: GameEngineOptions = {}) {
    this.content = content;
    this.indexContent(content);

    if (this.mapsById.size === 0) {
      throw new Error('ContentBundle must contain at least one map.');
    }
    if (this.classesById.size === 0) {
      throw new Error('ContentBundle must contain at least one class.');
    }

    this.rng = new SeededRng(options.seed ?? 1337);
    this.dayCycleDurationMs = Math.max(1000, options.dayCycleDurationMs ?? DEFAULT_DAY_CYCLE_MS);
    this.dayTimeNormalized = clamp(options.initialDayTime ?? 0.28, 0, 0.999999);

    const startMap = this.resolveInitialMap(options.startingMapId);
    this.currentMapId = startMap.id;
    this.currentMapBounds = computeMapBounds(startMap);

    const startClass = this.resolveInitialClass(options.startingClassId);
    const startHouse = this.resolveInitialHouse(options.startingHouseId);
    const startPos = resolveSafePosition(
      startMap.defaultSpawn,
      PLAYER_RADIUS,
      startMap,
      this.currentMapBounds,
    );

    this.player = {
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

    this.derivedStats = this.recomputePlayerDerivedStats(true);
    this.suppressOverlappingPortals(startMap);
    this.populateMapSpawns(startMap);
  }

  /**
   * Queues a validated client command for execution on the next fixed simulation tick.
   */
  sendCommand(command: ClientCommand): boolean {
    const parsed = ClientCommandSchema.safeParse(command);
    if (!parsed.success) {
      return false;
    }
    this.commandQueue.push(parsed.data);
    return true;
  }

  /**
   * Advances the simulation by `dtMs` using a fixed 20 Hz (50 ms) accumulator.
   */
  step(dtMs: number): WorldSnapshot {
    if (!Number.isFinite(dtMs) || dtMs < 0) {
      return this.getSnapshot();
    }

    this.accumulatorMs += dtMs;
    const ticksToRun = Math.floor((this.accumulatorMs + 1e-6) / SIMULATION_TICK_MS);

    if (ticksToRun > 0) {
      this.lastTickEvents = [];
      for (let i = 0; i < ticksToRun; i++) {
        this.accumulatorMs = Math.max(0, this.accumulatorMs - SIMULATION_TICK_MS);
        this.runSingleTick();
      }
    }

    return this.getSnapshot();
  }

  /**
   * Builds a deeply cloned, immutable-safe WorldSnapshot compliant with WorldSnapshotSchema.
   */
  getSnapshot(): WorldSnapshot {
    const map = this.getCurrentMap();
    const entities: EntitySnapshot[] = [];

    // 1. Player entity
    entities.push({
      id: this.player.id,
      kind: 'player',
      defId: this.player.classId,
      name: this.player.name,
      position: cloneVec2(this.player.position),
      velocity: cloneVec2(this.player.velocity),
      facing: this.player.facing,
      animState: this.player.animState,
      hp: roundMetric(this.player.hp),
      maxHp: this.player.maxHp,
      mana: roundMetric(this.player.mana),
      maxMana: this.player.maxMana,
      shield: roundMetric(this.player.shield),
      houseId: this.player.houseId,
      classId: this.player.classId,
      activeCast: this.serializeActiveCast(this.player.activeCast),
      statuses: this.player.statuses.map((s) => ({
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
    for (const summon of this.summons.values()) {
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
    for (const monster of this.monsters.values()) {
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
        activeCast: this.serializeActiveCast(monster.activeCast),
        statuses: monster.statuses.map((s) => ({
          id: s.id,
          remainingMs: Math.max(0, Math.round(s.remainingMs)),
        })),
      });
    }

    const groundZones: GroundZoneSnapshot[] = [];
    for (const zone of this.groundZones.values()) {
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
    for (const [spellId, rem] of this.player.cooldownsRemainingMs.entries()) {
      if (rem > 0) {
        cooldownsRemainingMs[spellId] = Math.round(rem);
      }
    }

    const inventory = Array.from(this.player.inventory.entries())
      .filter(([, qty]) => qty > 0)
      .map(([itemId, qty]) => ({ itemId, qty }));

    const equipped: Partial<Record<EquipSlot, EquippedSlotInternal>> = {};
    for (const slot of EQUIP_SLOTS) {
      const gear = this.player.equipped[slot];
      if (gear) {
        equipped[slot] = { itemId: gear.itemId, seals: [...gear.seals] };
      }
    }

    const progression: PlayerProgressionSnapshot = {
      baseLevel: this.player.baseLevel,
      jobLevel: this.player.jobLevel,
      xpBase: this.player.xpBase,
      xpBaseNext: xpForBaseLevel(this.player.baseLevel),
      xpJob: this.player.xpJob,
      xpJobNext: xpForJobLevel(this.player.jobLevel),
      statPointsAvailable: this.player.statPointsAvailable,
      stats: { ...this.derivedStats.effectiveStats },
      cooldownsRemainingMs,
      inventory,
      sealsOwned: [...this.player.sealsOwned],
      equipped: equipped as Record<EquipSlot, EquippedSlotInternal>,
    };

    const events = this.lastTickEvents.map((ev) => cloneCombatEvent(ev));

    return {
      tick: this.tick,
      serverTimeMs: this.serverTimeMs,
      dayTimeNormalized: this.dayTimeNormalized,
      mapId: this.currentMapId,
      selfPlayerId: this.player.id,
      entities,
      groundZones,
      progression,
      events,
    };
  }

  getCurrentMap(): MapDef {
    const map = this.mapsById.get(this.currentMapId);
    if (!map) {
      throw new Error(`Active map "${this.currentMapId}" not found.`);
    }
    return map;
  }

  /**
   * Authoritative helper to grant an item defined in ContentBundle (starter kits, quests, tests).
   */
  grantItem(itemId: string, qty = 1): boolean {
    if (qty <= 0 || !Number.isInteger(qty) || !this.itemsById.has(itemId)) {
      return false;
    }
    this.addInventoryItem(itemId, qty);
    return true;
  }

  /**
   * Authoritative helper to grant a Seal defined in ContentBundle.
   */
  grantSeal(sealId: string): boolean {
    if (!this.sealsById.has(sealId)) {
      return false;
    }
    this.player.sealsOwned.push(sealId);
    return true;
  }

  /**
   * Exports a pure JSON-serializable snapshot for local persistence (IndexedDB / file save).
   */
  exportState(): GameSaveState {
    const equipped: Partial<Record<EquipSlot, EquippedSlotInternal>> = {};
    for (const slot of EQUIP_SLOTS) {
      const gear = this.player.equipped[slot];
      if (gear) {
        equipped[slot] = { itemId: gear.itemId, seals: [...gear.seals] };
      }
    }

    const cooldownsRemainingMs: Record<string, number> = {};
    for (const [spellId, rem] of this.player.cooldownsRemainingMs.entries()) {
      if (rem > 0) cooldownsRemainingMs[spellId] = Math.round(rem);
    }

    return {
      version: 1,
      tick: this.tick,
      serverTimeMs: this.serverTimeMs,
      dayTimeNormalized: this.dayTimeNormalized,
      rngState: this.rng.getState(),
      mapId: this.currentMapId,
      player: {
        id: this.player.id,
        name: this.player.name,
        houseId: this.player.houseId,
        classId: this.player.classId,
        position: cloneVec2(this.player.position),
        facing: this.player.facing,
        hp: roundMetric(this.player.hp),
        mana: roundMetric(this.player.mana),
        baseLevel: this.player.baseLevel,
        jobLevel: this.player.jobLevel,
        xpBase: this.player.xpBase,
        xpJob: this.player.xpJob,
        statPointsAvailable: this.player.statPointsAvailable,
        allocatedStats: { ...this.player.allocatedStats },
        inventory: Array.from(this.player.inventory.entries()).map(([itemId, qty]) => ({
          itemId,
          qty,
        })),
        sealsOwned: [...this.player.sealsOwned],
        equipped,
        cooldownsRemainingMs,
      },
    };
  }

  /**
   * Restores engine state from a previously exported GameSaveState.
   */
  importState(save: GameSaveState): void {
    if (save.version !== 1) {
      throw new Error(`Unsupported save version: ${String(save.version)}`);
    }

    const targetMap = this.mapsById.get(save.mapId) ?? this.resolveInitialMap();
    const targetClass = this.classesById.get(save.player.classId) ?? this.resolveInitialClass();
    const targetHouse = this.housesById.get(save.player.houseId) ?? this.resolveInitialHouse();

    this.tick = Math.max(0, Math.floor(save.tick));
    this.serverTimeMs = Math.max(0, Math.floor(save.serverTimeMs));
    this.accumulatorMs = 0;
    this.dayTimeNormalized = clamp(save.dayTimeNormalized, 0, 0.999999);
    this.rng.setState(save.rngState);

    this.currentMapId = targetMap.id;
    this.currentMapBounds = computeMapBounds(targetMap);

    const safePos = resolveSafePosition(
      save.player.position,
      PLAYER_RADIUS,
      targetMap,
      this.currentMapBounds,
    );

    const inventory = new Map<string, number>();
    for (const entry of save.player.inventory) {
      if (entry.qty > 0 && this.itemsById.has(entry.itemId)) {
        inventory.set(entry.itemId, Math.floor(entry.qty));
      }
    }

    const equipped: Partial<Record<EquipSlot, EquippedSlotInternal>> = {};
    for (const slot of EQUIP_SLOTS) {
      const gear = save.player.equipped[slot];
      if (gear && this.itemsById.has(gear.itemId)) {
        const validSeals = gear.seals.filter((id) => this.sealsById.has(id));
        equipped[slot] = { itemId: gear.itemId, seals: validSeals };
      }
    }

    const cooldownsRemainingMs = new Map<string, number>();
    for (const [spellId, rem] of Object.entries(save.player.cooldownsRemainingMs)) {
      if (rem > 0 && this.spellsById.has(spellId)) {
        cooldownsRemainingMs.set(spellId, rem);
      }
    }

    this.player = {
      ...this.player,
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
      sealsOwned: save.player.sealsOwned.filter((id) => this.sealsById.has(id)),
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

    this.derivedStats = this.recomputePlayerDerivedStats(false);
    this.player.hp = clamp(save.player.hp, 1, this.player.maxHp);
    this.player.mana = clamp(save.player.mana, 0, this.player.maxMana);

    this.commandQueue.length = 0;
    this.summons.clear();
    this.groundZones.clear();
    this.monsters.clear();
    this.pendingRespawns = [];
    this.lastTickEvents = [{ type: 'system_log', message: 'Progresso carregado com sucesso.' }];

    this.suppressOverlappingPortals(targetMap);
    this.populateMapSpawns(targetMap);
  }

  // ---------------------------------------------------------------------------
  // Core Tick Loop (20 Hz / 50 ms)
  // ---------------------------------------------------------------------------

  private runSingleTick(): void {
    this.tick += 1;
    this.serverTimeMs += SIMULATION_TICK_MS;

    const map = this.getCurrentMap();
    if (map.atmosphere.dayNightCycle) {
      this.dayTimeNormalized =
        (this.dayTimeNormalized + SIMULATION_TICK_MS / this.dayCycleDurationMs) % 1;
    }

    // 1. Drain queued client commands
    while (this.commandQueue.length > 0) {
      const cmd = this.commandQueue.shift();
      if (cmd) {
        this.processCommand(cmd);
      }
    }

    // 2. Player timers, cooldowns, buffs, statuses & respawn
    this.tickPlayerTimersAndRegen();

    // 3. Player casting or movement (plus automatic portal detection)
    this.tickPlayerCastAndMovement();

    // 4. Persistent ground zones (AoE pulses & expiry)
    this.tickGroundZones();

    // 5. Summons AI
    this.tickSummons();

    // 6. Monsters AI, telegraphs & respawns
    this.tickMonsters();
    this.tickRespawns();
  }

  // ---------------------------------------------------------------------------
  // Command Handling
  // ---------------------------------------------------------------------------

  private processCommand(cmd: ClientCommand): void {
    switch (cmd.type) {
      case 'move_vector':
        this.handleMoveVector(cmd.vx, cmd.vy);
        break;
      case 'move_to':
        this.handleMoveTo(cmd.target);
        break;
      case 'stop_move':
        this.player.moveVector = { x: 0, y: 0 };
        this.player.moveTarget = null;
        this.player.stuckTicks = 0;
        break;
      case 'cast_spell':
        this.handleCastSpell(cmd.spellId, cmd.targetEntityId, cmd.targetPos);
        break;
      case 'select_house':
        this.handleSelectHouse(cmd.houseId);
        break;
      case 'select_class':
        this.handleSelectClass(cmd.classId);
        break;
      case 'allocate_stat':
        this.handleAllocateStat(cmd.stat, cmd.amount);
        break;
      case 'equip_item':
        this.handleEquipItem(cmd.itemId, cmd.slot);
        break;
      case 'socket_seal':
        this.handleSocketSeal(cmd.sealId, cmd.slot);
        break;
      case 'use_item':
        this.handleUseItem(cmd.itemId);
        break;
      case 'craft_recipe':
        this.handleCraftRecipe(cmd.recipeId);
        break;
      case 'interact_npc':
        this.handleInteractNpc(cmd.npcId);
        break;
      case 'use_portal':
        this.handleUsePortal(cmd.portalId);
        break;
    }
  }

  private handleMoveVector(vx: number, vy: number): void {
    if (this.player.animState === 'ko') return;

    const mag = Math.hypot(vx, vy);
    if (mag > 1e-4) {
      const normX = mag > 1 ? vx / mag : vx;
      const normY = mag > 1 ? vy / mag : vy;
      this.player.moveVector = { x: normX, y: normY };
      this.player.moveTarget = null;
      this.player.stuckTicks = 0;

      if (this.player.activeCast && mag > 0.1) {
        this.cancelPlayerCast('movimento');
      }
    } else {
      this.player.moveVector = { x: 0, y: 0 };
    }
  }

  private handleMoveTo(target: Vec2): void {
    if (this.player.animState === 'ko') return;

    this.player.moveVector = { x: 0, y: 0 };
    this.player.moveTarget = {
      x: clamp(target.x, this.currentMapBounds.minX + PLAYER_RADIUS, this.currentMapBounds.maxX - PLAYER_RADIUS),
      y: clamp(target.y, this.currentMapBounds.minY + PLAYER_RADIUS, this.currentMapBounds.maxY - PLAYER_RADIUS),
    };
    this.player.stuckTicks = 0;

    if (
      this.player.activeCast &&
      distanceVec2(this.player.position, this.player.moveTarget) > 0.25
    ) {
      this.cancelPlayerCast('movimento');
    }
  }

  private handleSelectHouse(houseId: HouseId): void {
    const house = this.housesById.get(houseId);
    if (!house) {
      this.emitLog(`Casa desconhecida: ${houseId}.`);
      return;
    }
    this.player.houseId = house.id;
    this.emitLog(`Você ingressou na casa ${house.name}.`);
  }

  private handleSelectClass(classId: ClassId): void {
    const cls = this.classesById.get(classId);
    if (!cls) {
      this.emitLog(`Disciplina desconhecida: ${classId}.`);
      return;
    }

    const oldMaxHp = Math.max(1, this.player.maxHp);
    const oldMaxMana = Math.max(1, this.player.maxMana);
    const hpRatio = this.player.hp / oldMaxHp;
    const manaRatio = this.player.mana / oldMaxMana;

    this.player.classId = cls.id;
    this.player.activeCast = null;
    this.derivedStats = this.recomputePlayerDerivedStats(false);

    if (this.getCurrentMap().isSafeZone) {
      this.player.hp = this.player.maxHp;
      this.player.mana = this.player.maxMana;
    } else {
      this.player.hp = clamp(Math.round(hpRatio * this.player.maxHp), 1, this.player.maxHp);
      this.player.mana = clamp(Math.round(manaRatio * this.player.maxMana), 0, this.player.maxMana);
    }

    this.emitLog(`Disciplina alterada para ${cls.name}.`);
  }

  private handleAllocateStat(stat: (typeof STAT_KEYS)[number], amount: number): void {
    if (amount < 1 || this.player.statPointsAvailable < amount) {
      this.emitLog('Pontos de atributo insuficientes.');
      return;
    }

    const prevMaxHp = this.player.maxHp;
    const prevMaxMana = this.player.maxMana;

    this.player.allocatedStats[stat] += amount;
    this.player.statPointsAvailable -= amount;
    this.derivedStats = this.recomputePlayerDerivedStats(false);

    const hpGain = Math.max(0, this.player.maxHp - prevMaxHp);
    const manaGain = Math.max(0, this.player.maxMana - prevMaxMana);
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + hpGain);
    this.player.mana = Math.min(this.player.maxMana, this.player.mana + manaGain);

    this.emitLog(`+${amount} em ${stat.toUpperCase()} aplicado.`);
  }

  private handleEquipItem(itemId: string, slot: EquipSlot): void {
    const item = this.itemsById.get(itemId);
    if (!item || item.category !== 'equipment' || item.slot !== slot) {
      this.emitLog(`Não é possível equipar "${itemId}" no slot ${slot}.`);
      return;
    }
    if ((this.player.inventory.get(itemId) ?? 0) < 1) {
      this.emitLog(`Item "${item.name}" não encontrado no inventário.`);
      return;
    }

    this.removeInventoryItem(itemId, 1);

    const existing = this.player.equipped[slot];
    if (existing) {
      this.addInventoryItem(existing.itemId, 1);
      for (const oldSeal of existing.seals) {
        this.player.sealsOwned.push(oldSeal);
      }
    }

    this.player.equipped[slot] = { itemId, seals: [] };
    this.derivedStats = this.recomputePlayerDerivedStats(false);
    this.player.hp = Math.min(this.player.hp, this.player.maxHp);
    this.player.mana = Math.min(this.player.mana, this.player.maxMana);
    this.emitLog(`${item.name} equipado em ${slot}.`);
  }

  private handleSocketSeal(sealId: string, slot: EquipSlot): void {
    const seal = this.sealsById.get(sealId);
    if (!seal) {
      this.emitLog(`Selo desconhecido: ${sealId}.`);
      return;
    }

    const ownedIndex = this.player.sealsOwned.indexOf(sealId);
    if (ownedIndex === -1) {
      this.emitLog(`Você não possui o Selo "${seal.name}".`);
      return;
    }

    const equipped = this.player.equipped[slot];
    if (!equipped) {
      this.emitLog(`Nenhum equipamento no slot ${slot} para encaixar o Selo.`);
      return;
    }

    const item = this.itemsById.get(equipped.itemId);
    if (!item || equipped.seals.length >= item.sealSlots) {
      this.emitLog(`"${item?.name ?? equipped.itemId}" não possui engaste de Selo livre.`);
      return;
    }

    if (!seal.allowedSlots.includes(slot)) {
      this.emitLog(`O Selo "${seal.name}" não pode ser encaixado em ${slot}.`);
      return;
    }

    this.player.sealsOwned.splice(ownedIndex, 1);
    equipped.seals.push(sealId);
    this.derivedStats = this.recomputePlayerDerivedStats(false);
    this.emitLog(`Selo "${seal.name}" encaixado em ${item.name}!`);
  }

  private handleUseItem(itemId: string): void {
    if (this.player.animState === 'ko') return;

    const item = this.itemsById.get(itemId);
    if (!item || item.category !== 'consumable' || !item.consumableEffect) {
      this.emitLog(`"${itemId}" não é um consumível válido.`);
      return;
    }
    if ((this.player.inventory.get(itemId) ?? 0) < 1) {
      this.emitLog(`Sem unidades de "${item.name}" no inventário.`);
      return;
    }

    this.removeInventoryItem(itemId, 1);
    const fx = item.consumableEffect;

    if (fx.restoreHp > 0) {
      const before = this.player.hp;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + fx.restoreHp);
      const healed = Math.round(this.player.hp - before);
      if (healed > 0) {
        this.lastTickEvents.push({
          type: 'heal',
          targetId: this.player.id,
          amount: healed,
          position: cloneVec2(this.player.position),
        });
      }
    }

    if (fx.restoreMana > 0) {
      this.player.mana = Math.min(this.player.maxMana, this.player.mana + fx.restoreMana);
    }

    if (fx.castSpeedBuffPercent > 0 && fx.buffDurationMs > 0) {
      this.player.castSpeedBuffPercent = Math.max(
        this.player.castSpeedBuffPercent,
        fx.castSpeedBuffPercent,
      );
      this.player.castSpeedBuffRemainingMs = Math.max(
        this.player.castSpeedBuffRemainingMs,
        fx.buffDurationMs,
      );
      this.derivedStats = this.recomputePlayerDerivedStats(false);
    }

    this.emitLog(`Você usou ${item.name}.`);
  }

  private handleCraftRecipe(recipeId: string): void {
    const recipe = this.recipesById.get(recipeId);
    if (!recipe) {
      this.emitLog(`Receita desconhecida: ${recipeId}.`);
      return;
    }

    for (const ing of recipe.ingredients) {
      if ((this.player.inventory.get(ing.itemId) ?? 0) < ing.qty) {
        this.emitLog(`Ingredientes insuficientes para preparar ${recipe.name}.`);
        return;
      }
    }

    for (const ing of recipe.ingredients) {
      this.removeInventoryItem(ing.itemId, ing.qty);
    }

    this.addInventoryItem(recipe.outputItemId, recipe.outputQty);
    this.lastTickEvents.push({
      type: 'loot_gained',
      itemId: recipe.outputItemId,
      qty: recipe.outputQty,
      isSeal: false,
    });
    this.emitLog(`Alquimia concluída: ${recipe.outputQty}x ${recipe.name}!`);
  }

  private handleInteractNpc(npcId: string): void {
    const map = this.getCurrentMap();
    const npc = map.npcs.find((n) => n.id === npcId || `npc-${n.id}` === npcId);
    if (!npc) {
      this.emitLog(`NPC "${npcId}" não encontrado neste mapa.`);
      return;
    }

    const dist = distanceVec2(this.player.position, npc.position);
    if (dist > 5.5) {
      this.emitLog(`Aproxime-se de ${npc.name} para conversar.`);
      return;
    }

    this.player.facing = directionFromDelta(
      npc.position.x - this.player.position.x,
      npc.position.y - this.player.position.y,
      this.player.facing,
    );
    this.emitLog(`${npc.name}: "${npc.greeting}"`);
  }

  private handleUsePortal(portalId: string): void {
    if (this.player.animState === 'ko') return;

    const map = this.getCurrentMap();
    const portal = map.portals.find((p) => p.id === portalId);
    if (!portal) {
      this.emitLog(`Portal "${portalId}" não encontrado em ${map.name}.`);
      return;
    }

    this.transitionToMap(portal.targetMapId, portal.targetSpawn);
  }

  // ---------------------------------------------------------------------------
  // Spell Casting & Resolution
  // ---------------------------------------------------------------------------

  private handleCastSpell(
    spellId: string,
    targetEntityId?: string,
    targetPos?: Vec2,
  ): void {
    if (this.player.animState === 'ko' || this.hasStatus(this.player.statuses, 'stunned')) {
      return;
    }

    const spell = this.spellsById.get(spellId);
    if (!spell) {
      this.emitLog(`Feitiço desconhecido: ${spellId}.`);
      return;
    }

    if (!this.canPlayerCastSpell(spell)) {
      this.emitLog(`Sua disciplina atual não domina "${spell.name}".`);
      return;
    }

    if (this.player.activeCast) {
      this.emitLog('Você já está conjurando um feitiço.');
      return;
    }

    const cdRem = this.player.cooldownsRemainingMs.get(spell.id) ?? 0;
    if (cdRem > 0) {
      this.emitLog(`${spell.name} ainda está em recarga.`);
      return;
    }

    if (this.player.mana < spell.manaCost) {
      this.emitLog(`Mana insuficiente para conjurar ${spell.name}.`);
      return;
    }

    // Resolve target & validate range
    let resolvedTargetId = targetEntityId;
    let resolvedPos = targetPos ? cloneVec2(targetPos) : undefined;

    if (spell.targetMode === 'single_target') {
      const isFriendlyHeal = spell.healRatio > 0 && spell.basePower === 0;
      if (isFriendlyHeal) {
        resolvedTargetId = resolvedTargetId ?? this.player.id;
        resolvedPos = cloneVec2(this.player.position);
      } else {
        const targetMonster =
          (resolvedTargetId ? this.monsters.get(resolvedTargetId) : undefined) ??
          this.findNearestAliveMonster(this.player.position, spell.range);
        if (!targetMonster || targetMonster.hp <= 0) {
          this.emitLog(`Nenhum alvo válido ao alcance de ${spell.name}.`);
          return;
        }
        const dist = distanceVec2(this.player.position, targetMonster.position);
        if (dist > spell.range + MONSTER_RADIUS) {
          this.emitLog(`Alvo fora do alcance de ${spell.name}.`);
          return;
        }
        resolvedTargetId = targetMonster.id;
        resolvedPos = cloneVec2(targetMonster.position);
      }
    } else if (spell.targetMode === 'ground_aoe') {
      if (!resolvedPos) {
        const targetMonster =
          (resolvedTargetId ? this.monsters.get(resolvedTargetId) : undefined) ??
          this.findNearestAliveMonster(this.player.position, spell.range);
        resolvedPos = targetMonster
          ? cloneVec2(targetMonster.position)
          : cloneVec2(this.player.position);
      }
      const dist = distanceVec2(this.player.position, resolvedPos);
      if (spell.range > 0 && dist > spell.range) {
        const ratio = spell.range / dist;
        resolvedPos = {
          x: this.player.position.x + (resolvedPos.x - this.player.position.x) * ratio,
          y: this.player.position.y + (resolvedPos.y - this.player.position.y) * ratio,
        };
      }
    } else if (spell.targetMode === 'command') {
      if (this.summons.size === 0) {
        this.emitLog('Nenhum familiar ativo para receber o comando.');
        return;
      }
      const targetMonster =
        (resolvedTargetId ? this.monsters.get(resolvedTargetId) : undefined) ??
        this.findNearestAliveMonster(resolvedPos ?? this.player.position, Math.max(spell.range, 8));
      resolvedTargetId = targetMonster?.id;
      resolvedPos = targetMonster
        ? cloneVec2(targetMonster.position)
        : cloneVec2(resolvedPos ?? this.player.position);
    } else {
      resolvedPos = cloneVec2(resolvedPos ?? this.player.position);
    }

    // Face cast target
    if (resolvedPos) {
      this.player.facing = directionFromDelta(
        resolvedPos.x - this.player.position.x,
        resolvedPos.y - this.player.position.y,
        this.player.facing,
      );
    }

    const effectiveCastMs = computeEffectiveCastTimeMs(
      spell.castTimeMs,
      this.derivedStats.castSpeedReduction,
    );

    if (effectiveCastMs <= 0) {
      this.resolvePlayerSpell(spell, resolvedTargetId, resolvedPos);
      return;
    }

    // Begin timed cast: halt voluntary walking
    this.player.moveVector = { x: 0, y: 0 };
    this.player.moveTarget = null;
    this.player.velocity = { x: 0, y: 0 };
    this.player.animState = 'cast';
    this.player.activeCast = {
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

  private resolvePlayerSpell(
    spell: SpellDef,
    targetEntityId?: string,
    targetPos?: Vec2,
  ): void {
    if (this.player.mana < spell.manaCost) {
      this.emitLog(`Mana insuficiente para finalizar ${spell.name}.`);
      return;
    }

    this.player.mana = Math.max(0, this.player.mana - spell.manaCost);
    if (spell.cooldownMs > 0) {
      this.player.cooldownsRemainingMs.set(spell.id, spell.cooldownMs);
    }
    this.player.lastCombatMs = this.serverTimeMs;

    // Event-driven Seals: onCast triggers
    this.triggerOnCastSeals(spell);

    const castCenter = targetPos ? cloneVec2(targetPos) : cloneVec2(this.player.position);

    switch (spell.targetMode) {
      case 'single_target': {
        const isFriendlyHeal = spell.healRatio > 0 && spell.basePower === 0;
        if (isFriendlyHeal) {
          const healAmt = computeHealAmount(spell, this.derivedStats.effectiveStats);
          this.healPlayer(healAmt);
        } else {
          const target = targetEntityId ? this.monsters.get(targetEntityId) : undefined;
          if (target && target.hp > 0) {
            this.applyPlayerSpellHitToMonster(spell, target);
          }
        }
        break;
      }

      case 'ground_aoe': {
        const radius = Math.max(0.5, spell.radius);
        if (spell.durationMs > 0 && spell.tickIntervalMs > 0) {
          const zoneId = this.nextEntityId('zone');
          this.groundZones.set(zoneId, {
            id: zoneId,
            sourceEntityId: this.player.id,
            spellId: spell.id,
            element: spell.element,
            hostile: false,
            position: castCenter,
            radius,
            remainingMs: spell.durationMs,
            tickIntervalMs: spell.tickIntervalMs,
            nextTickMs: 0,
            isTelegraph: false,
          });
          // Pulse immediately on cast completion so player gets instant impact feedback
          this.pulseFriendlyGroundZone(spell, castCenter, radius);
          const created = this.groundZones.get(zoneId);
          if (created) {
            created.nextTickMs = spell.tickIntervalMs;
          }
        } else {
          this.pulseFriendlyGroundZone(spell, castCenter, radius);
          // Short visual impact zone for HD-2D renderer
          const visualId = this.nextEntityId('zone');
          this.groundZones.set(visualId, {
            id: visualId,
            sourceEntityId: this.player.id,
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
        this.resolveSelfAuraSpell(spell);
        break;
      }

      case 'summon': {
        this.resolveSummonSpell(spell, castCenter);
        break;
      }

      case 'command': {
        this.resolveCommandSpell(spell, targetEntityId);
        break;
      }
    }
  }

  private resolveSelfAuraSpell(spell: SpellDef): void {
    const auraDuration = spell.durationMs > 0 ? spell.durationMs : 8000;

    if (spell.shieldRatio > 0) {
      const shieldAmount = computeShieldAmount(spell, this.derivedStats.effectiveStats);
      this.player.shield = Math.max(this.player.shield, shieldAmount);
      this.player.reflectPercent = Math.max(this.player.reflectPercent, spell.reflectPercent);
      this.applyStatus(this.player.statuses, this.player.id, 'shielded', auraDuration, 0, this.player.id);
    }

    if (spell.healRatio > 0) {
      const healAmt = computeHealAmount(spell, this.derivedStats.effectiveStats);
      this.healPlayer(healAmt);
      if (spell.radius > 0) {
        for (const summon of this.summons.values()) {
          if (distanceVec2(this.player.position, summon.position) <= spell.radius) {
            summon.hp = Math.min(summon.maxHp, summon.hp + healAmt);
          }
        }
      }
    }

    // Protective dome / persistent aura zone on ground
    if (spell.radius > 0 && spell.durationMs > 0 && (spell.shieldRatio > 0 || spell.healRatio > 0)) {
      const zoneId = this.nextEntityId('zone');
      this.groundZones.set(zoneId, {
        id: zoneId,
        sourceEntityId: this.player.id,
        spellId: spell.id,
        element: spell.element,
        hostile: false,
        position: cloneVec2(this.player.position),
        radius: spell.radius,
        remainingMs: spell.durationMs,
        tickIntervalMs: spell.tickIntervalMs,
        nextTickMs: spell.tickIntervalMs,
        isTelegraph: false,
      });
    }

    // Hostile radial aura effects (taunt, shockwave, stun, offensive nova)
    if (spell.radius > 0) {
      const hasHostileStatus =
        spell.appliesStatus !== undefined && HOSTILE_STATUSES.has(spell.appliesStatus.id);
      const isOffensiveNova = spell.basePower > 0 && spell.shieldRatio === 0 && spell.healRatio === 0;

      if (hasHostileStatus || isOffensiveNova) {
        for (const monster of this.monsters.values()) {
          if (monster.hp <= 0) continue;
          if (distanceVec2(this.player.position, monster.position) > spell.radius + MONSTER_RADIUS) {
            continue;
          }

          if (isOffensiveNova) {
            this.applyPlayerSpellHitToMonster(spell, monster);
          } else if (spell.appliesStatus && hasHostileStatus) {
            const chance = clamp(
              spell.appliesStatus.chance + this.derivedStats.statusBonusChance,
              0,
              1,
            );
            if (this.rng.next() < chance) {
              this.applyStatus(
                monster.statuses,
                monster.id,
                spell.appliesStatus.id,
                spell.appliesStatus.durationMs,
                0,
                this.player.id,
              );
              if (spell.appliesStatus.id === 'taunted') {
                monster.aggroTargetId = this.player.id;
              }
            }
          }
        }
      }
    }

    // Self buff status (e.g., sanctuary)
    if (spell.appliesStatus && !HOSTILE_STATUSES.has(spell.appliesStatus.id)) {
      this.applyStatus(
        this.player.statuses,
        this.player.id,
        spell.appliesStatus.id,
        spell.appliesStatus.durationMs,
        0,
        this.player.id,
      );
    }
  }

  private resolveSummonSpell(spell: SpellDef, castCenter: Vec2): void {
    const spec = spell.summonSpec;
    if (!spec) return;

    // Replace existing summon of same archetype so summons stay clean and bounded
    for (const [id, existing] of this.summons.entries()) {
      if (existing.defId === spec.summonId) {
        this.summons.delete(id);
      }
    }

    if (this.summons.size >= MAX_ACTIVE_SUMMONS) {
      const oldestKey = this.summons.keys().next().value;
      if (oldestKey) this.summons.delete(oldestKey);
    }

    const stats = this.derivedStats.effectiveStats;
    let maxHp = Math.round(spec.maxHpBase + stats.vig * 8 + stats.int * 4);
    let attackPower =
      spec.attackPowerBase + stats[spell.scalingStat] * spell.scalingRatio + this.derivedStats.magicPower * 0.4;

    // Event-driven Seals: onSummon triggers
    for (const seal of this.derivedStats.socketedSeals) {
      if (seal.trigger !== 'onSummon') continue;
      const hpPct = getNumericParam(seal.effectParams, 'bonusHpPercent', 0);
      const atkPct = getNumericParam(seal.effectParams, 'bonusAttackPercent', 0);
      if (hpPct > 0) maxHp = Math.round(maxHp * (1 + hpPct));
      if (atkPct > 0) attackPower *= 1 + atkPct;
    }

    const map = this.getCurrentMap();
    const desired =
      distanceVec2(castCenter, this.player.position) > 0.4
        ? castCenter
        : { x: this.player.position.x + 1.2, y: this.player.position.y + 0.5 };
    const spawnPos = resolveSafePosition(desired, SUMMON_RADIUS, map, this.currentMapBounds);

    const summonId = this.nextEntityId('summon');
    this.summons.set(summonId, {
      id: summonId,
      defId: spec.summonId,
      name: spec.name,
      ownerId: this.player.id,
      role: spec.role,
      element: spell.element,
      position: spawnPos,
      velocity: { x: 0, y: 0 },
      facing: this.player.facing,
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

    this.emitLog(`${spec.name} foi invocado!`);
  }

  private resolveCommandSpell(spell: SpellDef, targetEntityId?: string): void {
    const targetMonster = targetEntityId ? this.monsters.get(targetEntityId) : undefined;
    const activeTarget = targetMonster && targetMonster.hp > 0 ? targetMonster : undefined;

    for (const summon of this.summons.values()) {
      if (activeTarget) {
        summon.commandTargetId = activeTarget.id;
      }

      if (spell.healRatio > 0) {
        const healAmt = computeHealAmount(spell, this.derivedStats.effectiveStats);
        summon.hp = Math.min(summon.maxHp, summon.hp + healAmt);
        this.lastTickEvents.push({
          type: 'heal',
          targetId: summon.id,
          amount: healAmt,
          position: cloneVec2(summon.position),
        });
      }

      if (activeTarget && spell.basePower > 0) {
        summon.castAnimMs = 250;
        summon.facing = directionFromDelta(
          activeTarget.position.x - summon.position.x,
          activeTarget.position.y - summon.position.y,
          summon.facing,
        );
        this.applyPlayerSpellHitToMonster(spell, activeTarget, summon.id);
      }
    }
  }

  private pulseFriendlyGroundZone(spell: SpellDef, center: Vec2, radius: number): void {
    if (spell.healRatio > 0) {
      const healAmt = computeHealAmount(spell, this.derivedStats.effectiveStats);
      if (distanceVec2(center, this.player.position) <= radius + PLAYER_RADIUS) {
        this.healPlayer(healAmt);
        if (spell.appliesStatus && !HOSTILE_STATUSES.has(spell.appliesStatus.id)) {
          this.applyStatus(
            this.player.statuses,
            this.player.id,
            spell.appliesStatus.id,
            spell.appliesStatus.durationMs,
            0,
            this.player.id,
          );
        }
      }
      for (const summon of this.summons.values()) {
        if (distanceVec2(center, summon.position) <= radius + SUMMON_RADIUS) {
          summon.hp = Math.min(summon.maxHp, summon.hp + healAmt);
        }
      }
    }

    if (spell.basePower > 0 && spell.shieldRatio === 0) {
      for (const monster of this.monsters.values()) {
        if (monster.hp <= 0) continue;
        if (distanceVec2(center, monster.position) <= radius + MONSTER_RADIUS) {
          this.applyPlayerSpellHitToMonster(spell, monster);
        }
      }
    }
  }

  private applyPlayerSpellHitToMonster(
    spell: SpellDef,
    monster: MonsterStateInternal,
    sourceId: string = this.player.id,
  ): void {
    if (monster.hp <= 0) return;

    const monsterDef = this.monstersById.get(monster.defId);
    let rawPower = computeSpellRawPower(
      spell,
      this.derivedStats.effectiveStats,
      this.derivedStats.magicPower,
    );

    // Event-driven Seals: onHit damage bonus
    let onHitBonusPct = 0;
    for (const seal of this.derivedStats.socketedSeals) {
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

    if (spell.elementalCombo && this.hasStatus(monster.statuses, spell.elementalCombo.requiresStatus)) {
      comboMult = spell.elementalCombo.bonusDamageMultiplier;
      comboName = spell.elementalCombo.comboName;
      consumedStatus = spell.elementalCombo.requiresStatus;
      this.removeStatus(monster.statuses, consumedStatus);

      if (spell.elementalCombo.bonusStatus) {
        this.applyStatus(
          monster.statuses,
          monster.id,
          spell.elementalCombo.bonusStatus,
          spell.elementalCombo.bonusStatusDurationMs ?? 1500,
          0,
          sourceId,
        );
      }
    }

    const shockedMult = this.hasStatus(monster.statuses, 'shocked') ? 1.15 : 1.0;
    const isCrit = this.rng.next() < this.derivedStats.critChance;
    const critMult = isCrit ? this.derivedStats.critMultiplier : 1.0;

    let effectiveDef = monsterDef?.magicDefense ?? 0;
    if (this.hasStatus(monster.statuses, 'cursed')) {
      effectiveDef *= 0.8;
    }

    const finalDamage = applyDefenseMitigation(
      rawPower * elementMult * comboMult * shockedMult * critMult,
      effectiveDef,
    );

    this.applyDamageToMonster(monster, finalDamage, spell.element, sourceId, isCrit, comboName);

    // Apply spell status effect if target survived
    if (monster.hp > 0 && spell.appliesStatus && spell.appliesStatus.id !== consumedStatus) {
      const chance = clamp(
        spell.appliesStatus.chance + this.derivedStats.statusBonusChance,
        0,
        1,
      );
      if (this.rng.next() < chance) {
        const dotPotency = Math.max(4, Math.round(rawPower * 0.2));
        this.applyStatus(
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

    // Event-driven Seals: onHit sustain & extra status procs
    this.triggerOnHitSeals(monster, finalDamage);
  }

  private applyDamageToMonster(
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
    this.player.lastCombatMs = this.serverTimeMs;

    if (!this.hasStatus(monster.statuses, 'taunted')) {
      monster.aggroTargetId = sourceId;
    }

    this.lastTickEvents.push({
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
      this.handleMonsterDeath(monster);
    }
  }

  private handleMonsterDeath(monster: MonsterStateInternal): void {
    monster.animState = 'ko';
    monster.velocity = { x: 0, y: 0 };
    monster.koDespawnMs = MONSTER_KO_DESPAWN_MS;
    monster.statuses = [];
    this.cancelMonsterTelegraph(monster);

    const def = this.monstersById.get(monster.defId);
    if (!def) return;

    // Award XP
    this.awardPlayerXp(def.xpBase, def.xpJob);

    // Roll drops (items)
    const luckDropBonus = Math.min(0.15, this.derivedStats.effectiveStats.sor * 0.002);
    for (const drop of def.drops) {
      const chance = clamp(drop.chance + luckDropBonus, 0, 1);
      if (this.rng.next() < chance) {
        const qty = this.rng.nextInt(drop.minQty, drop.maxQty);
        this.addInventoryItem(drop.itemId, qty);
        this.lastTickEvents.push({
          type: 'loot_gained',
          itemId: drop.itemId,
          qty,
          isSeal: false,
        });
      }
    }

    // Roll Seal drop
    if (this.sealsById.has(def.sealId) && this.rng.next() < clamp(def.sealDropChance + luckDropBonus * 0.25, 0, 1)) {
      this.player.sealsOwned.push(def.sealId);
      this.lastTickEvents.push({
        type: 'loot_gained',
        itemId: def.sealId,
        qty: 1,
        isSeal: true,
      });
      const seal = this.sealsById.get(def.sealId);
      this.emitLog(`Selo raro obtido: ${seal?.name ?? def.sealId}!`);
    }

    // Schedule zone respawn
    const map = this.getCurrentMap();
    const zone = map.spawnZones.find((z) => z.id === monster.spawnZoneId);
    if (zone) {
      this.pendingRespawns.push({
        spawnZoneId: zone.id,
        monsterId: zone.monsterId,
        remainingMs: zone.respawnMs,
      });
    }
  }

  private awardPlayerXp(xpBaseGain: number, xpJobGain: number): void {
    this.player.xpBase += xpBaseGain;
    this.player.xpJob += xpJobGain;

    let leveled = false;
    while (this.player.xpBase >= xpForBaseLevel(this.player.baseLevel)) {
      this.player.xpBase -= xpForBaseLevel(this.player.baseLevel);
      this.player.baseLevel += 1;
      this.player.statPointsAvailable += 5;
      leveled = true;
    }

    while (this.player.xpJob >= xpForJobLevel(this.player.jobLevel)) {
      this.player.xpJob -= xpForJobLevel(this.player.jobLevel);
      this.player.jobLevel += 1;
      leveled = true;
    }

    if (leveled) {
      this.derivedStats = this.recomputePlayerDerivedStats(false);
      this.player.hp = this.player.maxHp;
      this.player.mana = this.player.maxMana;
      this.lastTickEvents.push({
        type: 'level_up',
        entityId: this.player.id,
        baseLevel: this.player.baseLevel,
        jobLevel: this.player.jobLevel,
      });
      this.emitLog(
        `Subiu de nível! Base Nv.${this.player.baseLevel} / Disciplina Nv.${this.player.jobLevel}.`,
      );
    }
  }

  private applyDamageToPlayer(
    rawAmount: number,
    element: ElementType,
    sourceMonster: MonsterStateInternal | undefined,
    appliesStatus?: StatusEffectId,
  ): void {
    if (this.player.animState === 'ko') return;

    const mitigated = applyDefenseMitigation(rawAmount, this.derivedStats.magicDefense);
    let remaining = mitigated;
    let absorbed = 0;

    if (this.player.shield > 0) {
      absorbed = Math.min(this.player.shield, remaining);
      this.player.shield = Math.max(0, this.player.shield - absorbed);
      remaining = Math.max(0, remaining - absorbed);

      if (absorbed > 0 && this.player.reflectPercent > 0 && sourceMonster && sourceMonster.hp > 0) {
        const reflected = Math.max(1, Math.round(absorbed * this.player.reflectPercent));
        this.applyDamageToMonster(sourceMonster, reflected, 'light', this.player.id, false);
      }

      if (absorbed > 0) {
        this.triggerOnBlockSeals(sourceMonster);
      }

      if (this.player.shield <= 0) {
        this.player.reflectPercent = 0;
        this.removeStatus(this.player.statuses, 'shielded');
      }
    }

    this.player.hp = Math.max(0, this.player.hp - remaining);
    this.player.lastCombatMs = this.serverTimeMs;
    if (remaining > 0) {
      this.player.hitTimerMs = 180;
    }

    this.lastTickEvents.push({
      type: 'damage',
      targetId: this.player.id,
      sourceId: sourceMonster?.id ?? 'environment',
      amount: remaining,
      element,
      isCrit: false,
      position: cloneVec2(this.player.position),
    });

    if (appliesStatus && this.player.hp > 0 && remaining > 0) {
      this.applyStatus(
        this.player.statuses,
        this.player.id,
        appliesStatus,
        2500,
        Math.max(3, Math.round(rawAmount * 0.15)),
        sourceMonster?.id ?? 'environment',
      );
    }

    if (this.player.hp <= 0) {
      this.player.animState = 'ko';
      this.player.activeCast = null;
      this.player.moveVector = { x: 0, y: 0 };
      this.player.moveTarget = null;
      this.player.velocity = { x: 0, y: 0 };
      this.player.shield = 0;
      this.player.reflectPercent = 0;
      this.player.koRespawnMs = PLAYER_KO_RESPAWN_MS;
      this.emitLog('Você foi derrotado! Retornando ao santuário...');
    }
  }

  private applyDamageToSummon(
    summon: SummonStateInternal,
    rawAmount: number,
    element: ElementType,
    sourceId: string,
  ): void {
    if (summon.hp <= 0) return;

    const dmg = Math.max(1, Math.round(rawAmount));
    summon.hp = Math.max(0, summon.hp - dmg);
    summon.hitTimerMs = 160;

    this.lastTickEvents.push({
      type: 'damage',
      targetId: summon.id,
      sourceId,
      amount: dmg,
      element,
      isCrit: false,
      position: cloneVec2(summon.position),
    });

    if (summon.hp <= 0) {
      this.summons.delete(summon.id);
      this.emitLog(`${summon.name} foi dissipado.`);
    }
  }

  // ---------------------------------------------------------------------------
  // Event-Driven Seal Triggers
  // ---------------------------------------------------------------------------

  private triggerOnCastSeals(spell: SpellDef): void {
    for (const seal of this.derivedStats.socketedSeals) {
      if (seal.trigger !== 'onCast') continue;

      const manaRefundPct = getNumericParam(seal.effectParams, 'manaRefundPercent', 0);
      if (manaRefundPct > 0 && spell.manaCost > 0) {
        this.player.mana = Math.min(
          this.player.maxMana,
          this.player.mana + Math.round(spell.manaCost * manaRefundPct),
        );
      }

      const bonusShield = getNumericParam(seal.effectParams, 'bonusShield', 0);
      if (bonusShield > 0) {
        this.player.shield += bonusShield;
        this.applyStatus(this.player.statuses, this.player.id, 'shielded', 5000, 0, this.player.id);
      }

      const healSelf = getNumericParam(seal.effectParams, 'healSelf', 0);
      if (healSelf > 0) {
        this.healPlayer(healSelf);
      }
    }
  }

  private triggerOnHitSeals(monster: MonsterStateInternal, damageDealt: number): void {
    for (const seal of this.derivedStats.socketedSeals) {
      if (seal.trigger !== 'onHit') continue;

      const lifesteal = getNumericParam(seal.effectParams, 'lifestealPercent', 0);
      if (lifesteal > 0) {
        this.healPlayer(Math.max(1, Math.round(damageDealt * lifesteal)));
      }

      const manaOnHit = getNumericParam(seal.effectParams, 'manaOnHit', 0);
      if (manaOnHit > 0) {
        this.player.mana = Math.min(this.player.maxMana, this.player.mana + manaOnHit);
      }

      const extraStatus = getStringParam(seal.effectParams, 'applyStatus');
      if (extraStatus && VALID_STATUS_IDS.has(extraStatus) && monster.hp > 0) {
        const chance = getNumericParam(seal.effectParams, 'chance', 0.25);
        const durationMs = getNumericParam(seal.effectParams, 'durationMs', 3000);
        if (this.rng.next() < chance) {
          this.applyStatus(
            monster.statuses,
            monster.id,
            extraStatus as StatusEffectId,
            durationMs,
            Math.max(4, Math.round(damageDealt * 0.15)),
            this.player.id,
          );
        }
      }
    }
  }

  private triggerOnBlockSeals(attacker: MonsterStateInternal | undefined): void {
    for (const seal of this.derivedStats.socketedSeals) {
      if (seal.trigger !== 'onBlock') continue;

      const manaRestore = getNumericParam(seal.effectParams, 'manaRestore', 0);
      if (manaRestore > 0) {
        this.player.mana = Math.min(this.player.maxMana, this.player.mana + manaRestore);
      }

      const healAmount = getNumericParam(seal.effectParams, 'healAmount', 0);
      if (healAmount > 0) {
        this.healPlayer(healAmount);
      }

      const counterDamage = getNumericParam(seal.effectParams, 'counterDamage', 0);
      if (counterDamage > 0 && attacker && attacker.hp > 0) {
        this.applyDamageToMonster(attacker, counterDamage, 'light', this.player.id, false);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Per-Tick Subsystems
  // ---------------------------------------------------------------------------

  private tickPlayerTimersAndRegen(): void {
    // Cooldowns
    for (const [spellId, rem] of this.player.cooldownsRemainingMs.entries()) {
      const next = rem - SIMULATION_TICK_MS;
      if (next <= 0) {
        this.player.cooldownsRemainingMs.delete(spellId);
      } else {
        this.player.cooldownsRemainingMs.set(spellId, next);
      }
    }

    if (this.player.portalCooldownMs > 0) {
      this.player.portalCooldownMs = Math.max(0, this.player.portalCooldownMs - SIMULATION_TICK_MS);
    }

    if (this.player.hitTimerMs > 0) {
      this.player.hitTimerMs = Math.max(0, this.player.hitTimerMs - SIMULATION_TICK_MS);
    }

    if (this.player.castSpeedBuffRemainingMs > 0) {
      this.player.castSpeedBuffRemainingMs -= SIMULATION_TICK_MS;
      if (this.player.castSpeedBuffRemainingMs <= 0) {
        this.player.castSpeedBuffRemainingMs = 0;
        this.player.castSpeedBuffPercent = 0;
        this.derivedStats = this.recomputePlayerDerivedStats(false);
      }
    }

    // Handle KO respawn countdown
    if (this.player.animState === 'ko') {
      this.player.koRespawnMs -= SIMULATION_TICK_MS;
      if (this.player.koRespawnMs <= 0) {
        const safeMap = this.findSafeZoneMap() ?? this.getCurrentMap();
        this.player.hp = this.player.maxHp;
        this.player.mana = this.player.maxMana;
        this.player.animState = 'idle';
        this.player.statuses = [];
        this.transitionToMap(safeMap.id, safeMap.defaultSpawn);
        this.emitLog('Você recuperou as forças no santuário.');
      }
      return;
    }

    // Tick statuses (DoT, Sanctuary heal, Shield expiry)
    const hadShieldStatus = this.hasStatus(this.player.statuses, 'shielded');
    this.tickStatusList(this.player.statuses, (status) => {
      if (status.id === 'burning' || status.id === 'cursed') {
        const element: ElementType = status.id === 'burning' ? 'fire' : 'shadow';
        this.applyDamageToPlayer(status.potency, element, undefined);
      } else if (status.id === 'sanctuary') {
        this.healPlayer(Math.max(4, Math.round(this.player.maxHp * 0.04)));
      }
    });
    if (hadShieldStatus && !this.hasStatus(this.player.statuses, 'shielded')) {
      this.player.shield = 0;
      this.player.reflectPercent = 0;
    }

    // Natural HP & Mana regeneration
    const map = this.getCurrentMap();
    const dtSec = SIMULATION_TICK_MS / 1000;
    const inCombat = this.serverTimeMs - this.player.lastCombatMs < COMBAT_REGEN_DELAY_MS;
    const hpMult = map.isSafeZone ? 3.0 : inCombat ? 0.25 : 1.0;
    const manaMult = map.isSafeZone ? 2.5 : 1.0;

    if (this.player.hp < this.player.maxHp) {
      this.player.hp = Math.min(
        this.player.maxHp,
        this.player.hp + this.derivedStats.hpRegenPerSec * hpMult * dtSec,
      );
    }
    if (this.player.mana < this.player.maxMana) {
      this.player.mana = Math.min(
        this.player.maxMana,
        this.player.mana + this.derivedStats.manaRegenPerSec * manaMult * dtSec,
      );
    }
  }

  private tickPlayerCastAndMovement(): void {
    if (this.player.animState === 'ko') return;

    if (this.hasStatus(this.player.statuses, 'stunned')) {
      if (this.player.activeCast) {
        this.cancelPlayerCast('atordoamento');
      }
      this.player.velocity = { x: 0, y: 0 };
      this.player.animState = 'hit';
      return;
    }

    // Advance active cast
    if (this.player.activeCast) {
      this.player.activeCast.elapsedMs += SIMULATION_TICK_MS;
      this.player.velocity = { x: 0, y: 0 };
      this.player.animState = 'cast';

      if (this.player.activeCast.elapsedMs >= this.player.activeCast.totalMs) {
        const finished = this.player.activeCast;
        this.player.activeCast = null;
        const spell = this.spellsById.get(finished.spellId);
        if (spell) {
          this.resolvePlayerSpell(spell, finished.targetEntityId, finished.targetPos);
        }
        this.player.animState = this.player.hitTimerMs > 0 ? 'hit' : 'idle';
      }
      return;
    }

    // Hybrid Movement: WASD vector or click-to-move target
    const dtSec = SIMULATION_TICK_MS / 1000;
    const speed =
      PLAYER_BASE_MOVE_SPEED * (this.hasStatus(this.player.statuses, 'slowed') ? 0.6 : 1.0);
    const map = this.getCurrentMap();

    let desiredDx = 0;
    let desiredDy = 0;

    const vecMag = Math.hypot(this.player.moveVector.x, this.player.moveVector.y);
    if (vecMag > 1e-4) {
      desiredDx = this.player.moveVector.x * speed * dtSec;
      desiredDy = this.player.moveVector.y * speed * dtSec;
    } else if (this.player.moveTarget) {
      const toX = this.player.moveTarget.x - this.player.position.x;
      const toY = this.player.moveTarget.y - this.player.position.y;
      const dist = Math.hypot(toX, toY);
      const stepDist = speed * dtSec;

      if (dist <= Math.max(0.06, stepDist)) {
        desiredDx = toX;
        desiredDy = toY;
        this.player.moveTarget = null;
      } else {
        desiredDx = (toX / dist) * stepDist;
        desiredDy = (toY / dist) * stepDist;
      }
    }

    if (Math.abs(desiredDx) > 1e-5 || Math.abs(desiredDy) > 1e-5) {
      this.player.facing = directionFromDelta(desiredDx, desiredDy, this.player.facing);

      const prevPos = this.player.position;
      const nextPos = moveWithCollision(
        prevPos,
        desiredDx,
        desiredDy,
        PLAYER_RADIUS,
        map,
        this.currentMapBounds,
      );

      const actualDx = nextPos.x - prevPos.x;
      const actualDy = nextPos.y - prevPos.y;
      this.player.position = nextPos;
      this.player.velocity = { x: actualDx / dtSec, y: actualDy / dtSec };

      const movedDist = Math.hypot(actualDx, actualDy);
      if (this.player.moveTarget) {
        if (movedDist < 0.01) {
          this.player.stuckTicks += 1;
          if (this.player.stuckTicks >= 4) {
            this.player.moveTarget = null;
            this.player.stuckTicks = 0;
          }
        } else {
          this.player.stuckTicks = 0;
        }
      }

      this.player.animState =
        this.player.hitTimerMs > 0 ? 'hit' : movedDist > 1e-4 ? 'walk' : 'idle';
    } else {
      this.player.velocity = { x: 0, y: 0 };
      this.player.animState = this.player.hitTimerMs > 0 ? 'hit' : 'idle';
    }

    // Automatic portal entry detection
    this.checkPortalProximity(map);
  }

  private tickGroundZones(): void {
    for (const [zoneId, zone] of this.groundZones.entries()) {
      zone.remainingMs -= SIMULATION_TICK_MS;

      if (!zone.isTelegraph && zone.tickIntervalMs > 0 && zone.remainingMs > 0) {
        zone.nextTickMs -= SIMULATION_TICK_MS;
        if (zone.nextTickMs <= 0) {
          zone.nextTickMs += zone.tickIntervalMs;
          const spell = this.spellsById.get(zone.spellId);
          if (spell && !zone.hostile) {
            this.pulseFriendlyGroundZone(spell, zone.position, zone.radius);
          }
        }
      }

      if (zone.remainingMs <= 0) {
        this.groundZones.delete(zoneId);
      }
    }
  }

  private tickSummons(): void {
    const map = this.getCurrentMap();
    const dtSec = SIMULATION_TICK_MS / 1000;

    for (const [id, summon] of this.summons.entries()) {
      summon.remainingMs -= SIMULATION_TICK_MS;
      if (summon.remainingMs <= 0 || summon.hp <= 0) {
        this.summons.delete(id);
        this.emitLog(`${summon.name} retornou ao éter.`);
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

      this.tickStatusList(summon.statuses, () => {});
      if (this.hasStatus(summon.statuses, 'stunned')) {
        summon.velocity = { x: 0, y: 0 };
        summon.animState = 'hit';
        continue;
      }

      // Support summon heals wounded owner when ready
      if (
        summon.role === 'support' &&
        summon.attackCooldownMs <= 0 &&
        this.player.animState !== 'ko' &&
        this.player.hp < this.player.maxHp * 0.85
      ) {
        this.healPlayer(Math.max(8, Math.round(summon.attackPower * 0.9)));
        summon.attackCooldownMs = summon.attackIntervalMs;
        summon.castAnimMs = 250;
        summon.animState = 'cast';
        continue;
      }

      // Acquire combat target
      let target = summon.commandTargetId ? this.monsters.get(summon.commandTargetId) : undefined;
      if (!target || target.hp <= 0) {
        summon.commandTargetId = null;
        target = this.findNearestAliveMonster(summon.position, 10);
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
            this.currentMapBounds,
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
            const targetDef = this.monstersById.get(target.defId);
            const mult = computeElementMultiplier(summon.element, targetDef);
            const dmg = applyDefenseMitigation(
              summon.attackPower * mult,
              targetDef?.magicDefense ?? 0,
            );
            this.applyDamageToMonster(target, dmg, summon.element, summon.id, false);
            if (summon.role === 'tank' && target.hp > 0) {
              this.applyStatus(target.statuses, target.id, 'taunted', 3000, 0, summon.id);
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
        const distToOwner = distanceVec2(summon.position, this.player.position);
        if (distToOwner > 2.2) {
          const step = SUMMON_MOVE_SPEED * dtSec;
          const dx =
            ((this.player.position.x - summon.position.x) / distToOwner) *
            Math.min(step, distToOwner - 1.6);
          const dy =
            ((this.player.position.y - summon.position.y) / distToOwner) *
            Math.min(step, distToOwner - 1.6);
          const nextPos = moveWithCollision(
            summon.position,
            dx,
            dy,
            SUMMON_RADIUS,
            map,
            this.currentMapBounds,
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

  private tickMonsters(): void {
    const map = this.getCurrentMap();
    const dtSec = SIMULATION_TICK_MS / 1000;

    for (const [id, monster] of this.monsters.entries()) {
      // Despawn KO monsters after brief death animation
      if (monster.hp <= 0) {
        monster.koDespawnMs -= SIMULATION_TICK_MS;
        if (monster.koDespawnMs <= 0) {
          this.monsters.delete(id);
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
      this.tickStatusList(monster.statuses, (status) => {
        if (monster.hp <= 0) return;
        if (status.id === 'burning' || status.id === 'cursed') {
          const elem: ElementType = status.id === 'burning' ? 'fire' : 'shadow';
          this.applyDamageToMonster(monster, status.potency, elem, status.sourceId, false);
        }
      });

      if (monster.hp <= 0) continue;

      if (this.hasStatus(monster.statuses, 'stunned')) {
        this.cancelMonsterTelegraph(monster);
        monster.velocity = { x: 0, y: 0 };
        monster.animState = 'hit';
        continue;
      }

      const def = this.monstersById.get(monster.defId);
      if (!def) continue;

      // Advance active telegraphed ground attack
      if (monster.activeCast && monster.activeCast.isMonsterTelegraph) {
        monster.activeCast.elapsedMs += SIMULATION_TICK_MS;
        monster.velocity = { x: 0, y: 0 };
        monster.animState = 'cast';

        if (monster.activeCast.elapsedMs >= monster.activeCast.totalMs) {
          this.detonateMonsterTelegraph(monster, monster.activeCast);
          monster.activeCast = null;
          monster.animState = 'idle';
        }
        continue;
      }

      // Acquire or validate aggro target
      let target = this.resolveMonsterTarget(monster, def, map);

      if (target) {
        const dist = distanceVec2(monster.position, target.position);
        const leashDist = Math.max(14, def.aggroRadius * 2.2);

        if (
          !this.hasStatus(monster.statuses, 'taunted') &&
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
            this.startMonsterTelegraph(monster, readyTelegraph, target.position);
            continue;
          }

          if (dist > def.attackRange) {
            const speed =
              def.moveSpeed * (this.hasStatus(monster.statuses, 'slowed') ? 0.6 : 1.0);
            const step = speed * dtSec;
            const dx = ((target.position.x - monster.position.x) / dist) * Math.min(step, dist);
            const dy = ((target.position.y - monster.position.y) / dist) * Math.min(step, dist);
            const nextPos = moveWithCollision(
              monster.position,
              dx,
              dy,
              MONSTER_RADIUS,
              map,
              this.currentMapBounds,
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
                this.applyDamageToPlayer(def.attackPower, def.element, monster);
              } else {
                const summon = this.summons.get(target.id);
                if (summon) {
                  this.applyDamageToSummon(summon, def.attackPower, def.element, monster.id);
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
      this.tickMonsterPatrol(monster, def, map, dtSec);
    }
  }

  private tickMonsterPatrol(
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
        const angle = this.rng.nextRange(0, Math.PI * 2);
        const radius = this.rng.nextRange(0.8, 3.2);
        monster.patrolTarget = resolveSafePosition(
          {
            x: monster.homePosition.x + Math.cos(angle) * radius,
            y: monster.homePosition.y + Math.sin(angle) * radius,
          },
          MONSTER_RADIUS,
          map,
          this.currentMapBounds,
        );
      }
      return;
    }

    const dist = distanceVec2(monster.position, monster.patrolTarget);
    const speed = def.moveSpeed * 0.45 * (this.hasStatus(monster.statuses, 'slowed') ? 0.6 : 1.0);
    const step = speed * dtSec;

    if (dist <= Math.max(0.15, step)) {
      monster.patrolTarget = null;
      monster.patrolWaitMs = this.rng.nextInt(1400, 3200);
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
      this.currentMapBounds,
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

  private startMonsterTelegraph(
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

    this.groundZones.set(zoneId, {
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

  private detonateMonsterTelegraph(
    monster: MonsterStateInternal,
    cast: NonNullable<MonsterStateInternal['activeCast']>,
  ): void {
    if (cast.telegraphId) {
      this.groundZones.delete(cast.telegraphId);
    }

    const def = this.monstersById.get(monster.defId);
    const telegraph = def?.telegraphedAttacks.find((t) => t.id === cast.spellId);
    if (telegraph) {
      monster.telegraphCooldowns.set(telegraph.id, telegraph.cooldownMs);
    }

    const center = cast.targetPos ?? monster.position;
    const damage = cast.telegraphDamage ?? def?.attackPower ?? 10;

    if (
      this.player.animState !== 'ko' &&
      distanceVec2(center, this.player.position) <= cast.radius + PLAYER_RADIUS
    ) {
      this.applyDamageToPlayer(damage, cast.element, monster, cast.telegraphStatus);
    }

    for (const summon of this.summons.values()) {
      if (distanceVec2(center, summon.position) <= cast.radius + SUMMON_RADIUS) {
        this.applyDamageToSummon(summon, damage, cast.element, monster.id);
      }
    }
  }

  private cancelMonsterTelegraph(monster: MonsterStateInternal): void {
    if (monster.activeCast?.telegraphId) {
      this.groundZones.delete(monster.activeCast.telegraphId);
    }
    monster.activeCast = null;
  }

  private tickRespawns(): void {
    if (this.pendingRespawns.length === 0) return;

    const map = this.getCurrentMap();
    const stillPending: PendingRespawn[] = [];

    for (const entry of this.pendingRespawns) {
      entry.remainingMs -= SIMULATION_TICK_MS;
      if (entry.remainingMs <= 0) {
        const zone = map.spawnZones.find((z) => z.id === entry.spawnZoneId);
        if (zone) {
          this.spawnMonsterInZone(zone, map);
        }
      } else {
        stillPending.push(entry);
      }
    }

    this.pendingRespawns = stillPending;
  }

  // ---------------------------------------------------------------------------
  // Map Transitions, Spawns & Helpers
  // ---------------------------------------------------------------------------

  private checkPortalProximity(map: MapDef): void {
    // Re-arm portals once the player steps outside their trigger radius
    for (const suppressedId of Array.from(this.player.suppressedPortalIds)) {
      const portal = map.portals.find((p) => p.id === suppressedId);
      if (!portal || distanceVec2(this.player.position, portal.position) > portal.radius + 0.35) {
        this.player.suppressedPortalIds.delete(suppressedId);
      }
    }

    if (this.player.portalCooldownMs > 0) return;

    for (const portal of map.portals) {
      if (this.player.suppressedPortalIds.has(portal.id)) continue;
      if (distanceVec2(this.player.position, portal.position) <= portal.radius) {
        this.transitionToMap(portal.targetMapId, portal.targetSpawn);
        return;
      }
    }
  }

  private transitionToMap(targetMapId: string, targetSpawn: Vec2): void {
    const targetMap = this.mapsById.get(targetMapId);
    if (!targetMap) {
      this.emitLog(`Mapa destino "${targetMapId}" não encontrado.`);
      return;
    }

    this.currentMapId = targetMap.id;
    this.currentMapBounds = computeMapBounds(targetMap);

    const safePos = resolveSafePosition(
      targetSpawn,
      PLAYER_RADIUS,
      targetMap,
      this.currentMapBounds,
    );

    this.player.position = safePos;
    this.player.velocity = { x: 0, y: 0 };
    this.player.moveVector = { x: 0, y: 0 };
    this.player.moveTarget = null;
    this.player.activeCast = null;
    this.player.stuckTicks = 0;
    this.player.portalCooldownMs = 400;
    this.suppressOverlappingPortals(targetMap);

    // Bring active summons to the new map beside the player
    let idx = 0;
    for (const summon of this.summons.values()) {
      idx += 1;
      summon.position = resolveSafePosition(
        { x: safePos.x + idx * 0.9, y: safePos.y + 0.6 },
        SUMMON_RADIUS,
        targetMap,
        this.currentMapBounds,
      );
      summon.velocity = { x: 0, y: 0 };
      summon.commandTargetId = null;
    }

    this.monsters.clear();
    this.groundZones.clear();
    this.pendingRespawns = [];
    this.populateMapSpawns(targetMap);

    this.emitLog(`Você chegou em ${targetMap.name}.`);
  }

  private suppressOverlappingPortals(map: MapDef): void {
    this.player.suppressedPortalIds.clear();
    for (const portal of map.portals) {
      if (distanceVec2(this.player.position, portal.position) <= portal.radius + 0.35) {
        this.player.suppressedPortalIds.add(portal.id);
      }
    }
  }

  private populateMapSpawns(map: MapDef): void {
    for (const zone of map.spawnZones) {
      for (let i = 0; i < zone.maxCount; i++) {
        this.spawnMonsterInZone(zone, map);
      }
    }
  }

  private spawnMonsterInZone(zone: MapSpawnZone, map: MapDef): void {
    const def = this.monstersById.get(zone.monsterId);
    if (!def) return;

    const angle = this.rng.nextRange(0, Math.PI * 2);
    const dist = this.rng.nextRange(0, zone.radius);
    const desired: Vec2 = {
      x: zone.center.x + Math.cos(angle) * dist,
      y: zone.center.y + Math.sin(angle) * dist,
    };
    const safePos = resolveSafePosition(desired, MONSTER_RADIUS, map, this.currentMapBounds);
    const id = this.nextEntityId('mob');

    this.monsters.set(id, {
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
      patrolWaitMs: this.rng.nextInt(800, 2400),
      attackCooldownMs: 0,
      telegraphCooldowns: new Map<string, number>(),
      activeCast: null,
      statuses: [],
      hitTimerMs: 0,
      koDespawnMs: 0,
    });
  }

  private resolveMonsterTarget(
    monster: MonsterStateInternal,
    def: MonsterDef,
    map: MapDef,
  ): { id: string; kind: 'player' | 'summon'; position: Vec2 } | null {
    if (map.isSafeZone) return null;

    // Validate current aggro target
    if (monster.aggroTargetId) {
      if (monster.aggroTargetId === this.player.id && this.player.animState !== 'ko') {
        return { id: this.player.id, kind: 'player', position: this.player.position };
      }
      const summon = this.summons.get(monster.aggroTargetId);
      if (summon && summon.hp > 0) {
        return { id: summon.id, kind: 'summon', position: summon.position };
      }
      monster.aggroTargetId = null;
    }

    if (def.aiArchetype === 'passive_wander' || def.aggroRadius <= 0) {
      return null;
    }

    let best: { id: string; kind: 'player' | 'summon'; position: Vec2; dist: number } | null = null;

    if (this.player.animState !== 'ko') {
      const pDist = distanceVec2(monster.position, this.player.position);
      if (pDist <= def.aggroRadius) {
        best = {
          id: this.player.id,
          kind: 'player',
          position: this.player.position,
          dist: pDist,
        };
      }
    }

    for (const summon of this.summons.values()) {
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

  private findNearestAliveMonster(origin: Vec2, maxRange: number): MonsterStateInternal | undefined {
    let best: MonsterStateInternal | undefined;
    let bestDist = maxRange + MONSTER_RADIUS;

    for (const monster of this.monsters.values()) {
      if (monster.hp <= 0) continue;
      const d = distanceVec2(origin, monster.position);
      if (d <= bestDist) {
        bestDist = d;
        best = monster;
      }
    }
    return best;
  }

  private canPlayerCastSpell(spell: SpellDef): boolean {
    const cls = this.classesById.get(this.player.classId);
    if (!cls) return false;
    return (
      cls.startingSpells.includes(spell.id) ||
      spell.classId === this.player.classId ||
      this.derivedStats.grantedSpellIds.has(spell.id)
    );
  }

  private cancelPlayerCast(reason: string): void {
    if (!this.player.activeCast) return;
    const name = this.player.activeCast.spellName;
    this.player.activeCast = null;
    this.emitLog(`Conjuração de ${name} interrompida por ${reason}.`);
  }

  private healPlayer(amount: number): void {
    if (amount <= 0 || this.player.animState === 'ko') return;
    const before = this.player.hp;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + amount);
    const healed = Math.round(this.player.hp - before);
    if (healed > 0) {
      this.lastTickEvents.push({
        type: 'heal',
        targetId: this.player.id,
        amount: healed,
        position: cloneVec2(this.player.position),
      });
    }
  }

  private applyStatus(
    list: ActiveStatusInternal[],
    targetId: string,
    statusId: StatusEffectId,
    durationMs: number,
    potency: number,
    sourceId: string,
  ): void {
    const existing = list.find((s) => s.id === statusId);
    if (existing) {
      existing.remainingMs = Math.max(existing.remainingMs, durationMs);
      existing.potency = Math.max(existing.potency, potency);
      existing.sourceId = sourceId;
    } else {
      list.push({
        id: statusId,
        remainingMs: durationMs,
        tickAccumulatorMs: 0,
        potency,
        sourceId,
      });
    }
    this.lastTickEvents.push({
      type: 'status_applied',
      targetId,
      statusId,
    });
  }

  private hasStatus(list: ActiveStatusInternal[], statusId: StatusEffectId): boolean {
    return list.some((s) => s.id === statusId && s.remainingMs > 0);
  }

  private removeStatus(list: ActiveStatusInternal[], statusId: StatusEffectId): void {
    const idx = list.findIndex((s) => s.id === statusId);
    if (idx !== -1) list.splice(idx, 1);
  }

  private tickStatusList(
    list: ActiveStatusInternal[],
    onIntervalTick: (status: ActiveStatusInternal) => void,
  ): void {
    for (let i = list.length - 1; i >= 0; i--) {
      const status = list[i];
      if (!status) continue;

      status.remainingMs -= SIMULATION_TICK_MS;
      status.tickAccumulatorMs += SIMULATION_TICK_MS;

      if (status.tickAccumulatorMs >= STATUS_DOT_INTERVAL_MS) {
        status.tickAccumulatorMs -= STATUS_DOT_INTERVAL_MS;
        onIntervalTick(status);
      }

      if (status.remainingMs <= 0) {
        list.splice(i, 1);
      }
    }
  }

  private recomputePlayerDerivedStats(fillVitals: boolean): DerivedPlayerStats {
    const cls = this.classesById.get(this.player.classId);
    if (!cls) {
      throw new Error(`Player class "${this.player.classId}" not found.`);
    }

    const derived = computeDerivedPlayerStats(
      cls,
      this.player.baseLevel,
      this.player.allocatedStats,
      this.player.equipped,
      this.itemsById,
      this.sealsById,
      this.player.castSpeedBuffPercent,
    );

    this.player.maxHp = derived.maxHp;
    this.player.maxMana = derived.maxMana;
    if (fillVitals) {
      this.player.hp = derived.maxHp;
      this.player.mana = derived.maxMana;
    }

    return derived;
  }

  private addInventoryItem(itemId: string, qty: number): void {
    const cur = this.player.inventory.get(itemId) ?? 0;
    this.player.inventory.set(itemId, cur + qty);
  }

  private removeInventoryItem(itemId: string, qty: number): void {
    const cur = this.player.inventory.get(itemId) ?? 0;
    const next = cur - qty;
    if (next <= 0) {
      this.player.inventory.delete(itemId);
    } else {
      this.player.inventory.set(itemId, next);
    }
  }

  private serializeActiveCast(
    cast: PlayerStateInternal['activeCast'],
  ): ActiveCastSnapshot | null {
    if (!cast) return null;
    const progress = cast.totalMs > 0 ? clamp(cast.elapsedMs / cast.totalMs, 0, 1) : 1;
    return {
      spellId: cast.spellId,
      spellName: cast.spellName,
      element: cast.element,
      progress,
      remainingMs: Math.max(0, Math.round(cast.totalMs - cast.elapsedMs)),
      ...(cast.targetPos ? { targetPos: cloneVec2(cast.targetPos) } : {}),
      radius: cast.radius,
    };
  }

  private emitLog(message: string): void {
    this.lastTickEvents.push({ type: 'system_log', message });
  }

  private nextEntityId(prefix: string): string {
    const id = `${prefix}-${this.entityIdCounter}`;
    this.entityIdCounter += 1;
    return id;
  }

  private indexContent(content: ContentBundle): void {
    for (const h of content.houses.houses) this.housesById.set(h.id, h);
    for (const c of content.classes.classes) this.classesById.set(c.id, c);
    for (const s of content.spells.spells) this.spellsById.set(s.id, s);
    for (const m of content.monsters.monsters) this.monstersById.set(m.id, m);
    for (const s of content.seals.seals) this.sealsById.set(s.id, s);
    for (const i of content.items.items) this.itemsById.set(i.id, i);
    for (const r of content.items.alchemyRecipes) this.recipesById.set(r.id, r);
    for (const m of content.maps.maps) this.mapsById.set(m.id, m);
  }

  private resolveInitialMap(mapId?: string): MapDef {
    if (mapId) {
      const requested = this.mapsById.get(mapId);
      if (requested) return requested;
    }
    return this.findSafeZoneMap() ?? this.content.maps.maps[0]!;
  }

  private findSafeZoneMap(): MapDef | undefined {
    for (const map of this.mapsById.values()) {
      if (map.isSafeZone) return map;
    }
    return undefined;
  }

  private resolveInitialClass(classId?: ClassId): ClassDef {
    if (classId) {
      const requested = this.classesById.get(classId);
      if (requested) return requested;
    }
    return this.classesById.get('iniciado') ?? this.content.classes.classes[0]!;
  }

  private resolveInitialHouse(houseId?: HouseId): HouseDef {
    if (houseId) {
      const requested = this.housesById.get(houseId);
      if (requested) return requested;
    }
    return this.content.houses.houses[0]!;
  }
}

function roundMetric(value: number): number {
  return Math.max(0, Math.round(value * 100) / 100);
}

function cloneCombatEvent(ev: CombatEvent): CombatEvent {
  switch (ev.type) {
    case 'damage':
      return { ...ev, position: cloneVec2(ev.position) };
    case 'heal':
      return { ...ev, position: cloneVec2(ev.position) };
    case 'status_applied':
      return { ...ev };
    case 'level_up':
      return { ...ev };
    case 'loot_gained':
      return { ...ev };
    case 'system_log':
      return { ...ev };
  }
}
