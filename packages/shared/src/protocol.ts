import { z } from 'zod';
import {
  ClassIdSchema,
  Direction4Schema,
  ElementTypeSchema,
  EquipSlotSchema,
  HouseIdSchema,
  StatKeySchema,
  StatsBlockSchema,
  StatusEffectIdSchema,
  Vec2Schema,
} from './primitives.js';

export const ClientCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('move_vector'),
    vx: z.number().min(-1).max(1),
    vy: z.number().min(-1).max(1),
  }),
  z.object({
    type: z.literal('move_to'),
    target: Vec2Schema,
  }),
  z.object({
    type: z.literal('stop_move'),
  }),
  z.object({
    type: z.literal('cast_spell'),
    spellId: z.string().min(2),
    targetEntityId: z.string().optional(),
    targetPos: Vec2Schema.optional(),
  }),
  z.object({
    type: z.literal('select_house'),
    houseId: HouseIdSchema,
  }),
  z.object({
    type: z.literal('select_class'),
    classId: ClassIdSchema,
  }),
  z.object({
    type: z.literal('allocate_stat'),
    stat: StatKeySchema,
    amount: z.number().int().min(1).max(10).default(1),
  }),
  z.object({
    type: z.literal('equip_item'),
    itemId: z.string().min(2),
    slot: EquipSlotSchema,
  }),
  z.object({
    type: z.literal('socket_seal'),
    sealId: z.string().min(2),
    slot: EquipSlotSchema,
  }),
  z.object({
    type: z.literal('use_item'),
    itemId: z.string().min(2),
  }),
  z.object({
    type: z.literal('craft_recipe'),
    recipeId: z.string().min(2),
  }),
  z.object({
    type: z.literal('interact_npc'),
    npcId: z.string().min(2),
  }),
  z.object({
    type: z.literal('use_portal'),
    portalId: z.string().min(2),
  }),
]);
export type ClientCommand = z.infer<typeof ClientCommandSchema>;

export const ActiveCastSnapshotSchema = z.object({
  spellId: z.string(),
  spellName: z.string(),
  element: ElementTypeSchema,
  progress: z.number().min(0).max(1),
  remainingMs: z.number().min(0),
  targetPos: Vec2Schema.optional(),
  radius: z.number().min(0).default(0),
});
export type ActiveCastSnapshot = z.infer<typeof ActiveCastSnapshotSchema>;

export const ActiveStatusSnapshotSchema = z.object({
  id: StatusEffectIdSchema,
  remainingMs: z.number().min(0),
});

export const EntitySnapshotSchema = z.object({
  id: z.string(),
  kind: z.enum(['player', 'monster', 'summon', 'npc']),
  defId: z.string(),
  name: z.string(),
  position: Vec2Schema,
  velocity: Vec2Schema,
  facing: Direction4Schema,
  animState: z.enum(['idle', 'walk', 'cast', 'hit', 'ko', 'sit']),
  hp: z.number().min(0),
  maxHp: z.number().positive(),
  mana: z.number().min(0),
  maxMana: z.number().min(0),
  shield: z.number().min(0).default(0),
  houseId: HouseIdSchema.optional(),
  classId: ClassIdSchema.optional(),
  ownerId: z.string().optional(),
  activeCast: ActiveCastSnapshotSchema.nullable().default(null),
  statuses: z.array(ActiveStatusSnapshotSchema).default([]),
});
export type EntitySnapshot = z.infer<typeof EntitySnapshotSchema>;

export const GroundZoneSnapshotSchema = z.object({
  id: z.string(),
  sourceEntityId: z.string(),
  spellId: z.string(),
  element: ElementTypeSchema,
  hostile: z.boolean(),
  position: Vec2Schema,
  radius: z.number().positive(),
  remainingMs: z.number().min(0),
  isTelegraph: z.boolean().default(false),
});
export type GroundZoneSnapshot = z.infer<typeof GroundZoneSnapshotSchema>;

export const CombatEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('damage'),
    targetId: z.string(),
    sourceId: z.string(),
    amount: z.number(),
    element: ElementTypeSchema,
    isCrit: z.boolean(),
    comboName: z.string().optional(),
    position: Vec2Schema,
  }),
  z.object({
    type: z.literal('heal'),
    targetId: z.string(),
    amount: z.number(),
    position: Vec2Schema,
  }),
  z.object({
    type: z.literal('status_applied'),
    targetId: z.string(),
    statusId: StatusEffectIdSchema,
  }),
  z.object({
    type: z.literal('level_up'),
    entityId: z.string(),
    baseLevel: z.number().int(),
    jobLevel: z.number().int(),
  }),
  z.object({
    type: z.literal('loot_gained'),
    itemId: z.string(),
    qty: z.number().int().positive(),
    isSeal: z.boolean(),
  }),
  z.object({
    type: z.literal('system_log'),
    message: z.string(),
  }),
]);
export type CombatEvent = z.infer<typeof CombatEventSchema>;

export const InventoryEntrySchema = z.object({
  itemId: z.string(),
  qty: z.number().int().positive(),
});

export const EquippedGearSchema = z.object({
  itemId: z.string(),
  seals: z.array(z.string()).default([]),
});

export const PlayerProgressionSnapshotSchema = z.object({
  baseLevel: z.number().int().min(1),
  jobLevel: z.number().int().min(1),
  xpBase: z.number().int().min(0),
  xpBaseNext: z.number().int().positive(),
  xpJob: z.number().int().min(0),
  xpJobNext: z.number().int().positive(),
  statPointsAvailable: z.number().int().min(0),
  stats: StatsBlockSchema,
  cooldownsRemainingMs: z.record(z.string(), z.number().min(0)),
  inventory: z.array(InventoryEntrySchema),
  sealsOwned: z.array(z.string()),
  equipped: z.record(EquipSlotSchema, EquippedGearSchema),
});
export type PlayerProgressionSnapshot = z.infer<typeof PlayerProgressionSnapshotSchema>;

export const WorldSnapshotSchema = z.object({
  tick: z.number().int().min(0),
  serverTimeMs: z.number().int().min(0),
  dayTimeNormalized: z.number().min(0).max(1),
  mapId: z.string(),
  selfPlayerId: z.string(),
  entities: z.array(EntitySnapshotSchema),
  groundZones: z.array(GroundZoneSnapshotSchema),
  progression: PlayerProgressionSnapshotSchema,
  events: z.array(CombatEventSchema),
});
export type WorldSnapshot = z.infer<typeof WorldSnapshotSchema>;

export type SnapshotListener = (snapshot: WorldSnapshot) => void;

/**
 * Ponte única entre o cliente visual HD-2D e a simulação autoritativa.
 * - Modo Offline (Fase 1): InProcessTransport rodando packages/game-core localmente.
 * - Modo Online (Fase 2): WebSocketTransport conectando ao servidor dedicado.
 */
export interface GameTransport {
  readonly mode: 'in-process' | 'websocket';
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  sendCommand(command: ClientCommand): void;
  onSnapshot(listener: SnapshotListener): () => void;
  getLatestSnapshot(): WorldSnapshot | null;
}
