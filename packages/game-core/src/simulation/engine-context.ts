import { SIMULATION_TICK_MS, type ActiveCastSnapshot, type ClassDef, type ClassId, type ClientCommand, type CombatEvent, type ContentBundle, type HouseDef, type HouseId, type ItemDef, type MapDef, type MapSpawnZoneSchema, type MonsterDef, type SealDef, type SpellDef, type StatusEffectId, type Vec2 } from '@feporag/shared';
import type { z } from 'zod';
import { computeDerivedPlayerStats, HOSTILE_STATUSES, type DerivedPlayerStats } from './formulas.js';
import { clamp, cloneVec2, distanceVec2, type MapBounds } from './math.js';
import { SeededRng } from './rng.js';
import type { ActiveStatusInternal, GroundZoneInternal, MonsterStateInternal, PendingRespawn, PlayerStateInternal, SummonStateInternal } from './types.js';

export const PLAYER_RADIUS = 0.4;
export const MONSTER_RADIUS = 0.45;
export const SUMMON_RADIUS = 0.35;
export const PLAYER_BASE_MOVE_SPEED = 4.8;
export const SUMMON_MOVE_SPEED = 5.4;
export const DEFAULT_DAY_CYCLE_MS = 600_000;
export const STATUS_DOT_INTERVAL_MS = 1000;
export const PLAYER_KO_RESPAWN_MS = 2000;
export const MONSTER_KO_DESPAWN_MS = 500;
export const COMBAT_REGEN_DELAY_MS = 4000;
export const MAX_ACTIVE_SUMMONS = 3;

export { HOSTILE_STATUSES };

export const VALID_STATUS_IDS: ReadonlySet<string> = new Set<StatusEffectId>([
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


export type MapSpawnZone = z.infer<typeof MapSpawnZoneSchema>;

export interface EngineState {
  content: ContentBundle;
  housesById: Map<HouseId, HouseDef>;
  classesById: Map<ClassId, ClassDef>;
  spellsById: Map<string, SpellDef>;
  monstersById: Map<string, MonsterDef>;
  sealsById: Map<string, SealDef>;
  itemsById: Map<string, ItemDef>;
  recipesById: Map<string, ContentBundle['items']['alchemyRecipes'][number]>;
  mapsById: Map<string, MapDef>;
  rng: SeededRng;
  dayCycleDurationMs: number;
  commandQueue: ClientCommand[];
  tick: number;
  serverTimeMs: number;
  accumulatorMs: number;
  dayTimeNormalized: number;
  entityIdCounter: number;
  currentMapId: string;
  currentMapBounds: MapBounds;
  player: PlayerStateInternal;
  derivedStats: DerivedPlayerStats;
  monsters: Map<string, MonsterStateInternal>;
  summons: Map<string, SummonStateInternal>;
  groundZones: Map<string, GroundZoneInternal>;
  pendingRespawns: PendingRespawn[];
  lastTickEvents: CombatEvent[];
}

export function findNearestAliveMonster(ctx: EngineState, origin: Vec2, maxRange: number): MonsterStateInternal | undefined {
  let best: MonsterStateInternal | undefined;
  let bestDist = maxRange + MONSTER_RADIUS;

  for (const monster of ctx.monsters.values()) {
    if (monster.hp <= 0) continue;
    const d = distanceVec2(origin, monster.position);
    if (d <= bestDist) {
      bestDist = d;
      best = monster;
    }
  }
  return best;
}

export function canPlayerCastSpell(ctx: EngineState, spell: SpellDef): boolean {
  const cls = ctx.classesById.get(ctx.player.classId);
  if (!cls) return false;
  return (
    cls.startingSpells.includes(spell.id) ||
    spell.classId === ctx.player.classId ||
    ctx.derivedStats.grantedSpellIds.has(spell.id)
  );
}

export function cancelPlayerCast(ctx: EngineState, reason: string): void {
  if (!ctx.player.activeCast) return;
  const name = ctx.player.activeCast.spellName;
  ctx.player.activeCast = null;
  emitLog(ctx, `Conjuração de ${name} interrompida por ${reason}.`);
}

export function healPlayer(ctx: EngineState, amount: number): void {
  if (amount <= 0 || ctx.player.animState === 'ko') return;
  const before = ctx.player.hp;
  ctx.player.hp = Math.min(ctx.player.maxHp, ctx.player.hp + amount);
  const healed = Math.round(ctx.player.hp - before);
  if (healed > 0) {
    ctx.lastTickEvents.push({
      type: 'heal',
      targetId: ctx.player.id,
      amount: healed,
      position: cloneVec2(ctx.player.position),
    });
  }
}

export function healSummon(ctx: EngineState, summon: SummonStateInternal, amount: number): void {
  if (amount <= 0 || summon.hp <= 0) return;
  const before = summon.hp;
  summon.hp = Math.min(summon.maxHp, summon.hp + amount);
  const healed = Math.round(summon.hp - before);
  if (healed > 0) {
    ctx.lastTickEvents.push({
      type: 'heal',
      targetId: summon.id,
      amount: healed,
      position: cloneVec2(summon.position),
    });
  }
}

export function applyStatus(
  ctx: EngineState,
  list: ActiveStatusInternal[],
  targetId: string,
  statusId: StatusEffectId,
  durationMs: number,
  potency: number,
  sourceId: string,
): void {
  // Sanctuary purifies active curse on the blessed target
  if (statusId === 'sanctuary' && hasStatus(ctx, list, 'cursed')) {
    removeStatus(ctx, list, 'cursed');
    if (targetId === ctx.player.id) {
      emitLog(ctx, 'A luz do Santuário purificou sua maldição!');
    }
  }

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
  ctx.lastTickEvents.push({
    type: 'status_applied',
    targetId,
    statusId,
  });
}

export function hasStatus(ctx: EngineState, list: ActiveStatusInternal[], statusId: StatusEffectId): boolean {
  return list.some((s) => s.id === statusId && s.remainingMs > 0);
}

export function removeStatus(ctx: EngineState, list: ActiveStatusInternal[], statusId: StatusEffectId): void {
  const idx = list.findIndex((s) => s.id === statusId);
  if (idx !== -1) list.splice(idx, 1);
}

export function tickStatusList(
  ctx: EngineState,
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

export function recomputePlayerDerivedStats(ctx: EngineState, fillVitals: boolean): DerivedPlayerStats {
  const cls = ctx.classesById.get(ctx.player.classId);
  if (!cls) {
    throw new Error(`Player class "${ctx.player.classId}" not found.`);
  }

  const derived = computeDerivedPlayerStats(
    cls,
    ctx.player.baseLevel,
    ctx.player.allocatedStats,
    ctx.player.equipped,
    ctx.itemsById,
    ctx.sealsById,
    ctx.player.castSpeedBuffPercent,
  );

  ctx.player.maxHp = derived.maxHp;
  ctx.player.maxMana = derived.maxMana;
  if (fillVitals) {
    ctx.player.hp = derived.maxHp;
    ctx.player.mana = derived.maxMana;
  }

  return derived;
}

export function addInventoryItem(ctx: EngineState, itemId: string, qty: number): void {
  const cur = ctx.player.inventory.get(itemId) ?? 0;
  ctx.player.inventory.set(itemId, cur + qty);
}

export function removeInventoryItem(ctx: EngineState, itemId: string, qty: number): void {
  const cur = ctx.player.inventory.get(itemId) ?? 0;
  const next = cur - qty;
  if (next <= 0) {
    ctx.player.inventory.delete(itemId);
  } else {
    ctx.player.inventory.set(itemId, next);
  }
}

export function serializeActiveCast(
  ctx: EngineState,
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

export function emitLog(ctx: EngineState, message: string): void {
  ctx.lastTickEvents.push({ type: 'system_log', message });
}

export function nextEntityId(ctx: EngineState, prefix: string): string {
  const id = `${prefix}-${ctx.entityIdCounter}`;
  ctx.entityIdCounter += 1;
  return id;
}

export function indexContent(ctx: EngineState, content: ContentBundle): void {
  for (const h of content.houses.houses) ctx.housesById.set(h.id, h);
  for (const c of content.classes.classes) ctx.classesById.set(c.id, c);
  for (const s of content.spells.spells) ctx.spellsById.set(s.id, s);
  for (const m of content.monsters.monsters) ctx.monstersById.set(m.id, m);
  for (const s of content.seals.seals) ctx.sealsById.set(s.id, s);
  for (const i of content.items.items) ctx.itemsById.set(i.id, i);
  for (const r of content.items.alchemyRecipes) ctx.recipesById.set(r.id, r);
  for (const m of content.maps.maps) ctx.mapsById.set(m.id, m);
}

export function resolveInitialClass(ctx: EngineState, classId?: ClassId): ClassDef {
  if (classId) {
    const requested = ctx.classesById.get(classId);
    if (requested) return requested;
  }
  return ctx.classesById.get('iniciado') ?? ctx.content.classes.classes[0]!;
}

export function resolveInitialHouse(ctx: EngineState, houseId?: HouseId): HouseDef {
  if (houseId) {
    const requested = ctx.housesById.get(houseId);
    if (requested) return requested;
  }
  return ctx.content.houses.houses[0]!;
}


export function roundMetric(value: number): number {
  return Math.max(0, Math.round(value * 100) / 100);
}

export function cloneCombatEvent(ev: CombatEvent): CombatEvent {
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

