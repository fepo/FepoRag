import type {
  ClientCommand,
  ContentBundle,
  EntitySnapshot,
  Vec2,
  WorldSnapshot,
} from '@feporag/shared';

export interface RendererCallbacks {
  onGroundClick: (worldPos: Vec2) => void;
  onEntityClick: (entityId: string, kind: EntitySnapshot['kind']) => void;
  onGroundHover?: (worldPos: Vec2 | null) => void;
}

export interface Hd2dRendererHandle {
  updateSnapshot: (snapshot: WorldSnapshot) => void;
  setTargetingOverlay: (spellId: string | null, radius: number, colorHex: string) => void;
  setSelectedTarget: (entityId: string | null) => void;
  dispose: () => void;
}

export type MountHd2dRendererFn = (
  container: HTMLElement,
  content: ContentBundle,
  callbacks: RendererCallbacks,
) => Hd2dRendererHandle;

export interface HudOverlayProps {
  content: ContentBundle;
  snapshot: WorldSnapshot | null;
  selectedTargetId: string | null;
  targetingSpellId: string | null;
  onSelectTargetingSpell: (spellId: string | null) => void;
  onSendCommand: (command: ClientCommand) => void;
  onSaveNow: () => Promise<void>;
  onResetSave: () => Promise<void>;
  onExportSave: () => string;
  onImportSave: (json: string) => Promise<void>;
  saveStatus: string;
  audioMuted: boolean;
  onToggleAudioMute: () => void;
}
