import type {
  ClassId,
  Direction4,
  ElementType,
  EquipSlot,
  HouseId,
  StatsBlock,
  StatusEffectId,
  Vec2,
} from '@feporag/shared';

export interface ActiveStatusInternal {
  id: StatusEffectId;
  remainingMs: number;
  tickAccumulatorMs: number;
  potency: number;
  sourceId: string;
}

export interface ActiveCastInternal {
  spellId: string;
  spellName: string;
  element: ElementType;
  totalMs: number;
  elapsedMs: number;
  targetEntityId?: string;
  targetPos?: Vec2;
  radius: number;
  isMonsterTelegraph?: boolean;
  telegraphId?: string;
  telegraphDamage?: number;
  telegraphStatus?: StatusEffectId;
}

export interface EquippedSlotInternal {
  itemId: string;
  seals: string[];
}

export interface PlayerStateInternal {
  id: string;
  name: string;
  houseId: HouseId;
  classId: ClassId;
  position: Vec2;
  velocity: Vec2;
  facing: Direction4;
  animState: 'idle' | 'walk' | 'cast' | 'hit' | 'ko' | 'sit';
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  shield: number;
  reflectPercent: number;
  baseLevel: number;
  jobLevel: number;
  xpBase: number;
  xpJob: number;
  statPointsAvailable: number;
  allocatedStats: StatsBlock;
  inventory: Map<string, number>;
  sealsOwned: string[];
  equipped: Partial<Record<EquipSlot, EquippedSlotInternal>>;
  cooldownsRemainingMs: Map<string, number>;
  activeCast: ActiveCastInternal | null;
  statuses: ActiveStatusInternal[];
  moveVector: Vec2;
  moveTarget: Vec2 | null;
  stuckTicks: number;
  hitTimerMs: number;
  koRespawnMs: number;
  lastCombatMs: number;
  castSpeedBuffPercent: number;
  castSpeedBuffRemainingMs: number;
  portalCooldownMs: number;
  suppressedPortalIds: Set<string>;
}

export interface MonsterStateInternal {
  id: string;
  defId: string;
  name: string;
  spawnZoneId: string;
  homePosition: Vec2;
  position: Vec2;
  velocity: Vec2;
  facing: Direction4;
  animState: 'idle' | 'walk' | 'cast' | 'hit' | 'ko' | 'sit';
  hp: number;
  maxHp: number;
  shield: number;
  aggroTargetId: string | null;
  patrolTarget: Vec2 | null;
  patrolWaitMs: number;
  attackCooldownMs: number;
  telegraphCooldowns: Map<string, number>;
  activeCast: ActiveCastInternal | null;
  statuses: ActiveStatusInternal[];
  hitTimerMs: number;
  koDespawnMs: number;
}

export interface SummonStateInternal {
  id: string;
  defId: string;
  name: string;
  ownerId: string;
  role: 'tank' | 'dps' | 'support';
  element: ElementType;
  position: Vec2;
  velocity: Vec2;
  facing: Direction4;
  animState: 'idle' | 'walk' | 'cast' | 'hit' | 'ko' | 'sit';
  hp: number;
  maxHp: number;
  attackPower: number;
  attackRange: number;
  attackIntervalMs: number;
  attackCooldownMs: number;
  remainingMs: number;
  commandTargetId: string | null;
  statuses: ActiveStatusInternal[];
  hitTimerMs: number;
  castAnimMs: number;
}

export interface GroundZoneInternal {
  id: string;
  sourceEntityId: string;
  spellId: string;
  element: ElementType;
  hostile: boolean;
  position: Vec2;
  radius: number;
  remainingMs: number;
  tickIntervalMs: number;
  nextTickMs: number;
  isTelegraph: boolean;
  damageOverride?: number;
  appliesStatusOverride?: StatusEffectId;
}

export interface PendingRespawn {
  spawnZoneId: string;
  monsterId: string;
  remainingMs: number;
}

export interface GameEngineOptions {
  seed?: number;
  playerId?: string;
  playerName?: string;
  startingMapId?: string;
  startingHouseId?: HouseId;
  startingClassId?: ClassId;
  startingStatPoints?: number;
  dayCycleDurationMs?: number;
  initialDayTime?: number;
}

/**
 * Pure JSON-serializable state snapshot for local saves (IndexedDB / JSON export).
 */
export interface GameSaveState {
  version: 1;
  tick: number;
  serverTimeMs: number;
  dayTimeNormalized: number;
  rngState: number;
  mapId: string;
  player: {
    id: string;
    name: string;
    houseId: HouseId;
    classId: ClassId;
    position: Vec2;
    facing: Direction4;
    hp: number;
    mana: number;
    baseLevel: number;
    jobLevel: number;
    xpBase: number;
    xpJob: number;
    statPointsAvailable: number;
    allocatedStats: StatsBlock;
    inventory: Array<{ itemId: string; qty: number }>;
    sealsOwned: string[];
    equipped: Partial<Record<EquipSlot, EquippedSlotInternal>>;
    cooldownsRemainingMs: Record<string, number>;
  };
}
