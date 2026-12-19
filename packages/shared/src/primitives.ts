import { z } from 'zod';

export const SIMULATION_TICK_HZ = 20;
export const SIMULATION_TICK_MS = 1000 / SIMULATION_TICK_HZ;

export const Vec2Schema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});
export type Vec2 = z.infer<typeof Vec2Schema>;

export const Direction4Schema = z.enum(['south', 'north', 'east', 'west']);
export type Direction4 = z.infer<typeof Direction4Schema>;

export const ElementTypeSchema = z.enum([
  'neutral',
  'fire',
  'ice',
  'lightning',
  'earth',
  'light',
  'shadow',
]);
export type ElementType = z.infer<typeof ElementTypeSchema>;

export const HouseIdSchema = z.enum([
  'brasa-viva',
  'coruja-cinza',
  'raiz-funda',
  'veu-de-obsidiana',
]);
export type HouseId = z.infer<typeof HouseIdSchema>;

export const ClassIdSchema = z.enum([
  'iniciado',
  'guardiao-egide',
  'elementalista',
  'ocultista',
  'taumaturgo',
  'invocador',
]);
export type ClassId = z.infer<typeof ClassIdSchema>;

export const StatKeySchema = z.enum(['int', 'vig', 'des', 'sab', 'sor']);
export type StatKey = z.infer<typeof StatKeySchema>;

export const StatsBlockSchema = z.object({
  int: z.number().int().min(1),
  vig: z.number().int().min(1),
  des: z.number().int().min(1),
  sab: z.number().int().min(1),
  sor: z.number().int().min(1),
});
export type StatsBlock = z.infer<typeof StatsBlockSchema>;

export const EquipSlotSchema = z.enum([
  'main_focus',
  'off_focus',
  'cloak',
  'hat',
  'accessory_1',
  'accessory_2',
]);
export type EquipSlot = z.infer<typeof EquipSlotSchema>;

export const StatusEffectIdSchema = z.enum([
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
export type StatusEffectId = z.infer<typeof StatusEffectIdSchema>;

export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor hex inválida (#RRGGBB)');
