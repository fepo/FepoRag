import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ClassDef,
  CombatEvent,
  ElementType,
  EntitySnapshot,
  EquipSlot,
  ItemDef,
  SealDef,
  SpellDef,
  StatKey,
  StatusEffectId,
} from '@feporag/shared';
import {
  AlertTriangle,
  Backpack,
  Check,
  Clock,
  Compass,
  Crosshair,
  Crown,
  Download,
  Flame,
  FlaskConical,
  Gem,
  MessageSquare,
  Moon,
  Mountain,
  RotateCcw,
  Save,
  ScrollText,
  Shield,
  Sliders,
  Snowflake,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Sword,
  Upload,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { HudOverlayProps } from '../client-contracts';
import './hud.css';

type DrawerId = 'house_class' | 'attributes' | 'inventory' | 'system' | null;
type InventoryTabId = 'gear' | 'seals' | 'alchemy';

interface LogEntry {
  id: number;
  kind:
    | 'damage-dealt'
    | 'damage-combo'
    | 'damage-taken'
    | 'heal'
    | 'loot'
    | 'seal'
    | 'level-up'
    | 'dialogue'
    | 'system';
  text: string;
}

const EQUIP_SLOTS: ReadonlyArray<{ slot: EquipSlot; label: string }> = [
  { slot: 'main_focus', label: 'Foco Principal' },
  { slot: 'off_focus', label: 'Foco Secundário' },
  { slot: 'cloak', label: 'Capa / Veste' },
  { slot: 'hat', label: 'Chapéu / Adorno' },
  { slot: 'accessory_1', label: 'Acessório 1' },
  { slot: 'accessory_2', label: 'Acessório 2' },
];

const EQUIP_SLOT_LABELS: Record<EquipSlot, string> = {
  main_focus: 'Foco Principal',
  off_focus: 'Foco Secundário',
  cloak: 'Capa / Veste',
  hat: 'Chapéu / Adorno',
  accessory_1: 'Acessório 1',
  accessory_2: 'Acessório 2',
};

const STAT_META: ReadonlyArray<{
  key: StatKey;
  code: string;
  name: string;
  tip: string;
}> = [
  {
    key: 'int',
    code: 'INT',
    name: 'Intelecto',
    tip: 'Escala o dano de feitiços elementais e o poder ofensivo dos familiares.',
  },
  {
    key: 'vig',
    code: 'VIG',
    name: 'Vigor',
    tip: '+14 HP Máx, Defesa Mágica, regeneração de HP e força dos Escudos/Égide.',
  },
  {
    key: 'des',
    code: 'DES',
    name: 'Destreza',
    tip: 'Reduz o tempo de conjuração (Cast Time) e agiliza o ritmo dos feitiços.',
  },
  {
    key: 'sab',
    code: 'SAB',
    name: 'Sabedoria',
    tip: '+10 Mana Máx, regeneração de Mana, Defesa Mágica e vigor dos familiares.',
  },
  {
    key: 'sor',
    code: 'SOR',
    name: 'Sorte',
    tip: 'Aumenta chance e dano de Crítico e a taxa de aplicar efeitos elementais.',
  },
];

const ELEMENT_META: Record<ElementType, { label: string; color: string }> = {
  neutral: { label: 'Arcano', color: '#c084fc' },
  fire: { label: 'Fogo', color: '#fb923c' },
  ice: { label: 'Gelo', color: '#38bdf8' },
  lightning: { label: 'Raio', color: '#facc15' },
  earth: { label: 'Terra', color: '#4ade80' },
  light: { label: 'Luz', color: '#fde047' },
  shadow: { label: 'Sombra', color: '#a855f7' },
};

const STATUS_META: Record<StatusEffectId, { label: string; color: string }> = {
  soaked_chilled: { label: 'Encharcado', color: '#38bdf8' },
  burning: { label: 'Em Chamas', color: '#f97316' },
  shocked: { label: 'Eletrizado', color: '#facc15' },
  cursed: { label: 'Marcado', color: '#c084fc' },
  taunted: { label: 'Provocado', color: '#fb7185' },
  slowed: { label: 'Lento', color: '#94a3b8' },
  shielded: { label: 'Escudo', color: '#60a5fa' },
  sanctuary: { label: 'Santuário', color: '#34d399' },
  stunned: { label: 'Atordoado', color: '#fde047' },
};

const TARGET_MODE_LABELS: Record<SpellDef['targetMode'], string> = {
  single_target: 'Alvo Único',
  ground_aoe: 'Área no Chão',
  self_aura: 'Aura Própria',
  summon: 'Invocação',
  command: 'Comando',
};

const CLASS_ROLE_LABELS: Record<ClassDef['role'], string> = {
  novice: 'Iniciado',
  dps_burst: 'DPS Elemental',
  tank: 'Guardião / Tank',
  summoner: 'Invocador',
  dps_curse: 'Maldições',
  support: 'Suporte / Cura',
};

const SEAL_TRIGGER_LABELS: Record<SealDef['trigger'], string> = {
  passive: 'Passivo',
  onCast: 'Ao Conjurar',
  onHit: 'Ao Acertar',
  onBlock: 'Ao Bloquear',
  onSummon: 'Ao Invocar',
  grantSpell: 'Concede Feitiço',
};

const ITEM_CATEGORY_LABELS: Record<ItemDef['category'], string> = {
  equipment: 'Equipamento',
  consumable: 'Consumível',
  reagent: 'Reagente',
  fragment: 'Fragmento',
};

const NPC_ROLE_LABELS: Record<string, string> = {
  class_mentor: 'Mentor de Disciplinas',
  house_warden: 'Guardião de Casa',
  alchemist: 'Mestra de Alquimia',
  seal_curator: 'Curador de Runas & Selos',
  quest: 'Acadêmico',
};

const QUICK_POTIONS: ReadonlyArray<{
  itemId: string;
  keyLabel: string;
  shortName: string;
  color: string;
}> = [
  {
    itemId: 'pocao_vitalidade_menor',
    keyLabel: '5',
    shortName: 'Vitalidade',
    color: '#ef4444',
  },
  {
    itemId: 'pocao_eter_menor',
    keyLabel: '6',
    shortName: 'Éter',
    color: '#3b82f6',
  },
  {
    itemId: 'elixir_conjura_veloz',
    keyLabel: '7',
    shortName: 'Elixir',
    color: '#c084fc',
  },
];

function stopHudEvent(e: React.SyntheticEvent): void {
  e.stopPropagation();
}

function formatDayPhase(dayTimeNormalized: number): {
  phase: 'Amanhecer' | 'Dia' | 'Crepúsculo' | 'Noite';
  clockText: string;
} {
  const norm = ((dayTimeNormalized % 1) + 1) % 1;
  const totalMinutes = Math.floor(norm * 24 * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const clockText = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;

  if (norm >= 0.22 && norm < 0.3) {
    return { phase: 'Amanhecer', clockText };
  }
  if (norm >= 0.3 && norm < 0.68) {
    return { phase: 'Dia', clockText };
  }
  if (norm >= 0.68 && norm < 0.78) {
    return { phase: 'Crepúsculo', clockText };
  }
  return { phase: 'Noite', clockText };
}

function renderDayIcon(phase: 'Amanhecer' | 'Dia' | 'Crepúsculo' | 'Noite'): React.ReactNode {
  switch (phase) {
    case 'Amanhecer':
      return <Sunrise size={13} color="#fdba74" />;
    case 'Dia':
      return <Sun size={13} color="#fde047" />;
    case 'Crepúsculo':
      return <Sunset size={13} color="#fb923c" />;
    case 'Noite':
      return <Moon size={13} color="#93c5fd" />;
  }
}

function renderElementIcon(element: ElementType, size = 15): React.ReactNode {
  switch (element) {
    case 'fire':
      return <Flame size={size} />;
    case 'ice':
      return <Snowflake size={size} />;
    case 'lightning':
      return <Zap size={size} />;
    case 'earth':
      return <Mountain size={size} />;
    case 'light':
      return <Shield size={size} />;
    case 'shadow':
      return <Moon size={size} />;
    case 'neutral':
      return <Sparkles size={size} />;
  }
}

function formatSec(ms: number): string {
  const sec = Math.max(0, ms) / 1000;
  return sec >= 10 ? `${Math.ceil(sec)}s` : `${sec.toFixed(1)}s`;
}

function formatItemStatsSummary(item: ItemDef): string {
  const parts: string[] = [];
  if (item.magicPower > 0) parts.push(`+${item.magicPower} Magia`);
  if (item.defense > 0) parts.push(`+${item.defense} Def`);
  if (item.castSpeedBonus > 0) parts.push(`-${Math.round(item.castSpeedBonus * 100)}% Cast`);
  for (const stat of STAT_META) {
    const val = item.statBonuses[stat.key];
    if (val) parts.push(`+${val} ${stat.code}`);
  }
  return parts.join(' · ');
}

function getShortSpellLabel(name: string): string {
  return name.replace(/^Invocar:\s*/i, '').replace(/^Comando:\s*/i, '');
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  content,
  snapshot,
  selectedTargetId,
  targetingSpellId,
  onSelectTargetingSpell,
  onSendCommand,
  onSaveNow,
  onResetSave,
  onExportSave,
  onImportSave,
  saveStatus,
  audioMuted,
  onToggleAudioMute,
}) => {
  const [activeDrawer, setActiveDrawer] = useState<DrawerId>(null);
  const [inventoryTab, setInventoryTab] = useState<InventoryTabId>('gear');
  const [hoveredSpellId, setHoveredSpellId] = useState<string | null>(null);
  const [hoveredPotionId, setHoveredPotionId] = useState<string | null>(null);

  // Save/Import UI states
  const [importJsonText, setImportJsonText] = useState<string>('');
  const [sysFeedback, setSysFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);
  const [savingNow, setSavingNow] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Combat & dialogue rolling log
  const [logEntries, setLogEntries] = useState<LogEntry[]>([
    {
      id: 0,
      kind: 'system',
      text: 'Bem-vindo ao Colégio de Véspera! Explore o Pátio das Lanternas ou siga ao sul para os Prados.',
    },
  ]);
  const lastProcessedTickRef = useRef<number>(-1);
  const nextLogIdRef = useRef<number>(1);
  const entityNameCacheRef = useRef<Map<string, string>>(new Map());
  const logListRef = useRef<HTMLDivElement | null>(null);

  // Indexed content lookups
  const houseById = useMemo(
    () => new Map(content.houses.houses.map((h) => [h.id, h])),
    [content.houses.houses],
  );
  const classById = useMemo(
    () => new Map(content.classes.classes.map((c) => [c.id, c])),
    [content.classes.classes],
  );
  const spellById = useMemo(
    () => new Map(content.spells.spells.map((s) => [s.id, s])),
    [content.spells.spells],
  );
  const monsterById = useMemo(
    () => new Map(content.monsters.monsters.map((m) => [m.id, m])),
    [content.monsters.monsters],
  );
  const itemById = useMemo(
    () => new Map(content.items.items.map((i) => [i.id, i])),
    [content.items.items],
  );
  const sealById = useMemo(
    () => new Map(content.seals.seals.map((s) => [s.id, s])),
    [content.seals.seals],
  );
  const mapById = useMemo(
    () => new Map(content.maps.maps.map((m) => [m.id, m])),
    [content.maps.maps],
  );

  // Derived snapshot state
  const player: EntitySnapshot | undefined = useMemo(() => {
    if (!snapshot) return undefined;
    return snapshot.entities.find((e) => e.id === snapshot.selfPlayerId);
  }, [snapshot]);

  const activeSummons = useMemo(() => {
    if (!snapshot || !player) return [];
    return snapshot.entities.filter((e) => e.kind === 'summon' && e.ownerId === player.id);
  }, [snapshot, player]);

  const selectedTarget: EntitySnapshot | undefined = useMemo(() => {
    if (!snapshot || !selectedTargetId) return undefined;
    const found = snapshot.entities.find((e) => e.id === selectedTargetId);
    if (!found || found.id === snapshot.selfPlayerId) return undefined;
    return found;
  }, [snapshot, selectedTargetId]);

  const inventoryQtyById = useMemo(() => {
    const map = new Map<string, number>();
    if (!snapshot) return map;
    for (const entry of snapshot.progression.inventory) {
      map.set(entry.itemId, entry.qty);
    }
    return map;
  }, [snapshot]);

  const inventoryQtyRef = useRef<Map<string, number>>(inventoryQtyById);
  inventoryQtyRef.current = inventoryQtyById;

  const currentMap = snapshot ? mapById.get(snapshot.mapId) : undefined;
  const currentHouse = player?.houseId ? houseById.get(player.houseId) : undefined;
  const currentClass = player?.classId ? classById.get(player.classId) : undefined;

  const activeSpells = useMemo(() => {
    if (!currentClass) return [];
    const list: SpellDef[] = [];
    for (const spellId of currentClass.startingSpells) {
      const def = spellById.get(spellId);
      if (def) list.push(def);
    }
    return list;
  }, [currentClass, spellById]);

  const targetingSpell = targetingSpellId ? spellById.get(targetingSpellId) : undefined;

  // Format CombatEvents into RO-style rolling log (strictly once per simulation tick)
  const formatCombatEvent = useCallback(
    (ev: CombatEvent, selfId: string): Omit<LogEntry, 'id'> | null => {
      switch (ev.type) {
        case 'damage': {
          const targetName = entityNameCacheRef.current.get(ev.targetId) ?? 'Alvo';
          const sourceName = entityNameCacheRef.current.get(ev.sourceId) ?? 'Inimigo';
          const dmg = Math.round(ev.amount);
          const isTaken = ev.targetId === selfId;
          if (ev.comboName) {
            return {
              kind: 'damage-combo',
              text: `⚡ COMBO [${ev.comboName}] em ${targetName}: ${dmg} de dano${ev.isCrit ? ' (CRÍTICO!)' : ''}!`,
            };
          }
          if (isTaken) {
            return {
              kind: 'damage-taken',
              text: `${sourceName} causou ${dmg} de dano em você${ev.isCrit ? ' (Crítico)' : ''}.`,
            };
          }
          return {
            kind: 'damage-dealt',
            text: `${targetName} sofreu ${dmg} de dano${ev.isCrit ? ' CRÍTICO!' : ''}.`,
          };
        }
        case 'heal': {
          const targetName =
            ev.targetId === selfId
              ? 'Você recuperou'
              : `${entityNameCacheRef.current.get(ev.targetId) ?? 'Aliado'} recuperou`;
          return {
            kind: 'heal',
            text: `+${Math.round(ev.amount)} HP — ${targetName} vitalidade.`,
          };
        }
        case 'level_up': {
          return {
            kind: 'level-up',
            text: `✨ LEVEL UP! Nível Base ${ev.baseLevel} · Disciplina ${ev.jobLevel}!`,
          };
        }
        case 'loot_gained': {
          if (ev.isSeal) {
            const sealName = sealById.get(ev.itemId)?.name ?? ev.itemId;
            return {
              kind: 'seal',
              text: `★ SELO RARO OBTIDO: ${sealName}!`,
            };
          }
          const itemName = itemById.get(ev.itemId)?.name ?? ev.itemId;
          return {
            kind: 'loot',
            text: `+${ev.qty}× ${itemName} obtido.`,
          };
        }
        case 'system_log': {
          const isDialogue = ev.message.includes(': "');
          return {
            kind: isDialogue ? 'dialogue' : 'system',
            text: ev.message,
          };
        }
        case 'status_applied':
          return null;
      }
    },
    [itemById, sealById],
  );

  useEffect(() => {
    if (!snapshot) return;

    // Update name cache for live entities
    for (const ent of snapshot.entities) {
      entityNameCacheRef.current.set(ent.id, ent.name);
    }

    if (snapshot.tick === lastProcessedTickRef.current) return;
    lastProcessedTickRef.current = snapshot.tick;

    if (snapshot.events.length === 0) return;

    const appended: LogEntry[] = [];
    for (const ev of snapshot.events) {
      const formatted = formatCombatEvent(ev, snapshot.selfPlayerId);
      if (formatted) {
        appended.push({ id: nextLogIdRef.current++, ...formatted });
      }
    }

    if (appended.length > 0) {
      setLogEntries((prev) => [...prev, ...appended].slice(-40));
    }
  }, [snapshot, formatCombatEvent]);

  // Keep combat log scrolled to latest line
  useEffect(() => {
    const el = logListRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logEntries]);

  const toggleDrawer = useCallback((id: Exclude<DrawerId, null>) => {
    setActiveDrawer((curr) => (curr === id ? null : id));
    setConfirmReset(false);
  }, []);

  // Safe HUD hotkeys (never hijacking plain WASD movement keys!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey) return;

      if (e.code === 'Escape') {
        setActiveDrawer(null);
        setConfirmReset(false);
        return;
      }

      // Alt+A (classic RO) or C opens Attributes without colliding with WASD 'A' left movement
      if ((e.altKey && e.code === 'KeyA') || (!e.altKey && e.code === 'KeyC')) {
        e.preventDefault();
        toggleDrawer('attributes');
        return;
      }

      if (e.altKey) return;

      if (e.code === 'KeyI') {
        toggleDrawer('inventory');
        return;
      }
      if (e.code === 'KeyH') {
        toggleDrawer('house_class');
        return;
      }
      if (e.code === 'KeyO') {
        toggleDrawer('system');
        return;
      }
      if (e.code === 'KeyM') {
        onToggleAudioMute();
        return;
      }

      // Quick potions: 5 = Vitality, 6 = Ether, 7 = Swift Cast Elixir
      if (e.key === '5' || e.key === '6' || e.key === '7') {
        const idx = Number(e.key) - 5;
        const potion = QUICK_POTIONS[idx];
        if (potion && (inventoryQtyRef.current.get(potion.itemId) ?? 0) > 0) {
          onSendCommand({ type: 'use_item', itemId: potion.itemId });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSendCommand, onToggleAudioMute, toggleDrawer]);

  const handleCastOrTargetSpell = useCallback(
    (spell: SpellDef) => {
      if (spell.targetMode === 'ground_aoe') {
        onSelectTargetingSpell(targetingSpellId === spell.id ? null : spell.id);
      } else {
        if (targetingSpellId) onSelectTargetingSpell(null);
        onSendCommand({
          type: 'cast_spell',
          spellId: spell.id,
          targetEntityId: selectedTargetId ?? undefined,
        });
      }
    },
    [onSelectTargetingSpell, onSendCommand, selectedTargetId, targetingSpellId],
  );

  const handleManualSave = useCallback(async () => {
    setSavingNow(true);
    setSysFeedback(null);
    try {
      await onSaveNow();
      setSysFeedback({ ok: true, text: 'Progresso salvo no armazenamento local.' });
    } catch (err) {
      setSysFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Falha ao salvar progresso.',
      });
    } finally {
      setSavingNow(false);
    }
  }, [onSaveNow]);

  const handleExportClick = useCallback(() => {
    try {
      const json = onExportSave();
      setImportJsonText(json);

      // Trigger clean JSON file download
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'feporag-save-slot-1.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        void navigator.clipboard.writeText(json).catch(() => {
          // Clipboard permission may be restricted; download already succeeded
        });
      }
      setSysFeedback({
        ok: true,
        text: 'Save exportado (feporag-save-slot-1.json) e copiado para o campo abaixo.',
      });
    } catch (err) {
      setSysFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao exportar JSON.',
      });
    }
  }, [onExportSave]);

  const handleImportSubmit = useCallback(async () => {
    const trimmed = importJsonText.trim();
    if (!trimmed) {
      setSysFeedback({ ok: false, text: 'Cole ou carregue um arquivo JSON de save primeiro.' });
      return;
    }
    try {
      await onImportSave(trimmed);
      setSysFeedback({ ok: true, text: 'Save JSON importado e aplicado ao personagem!' });
    } catch (err) {
      setSysFeedback({
        ok: false,
        text: `JSON inválido: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }, [importJsonText, onImportSave]);

  const handleFileUpload = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        setImportJsonText(text);
        if (!text.trim()) return;
        try {
          await onImportSave(text);
          setSysFeedback({ ok: true, text: `Arquivo "${file.name}" importado com sucesso!` });
        } catch (err) {
          setSysFeedback({
            ok: false,
            text: `Falha ao importar "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    [onImportSave],
  );

  // Loading state before first snapshot arrives
  if (!snapshot || !player) {
    return (
      <div className="feporag-hud-root">
        <div
          className="feporag-hud-panel feporag-hud-loading"
          onMouseDown={stopHudEvent}
          onPointerDown={stopHudEvent}
          onClick={stopHudEvent}
        >
          <Sparkles size={15} />
          <span>Conectando ao Colégio de Véspera...</span>
        </div>
      </div>
    );
  }

  const { progression } = snapshot;
  const dayInfo = formatDayPhase(snapshot.dayTimeNormalized);

  const hpPct = Math.max(0, Math.min(100, (player.hp / Math.max(1, player.maxHp)) * 100));
  const shieldRefMax = Math.max(player.maxHp * 0.6, player.shield, 1);
  const shieldPct =
    player.shield > 0 ? Math.max(4, Math.min(100, (player.shield / shieldRefMax) * 100)) : 0;
  const manaPct = Math.max(
    0,
    Math.min(100, (player.mana / Math.max(1, player.maxMana)) * 100),
  );
  const xpBasePct = Math.max(
    0,
    Math.min(100, (progression.xpBase / Math.max(1, progression.xpBaseNext)) * 100),
  );
  const xpJobPct = Math.max(
    0,
    Math.min(100, (progression.xpJob / Math.max(1, progression.xpJobNext)) * 100),
  );

  const firstPortal = currentMap?.portals[0];
  const hoveredSpell = hoveredSpellId
    ? activeSpells.find((s) => s.id === hoveredSpellId)
    : undefined;
  const hoveredPotionMeta = hoveredPotionId
    ? QUICK_POTIONS.find((p) => p.itemId === hoveredPotionId)
    : undefined;
  const hoveredPotionDef = hoveredPotionMeta ? itemById.get(hoveredPotionMeta.itemId) : undefined;
  const hoveredPotionQty = hoveredPotionMeta
    ? (inventoryQtyById.get(hoveredPotionMeta.itemId) ?? 0)
    : 0;
  const equippedMap = progression.equipped as Partial<
    Record<EquipSlot, { itemId: string; seals: string[] }>
  >;

  // Target metadata resolution
  const targetMonsterDef =
    selectedTarget?.kind === 'monster' ? monsterById.get(selectedTarget.defId) : undefined;
  const targetNpcDef =
    selectedTarget?.kind === 'npc'
      ? currentMap?.npcs.find(
          (n) => n.id === selectedTarget.defId || `npc-${n.id}` === selectedTarget.id,
        )
      : undefined;

  return (
    <div className="feporag-hud-root">
      {/* =====================================================================
          1. TOP-LEFT — Mapa, Relógio Dia/Noite & Placa do Bruxo
         ===================================================================== */}
      <div className="hud-top-left">
        <div
          className="feporag-hud-panel hud-map-strip"
          onMouseDown={stopHudEvent}
          onPointerDown={stopHudEvent}
          onClick={stopHudEvent}
        >
          <div className="hud-map-row">
            <div className="hud-map-title" title={currentMap?.name ?? snapshot.mapId}>
              <Compass size={14} color="#ecd08a" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{currentMap?.name ?? snapshot.mapId}</span>
            </div>
          </div>

          <div className="hud-map-subrow">
            <span className={`hud-zone-badge ${currentMap?.isSafeZone ? 'safe' : 'combat'}`}>
              {currentMap?.isSafeZone ? 'Zona Segura · Anel 0' : `Combate · Anel ${currentMap?.ring ?? 1}`}
            </span>
            <div className="hud-map-subrow-right">
              <div className="hud-clock-pill" title="Ciclo Dia / Crepúsculo / Noite">
                {renderDayIcon(dayInfo.phase)}
                <span>{dayInfo.phase}</span>
                <span>{dayInfo.clockText}</span>
              </div>
              {firstPortal && (
                <button
                  type="button"
                  className="hud-portal-chip"
                  title={`Viajar para ${firstPortal.label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSendCommand({ type: 'use_portal', portalId: firstPortal.id });
                  }}
                >
                  <Sparkles size={11} />
                  <span>Portal: {firstPortal.targetMapId === 'patio_das_lanternas' ? 'Pátio' : 'Prados'}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div
          className="feporag-hud-panel hud-wizard-plate"
          onMouseDown={stopHudEvent}
          onPointerDown={stopHudEvent}
          onClick={stopHudEvent}
        >
          <div className="hud-wizard-header">
            <div
              className="hud-house-crest"
              style={
                {
                  '--crest-primary': currentHouse?.palette.primary ?? '#1c2e54',
                  '--crest-secondary': currentHouse?.palette.secondary ?? '#d4a017',
                  '--crest-accent': currentHouse?.palette.accent ?? '#60a5fa',
                } as React.CSSProperties
              }
              title={currentHouse ? `${currentHouse.name} — ${currentHouse.motto}` : 'Casa'}
            >
              {(currentHouse?.name ?? 'V').charAt(0)}
            </div>

            <div className="hud-wizard-identity">
              <div className="hud-wizard-name-row">
                <span className="hud-wizard-name">{player.name}</span>
                {progression.statPointsAvailable > 0 && (
                  <button
                    type="button"
                    className="hud-stat-pts-pill"
                    title="Abrir Atributos para distribuir pontos"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveDrawer('attributes');
                    }}
                  >
                    +{progression.statPointsAvailable} pts
                  </button>
                )}
              </div>

              <div className="hud-wizard-meta">
                <span className="hud-house-tag">
                  <span
                    className="hud-house-dot"
                    style={{ backgroundColor: currentHouse?.palette.primary ?? '#1c2e54' }}
                  />
                  {currentHouse?.name ?? 'Sem Casa'}
                </span>
                <span>·</span>
                <span>{currentClass?.name ?? player.classId}</span>
              </div>

              <div className="hud-level-row">
                <span className="hud-level-chip">Base Nv. {progression.baseLevel}</span>
                <span className="hud-level-chip job">Disc. Nv. {progression.jobLevel}</span>
              </div>
            </div>
          </div>

          {/* HP, Escudo, Mana (SP), XP Base & XP Job */}
          <div className="hud-bars-stack">
            <div className={`hud-bar-track ${hpPct <= 25 ? 'hp-low' : ''}`}>
              <div className="hud-bar-fill hp" style={{ width: `${hpPct}%` }} />
              <div className="hud-bar-label">
                <span>HP</span>
                <span>
                  {Math.round(player.hp)} / {player.maxHp}
                </span>
              </div>
            </div>

            <div className="hud-bar-track slim">
              <div className="hud-bar-fill shield" style={{ width: `${shieldPct}%` }} />
              <div className="hud-bar-label">
                <span>Escudo</span>
                <span>{player.shield > 0 ? Math.round(player.shield) : '0'}</span>
              </div>
            </div>

            <div className="hud-bar-track">
              <div className="hud-bar-fill mana" style={{ width: `${manaPct}%` }} />
              <div className="hud-bar-label">
                <span>SP / Mana</span>
                <span>
                  {Math.round(player.mana)} / {player.maxMana}
                </span>
              </div>
            </div>

            <div className="hud-xp-grid">
              <div
                className="hud-bar-track xp"
                title={`XP Base: ${progression.xpBase} / ${progression.xpBaseNext}`}
              >
                <div className="hud-bar-fill xp-base" style={{ width: `${xpBasePct}%` }} />
                <div className="hud-bar-label">
                  <span>XP Base</span>
                  <span>{Math.floor(xpBasePct)}%</span>
                </div>
              </div>
              <div
                className="hud-bar-track xp"
                title={`XP Disciplina: ${progression.xpJob} / ${progression.xpJobNext}`}
              >
                <div className="hud-bar-fill xp-job" style={{ width: `${xpJobPct}%` }} />
                <div className="hud-bar-label">
                  <span>XP Job</span>
                  <span>{Math.floor(xpJobPct)}%</span>
                </div>
              </div>
            </div>
          </div>

          {player.statuses.length > 0 && (
            <div className="hud-status-row">
              {player.statuses.map((st) => {
                const meta = STATUS_META[st.id];
                return (
                  <span
                    key={st.id}
                    className="hud-status-pill"
                    style={{ '--status-color': meta.color } as React.CSSProperties}
                  >
                    <span>{meta.label}</span>
                    <span>{formatSec(st.remainingMs)}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* Active Summons strip (Invocador) */}
        {activeSummons.length > 0 && (
          <div
            className="feporag-hud-panel hud-summons-strip"
            onMouseDown={stopHudEvent}
            onPointerDown={stopHudEvent}
            onClick={stopHudEvent}
          >
            <div className="hud-summons-title">Familiares Ativos ({activeSummons.length})</div>
            {activeSummons.map((sum) => {
              const sPct = Math.max(0, Math.min(100, (sum.hp / Math.max(1, sum.maxHp)) * 100));
              return (
                <div key={sum.id} className="hud-summon-row">
                  <span className="hud-summon-name">{sum.name}</span>
                  <div className="hud-summon-bar">
                    <div className="hud-bar-track slim">
                      <div className="hud-bar-fill hp" style={{ width: `${sPct}%` }} />
                      <div className="hud-bar-label">
                        <span>
                          {Math.round(sum.hp)}/{sum.maxHp}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* =====================================================================
          2. TOP-CENTER — Placa do Alvo Selecionado (Monstro / Chefe / NPC)
         ===================================================================== */}
      {selectedTarget && (
        <div className="hud-top-center">
          <div
            className={`feporag-hud-panel hud-target-plate ${
              targetMonsterDef?.tier === 'miniboss' || targetMonsterDef?.tier === 'mvp'
                ? 'boss'
                : ''
            }`}
            onMouseDown={stopHudEvent}
            onPointerDown={stopHudEvent}
            onClick={stopHudEvent}
          >
            <div className="hud-target-header">
              <div className="hud-target-name">
                {(targetMonsterDef?.tier === 'miniboss' || targetMonsterDef?.tier === 'mvp') && (
                  <Crown size={14} color="#fca5a5" style={{ flexShrink: 0 }} />
                )}
                <span>{selectedTarget.name}</span>
              </div>

              {selectedTarget.kind === 'monster' && (
                <span className={`hud-tier-badge ${targetMonsterDef?.tier ?? 'normal'}`}>
                  {targetMonsterDef?.tier === 'miniboss'
                    ? `Mini-Chefe · Nv.${targetMonsterDef.level}`
                    : targetMonsterDef?.tier === 'mvp'
                      ? `MVP · Nv.${targetMonsterDef.level}`
                      : `Nv.${targetMonsterDef?.level ?? 1}`}
                </span>
              )}
              {selectedTarget.kind === 'npc' && (
                <span className="hud-tier-badge npc">
                  {targetNpcDef ? (NPC_ROLE_LABELS[targetNpcDef.role] ?? 'NPC') : 'NPC'}
                </span>
              )}
              {selectedTarget.kind === 'summon' && (
                <span className="hud-tier-badge summon">Familiar</span>
              )}
            </div>

            {selectedTarget.kind !== 'npc' && (
              <>
                <div className="hud-bar-track">
                  <div
                    className="hud-bar-fill hp"
                    style={{
                      width: `${Math.max(
                        0,
                        Math.min(100, (selectedTarget.hp / Math.max(1, selectedTarget.maxHp)) * 100),
                      )}%`,
                    }}
                  />
                  <div className="hud-bar-label">
                    <span>
                      {targetMonsterDef
                        ? ELEMENT_META[targetMonsterDef.element].label
                        : 'Vitalidade'}
                    </span>
                    <span>
                      {Math.round(selectedTarget.hp)} / {selectedTarget.maxHp}
                    </span>
                  </div>
                </div>

                {selectedTarget.activeCast && (
                  <div className="hud-target-cast-warning">
                    <div
                      className="hud-target-cast-fill"
                      style={{
                        width: `${Math.round(
                          Math.max(0, Math.min(1, selectedTarget.activeCast.progress)) * 100,
                        )}%`,
                      }}
                    />
                    <div className="hud-bar-label">
                      <span>⚠ {selectedTarget.activeCast.spellName}</span>
                      <span>{formatSec(selectedTarget.activeCast.remainingMs)}</span>
                    </div>
                  </div>
                )}

                {targetMonsterDef &&
                  (targetMonsterDef.weakTo.length > 0 || targetMonsterDef.resists.length > 0) && (
                    <div className="hud-target-affinities">
                      {targetMonsterDef.weakTo.map((el) => (
                        <span key={`w-${el}`} className="hud-affinity-chip weak">
                          {renderElementIcon(el, 11)}
                          <span>Fraco: {ELEMENT_META[el].label}</span>
                        </span>
                      ))}
                      {targetMonsterDef.resists.map((el) => (
                        <span key={`r-${el}`} className="hud-affinity-chip resist">
                          {renderElementIcon(el, 11)}
                          <span>Resiste: {ELEMENT_META[el].label}</span>
                        </span>
                      ))}
                    </div>
                  )}

                {selectedTarget.statuses.length > 0 && (
                  <div className="hud-status-row">
                    {selectedTarget.statuses.map((st) => {
                      const meta = STATUS_META[st.id];
                      return (
                        <span
                          key={st.id}
                          className="hud-status-pill"
                          style={{ '--status-color': meta.color } as React.CSSProperties}
                        >
                          <span>{meta.label}</span>
                          <span>{formatSec(st.remainingMs)}</span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {selectedTarget.kind === 'npc' && targetNpcDef && (
              <>
                <div className="hud-npc-greeting">“{targetNpcDef.greeting}”</div>
                <div className="hud-npc-actions">
                  <button
                    type="button"
                    className="hud-action-btn compact"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSendCommand({ type: 'interact_npc', npcId: selectedTarget.id });
                    }}
                  >
                    <MessageSquare size={12} />
                    <span>Conversar</span>
                  </button>
                  {targetNpcDef.role === 'class_mentor' && (
                    <button
                      type="button"
                      className="hud-action-btn compact secondary"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveDrawer('house_class');
                      }}
                    >
                      <Users size={12} />
                      <span>Trocar Disciplina</span>
                    </button>
                  )}
                  {targetNpcDef.role === 'alchemist' && (
                    <button
                      type="button"
                      className="hud-action-btn compact secondary"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInventoryTab('alchemy');
                        setActiveDrawer('inventory');
                      }}
                    >
                      <FlaskConical size={12} />
                      <span>Abrir Alquimia</span>
                    </button>
                  )}
                  {targetNpcDef.role === 'seal_curator' && (
                    <button
                      type="button"
                      className="hud-action-btn compact secondary"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInventoryTab('seals');
                        setActiveDrawer('inventory');
                      }}
                    >
                      <Gem size={12} />
                      <span>Abrir Selos</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          3. TOP-RIGHT — Controles do Diretor / Playtest & Gavetas Flutuantes
         ===================================================================== */}
      <div className="hud-top-right">
        <div
          className="feporag-hud-panel hud-toolbar"
          onMouseDown={stopHudEvent}
          onPointerDown={stopHudEvent}
          onClick={stopHudEvent}
        >
          <button
            type="button"
            className={`hud-tool-btn ${activeDrawer === 'house_class' ? 'active' : ''}`}
            title="Casas & Classes (Tecla H)"
            onClick={(e) => {
              e.stopPropagation();
              toggleDrawer('house_class');
            }}
          >
            <Users size={14} color="#ecd08a" />
            <span className="hud-btn-label">Casas & Classes</span>
            <span className="hud-keycap">H</span>
          </button>

          <button
            type="button"
            className={`hud-tool-btn ${activeDrawer === 'attributes' ? 'active' : ''}`}
            title="Atributos (Alt+A ou C — tecla A simples move à esquerda)"
            onClick={(e) => {
              e.stopPropagation();
              toggleDrawer('attributes');
            }}
          >
            <Sliders size={14} color="#ecd08a" />
            <span className="hud-btn-label">Atributos</span>
            <span className="hud-keycap">C</span>
            {progression.statPointsAvailable > 0 && (
              <span className="hud-btn-badge">{progression.statPointsAvailable}</span>
            )}
          </button>

          <button
            type="button"
            className={`hud-tool-btn ${activeDrawer === 'inventory' ? 'active' : ''}`}
            title="Inventário, 6 Slots, Selos & Alquimia (Tecla I)"
            onClick={(e) => {
              e.stopPropagation();
              toggleDrawer('inventory');
            }}
          >
            <Backpack size={14} color="#ecd08a" />
            <span className="hud-btn-label">Inventário</span>
            <span className="hud-keycap">I</span>
            {progression.sealsOwned.length > 0 && (
              <span className="hud-btn-badge seal">{progression.sealsOwned.length}</span>
            )}
          </button>

          <button
            type="button"
            className={`hud-tool-btn ${activeDrawer === 'system' ? 'active' : ''}`}
            title="Save Local & Áudio (Tecla O)"
            onClick={(e) => {
              e.stopPropagation();
              toggleDrawer('system');
            }}
          >
            <Save size={14} color="#ecd08a" />
            <span className="hud-btn-label">Save</span>
            <span className="hud-keycap">O</span>
          </button>

          <button
            type="button"
            className="hud-tool-btn icon-only"
            title={audioMuted ? 'Ativar Áudio (Tecla M)' : 'Silenciar Áudio (Tecla M)'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleAudioMute();
            }}
          >
            {audioMuted ? (
              <VolumeX size={15} color="#fca5a5" />
            ) : (
              <Volume2 size={15} color="#86efac" />
            )}
          </button>
        </div>

        {/* FLOATING DRAWER */}
        {activeDrawer !== null && (
          <div
            className="feporag-hud-panel hud-drawer"
            onMouseDown={stopHudEvent}
            onPointerDown={stopHudEvent}
            onClick={stopHudEvent}
            onDoubleClick={stopHudEvent}
            onWheel={stopHudEvent}
          >
            <div className="hud-drawer-header">
              <div className="hud-drawer-title">
                {activeDrawer === 'house_class' && (
                  <>
                    <Users size={16} />
                    <span>Casas & Disciplinas Mágicas</span>
                  </>
                )}
                {activeDrawer === 'attributes' && (
                  <>
                    <Sliders size={16} />
                    <span>Atributos do Bruxo</span>
                  </>
                )}
                {activeDrawer === 'inventory' && (
                  <>
                    <Backpack size={16} />
                    <span>Grimório de Equipamentos, Selos & Alquimia</span>
                  </>
                )}
                {activeDrawer === 'system' && (
                  <>
                    <Save size={16} />
                    <span>Save Local & Áudio</span>
                  </>
                )}
              </div>
              <button
                type="button"
                className="hud-close-btn"
                aria-label="Fechar janela"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveDrawer(null);
                  setConfirmReset(false);
                }}
              >
                <X size={14} />
              </button>
            </div>

            {/* Sub-tabs for Inventory drawer */}
            {activeDrawer === 'inventory' && (
              <div className="hud-tabs">
                <button
                  type="button"
                  className={`hud-tab-btn ${inventoryTab === 'gear' ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setInventoryTab('gear');
                  }}
                >
                  <Shield size={13} />
                  <span>6 Slots & Bolsa</span>
                </button>
                <button
                  type="button"
                  className={`hud-tab-btn ${inventoryTab === 'seals' ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setInventoryTab('seals');
                  }}
                >
                  <Gem size={13} />
                  <span>Selos ({progression.sealsOwned.length})</span>
                </button>
                <button
                  type="button"
                  className={`hud-tab-btn ${inventoryTab === 'alchemy' ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setInventoryTab('alchemy');
                  }}
                >
                  <FlaskConical size={13} />
                  <span>Alquimia ({content.items.alchemyRecipes.length})</span>
                </button>
              </div>
            )}

            <div className="hud-drawer-body">
              {/* ---------- DRAWER: CASAS & CLASSES ---------- */}
              {activeDrawer === 'house_class' && (
                <>
                  <div className="hud-section-title">
                    <span>4 Casas do Colégio de Véspera</span>
                    <span>Troca ao vivo no 3D</span>
                  </div>
                  <div className="hud-house-grid">
                    {content.houses.houses.map((house) => {
                      const isSelected = player.houseId === house.id;
                      return (
                        <button
                          key={house.id}
                          type="button"
                          className={`hud-house-card ${isSelected ? 'selected' : ''}`}
                          style={{ '--house-accent': house.palette.accent } as React.CSSProperties}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSendCommand({ type: 'select_house', houseId: house.id });
                          }}
                        >
                          <div className="hud-house-card-title">
                            <span>{house.name}</span>
                            {isSelected && <Check size={13} color="#86efac" />}
                          </div>
                          <div className="hud-house-swatches">
                            <span
                              className="hud-swatch"
                              style={{ backgroundColor: house.palette.primary }}
                            />
                            <span
                              className="hud-swatch"
                              style={{ backgroundColor: house.palette.secondary }}
                            />
                            <span
                              className="hud-swatch"
                              style={{ backgroundColor: house.palette.accent }}
                            />
                            <span style={{ fontSize: 10, color: '#94a3b8', marginLeft: 2 }}>
                              {house.commonRoom}
                            </span>
                          </div>
                          <div className="hud-house-motto">“{house.motto}”</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="hud-section-title" style={{ marginTop: 4 }}>
                    <span>Disciplinas Mágicas (Classes)</span>
                    <span>Slice 1 ativo</span>
                  </div>
                  <div className="hud-class-list">
                    {content.classes.classes
                      .filter((c) => c.id !== 'iniciado')
                      .map((cls) => {
                        const isSelected = player.classId === cls.id;
                        const enabled = cls.enabledInSlice1;
                        return (
                          <button
                            key={cls.id}
                            type="button"
                            disabled={!enabled}
                            className={`hud-class-card ${isSelected ? 'selected' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (enabled) {
                                onSelectTargetingSpell(null);
                                onSendCommand({ type: 'select_class', classId: cls.id });
                              }
                            }}
                          >
                            <div className="hud-class-head">
                              <span className="hud-class-name">{cls.name}</span>
                              {isSelected ? (
                                <span className="hud-pill active">Ativa</span>
                              ) : enabled ? (
                                <span className="hud-pill">{CLASS_ROLE_LABELS[cls.role]}</span>
                              ) : (
                                <span className="hud-pill locked">Slice 2</span>
                              )}
                            </div>
                            <div className="hud-class-desc">{cls.description}</div>
                            <div className="hud-class-focus">Foco: {cls.recommendedFocus}</div>
                            {cls.startingSpells.length > 0 && (
                              <div className="hud-mini-tags">
                                {cls.startingSpells.map((sid) => {
                                  const sp = spellById.get(sid);
                                  return (
                                    <span key={sid} className="hud-mini-tag">
                                      {sp?.name ?? sid}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </button>
                        );
                      })}
                  </div>
                </>
              )}

              {/* ---------- DRAWER: ATRIBUTOS ---------- */}
              {activeDrawer === 'attributes' && (
                <>
                  <div className="hud-attr-banner">
                    <div>
                      <div style={{ fontSize: 11, color: '#b3c1da' }}>
                        Pontos de Atributo Disponíveis
                      </div>
                      <div style={{ fontSize: 11, color: '#ecd08a', marginTop: 2 }}>
                        {currentClass?.recommendedFocus ?? 'Distribua conforme sua Disciplina'}
                      </div>
                    </div>
                    <div className="hud-attr-points">{progression.statPointsAvailable}</div>
                  </div>

                  <div className="hud-attr-list">
                    {STAT_META.map((stat) => {
                      const val = progression.stats[stat.key];
                      const canAdd1 = progression.statPointsAvailable >= 1;
                      const canAdd5 = progression.statPointsAvailable >= 5;
                      return (
                        <div key={stat.key} className="hud-attr-row">
                          <div className="hud-attr-info">
                            <div className="hud-attr-head">
                              <span className="hud-attr-code">{stat.code}</span>
                              <span className="hud-attr-name">{stat.name}</span>
                            </div>
                            <div className="hud-attr-tip">{stat.tip}</div>
                          </div>

                          <div className="hud-attr-controls">
                            <span className="hud-attr-value">{val}</span>
                            <button
                              type="button"
                              className="hud-action-btn compact"
                              disabled={!canAdd1}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSendCommand({
                                  type: 'allocate_stat',
                                  stat: stat.key,
                                  amount: 1,
                                });
                              }}
                            >
                              +1
                            </button>
                            {canAdd5 && (
                              <button
                                type="button"
                                className="hud-action-btn compact secondary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSendCommand({
                                    type: 'allocate_stat',
                                    stat: stat.key,
                                    amount: 5,
                                  });
                                }}
                              >
                                +5
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* ---------- DRAWER: INVENTÁRIO — ABA 1 (6 SLOTS & BOLSA) ---------- */}
              {activeDrawer === 'inventory' && inventoryTab === 'gear' && (
                <>
                  <div className="hud-section-title">
                    <span>6 Slots Marcantes</span>
                    <span>Equipamento & Engastes</span>
                  </div>
                  <div className="hud-slots-grid">
                    {EQUIP_SLOTS.map(({ slot, label }) => {
                      const gear = equippedMap[slot];
                      const item = gear ? itemById.get(gear.itemId) : undefined;
                      const openSockets = Math.max(
                        0,
                        (item?.sealSlots ?? 0) - (gear?.seals.length ?? 0),
                      );
                      return (
                        <div
                          key={slot}
                          className={`hud-slot-card ${item ? `rarity-${item.rarity}` : ''}`}
                        >
                          <span className="hud-slot-label">{label}</span>
                          {item && gear ? (
                            <>
                              <span className={`hud-slot-item rarity-${item.rarity}`}>
                                {item.name}
                              </span>
                              <span className="hud-slot-stats">
                                {formatItemStatsSummary(item) || 'Sem bônus adicionais'}
                              </span>
                              {item.sealSlots > 0 && (
                                <div className="hud-socket-row">
                                  {gear.seals.map((sealId, idx) => {
                                    const sDef = sealById.get(sealId);
                                    return (
                                      <span
                                        key={`${sealId}-${idx}`}
                                        className="hud-socket-gem filled"
                                        title={sDef?.description ?? sealId}
                                      >
                                        <Gem size={9} />
                                        <span>{sDef?.name.replace(/^Selo d[oa]s?\s+/i, '') ?? sealId}</span>
                                      </span>
                                    );
                                  })}
                                  {Array.from({ length: openSockets }).map((_, idx) => (
                                    <span key={`empty-${idx}`} className="hud-socket-gem empty">
                                      ◇ Engaste Livre
                                    </span>
                                  ))}
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="hud-slot-empty">Vazio</span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="hud-section-title" style={{ marginTop: 4 }}>
                    <span>Mochila ({progression.inventory.length} itens)</span>
                    <span>Equipar / Usar</span>
                  </div>
                  {progression.inventory.length === 0 ? (
                    <div className="hud-empty-state">
                      Sua mochila está vazia. Explore os Prados de Dente-de-Leão para coletar
                      reagentes, fragmentos, poções e equipamentos!
                    </div>
                  ) : (
                    <div className="hud-item-list">
                      {progression.inventory.map((entry) => {
                        const item = itemById.get(entry.itemId);
                        if (!item) return null;
                        const statsText =
                          item.category === 'equipment' ? formatItemStatsSummary(item) : '';
                        return (
                          <div key={entry.itemId} className="hud-item-card">
                            <div className="hud-item-top">
                              <div>
                                <div className={`hud-item-name rarity-${item.rarity}`}>
                                  {item.name}
                                </div>
                                <div style={{ fontSize: 10, color: '#94a3b8' }}>
                                  {ITEM_CATEGORY_LABELS[item.category]}
                                  {item.slot ? ` · ${EQUIP_SLOT_LABELS[item.slot]}` : ''}
                                  {item.sealSlots > 0 ? ` · ${item.sealSlots} engaste(s)` : ''}
                                </div>
                              </div>
                              <span className="hud-qty-badge">×{entry.qty}</span>
                            </div>

                            {statsText && <div className="hud-slot-stats">{statsText}</div>}
                            <div className="hud-item-desc">{item.description}</div>

                            <div className="hud-btn-row">
                              {item.category === 'equipment' && item.slot && (
                                <button
                                  type="button"
                                  className="hud-action-btn compact"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (item.slot) {
                                      onSendCommand({
                                        type: 'equip_item',
                                        itemId: item.id,
                                        slot: item.slot,
                                      });
                                    }
                                  }}
                                >
                                  <Sword size={11} />
                                  <span>Equipar</span>
                                </button>
                              )}
                              {item.category === 'consumable' && (
                                <button
                                  type="button"
                                  className="hud-action-btn compact"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSendCommand({ type: 'use_item', itemId: item.id });
                                  }}
                                >
                                  <FlaskConical size={11} />
                                  <span>Usar</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* ---------- DRAWER: INVENTÁRIO — ABA 2 (SELOS MÁGICOS) ---------- */}
              {activeDrawer === 'inventory' && inventoryTab === 'seals' && (
                <>
                  <div className="hud-section-title">
                    <span>Selos Conquistados ({progression.sealsOwned.length})</span>
                    <span>Encaixar em Equipamentos</span>
                  </div>

                  {progression.sealsOwned.length === 0 ? (
                    <div className="hud-empty-state">
                      Nenhum Selo solto no inventário ainda. Derrote criaturas nos Prados de
                      Dente-de-Leão (Lume, Sapo de Cristal, Mandrágora ou Guardião de Musgo) para
                      conquistar Selos transformadores!
                    </div>
                  ) : (
                    <div className="hud-item-list">
                      {progression.sealsOwned.map((sealId, idx) => {
                        const seal = sealById.get(sealId);
                        if (!seal) return null;

                        const compatibleOpenSlots = seal.allowedSlots.filter((slot) => {
                          const gear = equippedMap[slot];
                          if (!gear) return false;
                          const item = itemById.get(gear.itemId);
                          return Boolean(item && gear.seals.length < item.sealSlots);
                        });

                        return (
                          <div key={`${sealId}-${idx}`} className="hud-item-card">
                            <div className="hud-item-top">
                              <div>
                                <div className={`hud-item-name rarity-${seal.rarity}`}>
                                  {seal.name}
                                </div>
                                <div style={{ fontSize: 10, color: '#c4b5fd' }}>
                                  {SEAL_TRIGGER_LABELS[seal.trigger]} · Slots:{' '}
                                  {seal.allowedSlots.map((s) => EQUIP_SLOT_LABELS[s]).join(', ')}
                                </div>
                              </div>
                            </div>
                            <div className="hud-item-desc">{seal.description}</div>
                            {compatibleOpenSlots.length > 0 ? (
                              <div className="hud-btn-row">
                                {compatibleOpenSlots.map((slot) => (
                                  <button
                                    key={slot}
                                    type="button"
                                    className="hud-action-btn compact"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onSendCommand({
                                        type: 'socket_seal',
                                        sealId: seal.id,
                                        slot,
                                      });
                                    }}
                                  >
                                    <Gem size={11} />
                                    <span>Encaixar em {EQUIP_SLOT_LABELS[slot]}</span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div style={{ fontSize: 10.5, color: '#fca5a5' }}>
                                Equipe um item com engaste livre em um dos slots compatíveis para
                                encaixar este Selo.
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="hud-section-title" style={{ marginTop: 6 }}>
                    <span>Catálogo & Fragmentos do Anel 1</span>
                    <span>Proteção contra azar</span>
                  </div>
                  <div className="hud-item-list">
                    {content.seals.seals.map((seal) => {
                      const fragsOwned = inventoryQtyById.get(seal.fragmentItemId) ?? 0;
                      return (
                        <div key={seal.id} className="hud-item-card">
                          <div className="hud-item-top">
                            <div className={`hud-item-name rarity-${seal.rarity}`}>{seal.name}</div>
                            <span className="hud-qty-badge">
                              {fragsOwned}/{seal.fragmentCost} frag.
                            </span>
                          </div>
                          <div className="hud-item-desc">{seal.description}</div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* ---------- DRAWER: INVENTÁRIO — ABA 3 (ALQUIMIA — 3 RECEITAS) ---------- */}
              {activeDrawer === 'inventory' && inventoryTab === 'alchemy' && (
                <>
                  <div className="hud-section-title">
                    <span>Sala de Poções — Alquimia</span>
                    <span>{content.items.alchemyRecipes.length} receitas</span>
                  </div>
                  <div className="hud-item-list">
                    {content.items.alchemyRecipes.map((recipe) => {
                      const outputItem = itemById.get(recipe.outputItemId);
                      const canCraft = recipe.ingredients.every(
                        (ing) => (inventoryQtyById.get(ing.itemId) ?? 0) >= ing.qty,
                      );
                      return (
                        <div key={recipe.id} className="hud-item-card">
                          <div className="hud-item-top">
                            <div>
                              <div
                                className={`hud-item-name ${outputItem ? `rarity-${outputItem.rarity}` : ''}`}
                              >
                                {recipe.name}
                              </div>
                              <div style={{ fontSize: 10, color: '#ecd08a' }}>
                                Produz {recipe.outputQty}× {outputItem?.name ?? recipe.outputItemId}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="hud-action-btn compact"
                              disabled={!canCraft}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSendCommand({ type: 'craft_recipe', recipeId: recipe.id });
                              }}
                            >
                              <FlaskConical size={12} />
                              <span>Preparar</span>
                            </button>
                          </div>

                          {outputItem && <div className="hud-item-desc">{outputItem.description}</div>}

                          <div className="hud-ingredients-list">
                            {recipe.ingredients.map((ing) => {
                              const owned = inventoryQtyById.get(ing.itemId) ?? 0;
                              const ok = owned >= ing.qty;
                              const ingItem = itemById.get(ing.itemId);
                              return (
                                <span
                                  key={ing.itemId}
                                  className={`hud-ingredient-pill ${ok ? 'ok' : 'missing'}`}
                                >
                                  {ingItem?.name ?? ing.itemId}: {owned}/{ing.qty}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* ---------- DRAWER: SAVE & ÁUDIO ---------- */}
              {activeDrawer === 'system' && (
                <>
                  <div className="hud-sys-card">
                    <div className="hud-section-title">
                      <span>Trilha Procedural & Efeitos Sonoros</span>
                      <span>Web Audio</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: '#d6dfee' }}>
                      Tema atual:{' '}
                      <strong style={{ color: '#ecd08a' }}>
                        {snapshot.mapId === 'patio_das_lanternas'
                          ? 'Véspera sob as Lanternas (Celesta & Harpa)'
                          : 'Brisa nos Prados (Tema Aventureiro)'}
                      </strong>
                    </div>
                    <div className="hud-btn-row">
                      <button
                        type="button"
                        className="hud-action-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleAudioMute();
                        }}
                      >
                        {audioMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                        <span>{audioMuted ? 'Ativar Áudio' : 'Silenciar Áudio'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="hud-sys-card">
                    <div className="hud-section-title">
                      <span>Save Local Offline</span>
                      <span>IndexedDB</span>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 11.5,
                        color: '#cbd5e1',
                      }}
                    >
                      <Clock size={13} color="#ecd08a" />
                      <span>{saveStatus}</span>
                    </div>

                    <div className="hud-btn-row">
                      <button
                        type="button"
                        className="hud-action-btn"
                        disabled={savingNow}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleManualSave();
                        }}
                      >
                        <Save size={13} />
                        <span>{savingNow ? 'Salvando...' : 'Salvar Agora'}</span>
                      </button>

                      <button
                        type="button"
                        className="hud-action-btn secondary"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleExportClick();
                        }}
                      >
                        <Download size={13} />
                        <span>Exportar JSON</span>
                      </button>

                      <button
                        type="button"
                        className="hud-action-btn secondary"
                        onClick={(e) => {
                          e.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                      >
                        <Upload size={13} />
                        <span>Carregar Arquivo</span>
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json,application/json"
                        style={{ display: 'none' }}
                        onChange={handleFileUpload}
                      />
                    </div>

                    <textarea
                      className="hud-json-area"
                      placeholder="Cole aqui um save JSON exportado para importar..."
                      value={importJsonText}
                      onChange={(e) => setImportJsonText(e.target.value)}
                      onMouseDown={stopHudEvent}
                      onClick={stopHudEvent}
                    />

                    <div className="hud-btn-row" style={{ justifyContent: 'space-between' }}>
                      <button
                        type="button"
                        className="hud-action-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleImportSubmit();
                        }}
                      >
                        <Upload size={13} />
                        <span>Importar JSON</span>
                      </button>

                      {!confirmReset ? (
                        <button
                          type="button"
                          className="hud-action-btn danger"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmReset(true);
                          }}
                        >
                          <RotateCcw size={13} />
                          <span>Resetar Save</span>
                        </button>
                      ) : (
                        <div className="hud-btn-row">
                          <button
                            type="button"
                            className="hud-action-btn danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onResetSave();
                            }}
                          >
                            <AlertTriangle size={12} />
                            <span>Confirmar Reset</span>
                          </button>
                          <button
                            type="button"
                            className="hud-action-btn secondary"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmReset(false);
                            }}
                          >
                            <span>Cancelar</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {sysFeedback && (
                      <div className={`hud-feedback-banner ${sysFeedback.ok ? 'ok' : 'err'}`}>
                        {sysFeedback.text}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* =====================================================================
          4. BOTTOM-CENTER — Mira AoE, Barra de Cast & Hotbar Estilo RO
         ===================================================================== */}
      <div className="hud-bottom-center">
        {targetingSpell && (
          <div
            className="feporag-hud-panel hud-targeting-banner"
            onMouseDown={stopHudEvent}
            onPointerDown={stopHudEvent}
            onClick={stopHudEvent}
          >
            <Crosshair size={14} />
            <span>
              Clique no chão para lançar <strong>{targetingSpell.name}</strong> · ESC para cancelar
            </span>
            <button
              type="button"
              className="hud-action-btn compact secondary"
              onClick={(e) => {
                e.stopPropagation();
                onSelectTargetingSpell(null);
              }}
            >
              Cancelar
            </button>
          </div>
        )}

        {player.activeCast && (
          <div
            className="feporag-hud-panel hud-castbar-wrap"
            style={
              {
                '--cast-color': ELEMENT_META[player.activeCast.element].color,
              } as React.CSSProperties
            }
          >
            <div className="hud-castbar-head">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {renderElementIcon(player.activeCast.element, 13)}
                <span>{player.activeCast.spellName}</span>
              </span>
              <span>{formatSec(player.activeCast.remainingMs)}</span>
            </div>
            <div className="hud-castbar-track">
              <div
                className="hud-castbar-fill"
                style={{
                  width: `${Math.round(
                    Math.max(0, Math.min(1, player.activeCast.progress)) * 100,
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="hud-hotbar-stage">
          {hoveredSpell && (
            <div className="hud-tooltip">
              <div className="hud-tooltip-title">
                <span>{hoveredSpell.name}</span>
                <span
                  style={{
                    fontSize: 10.5,
                    color: ELEMENT_META[hoveredSpell.element].color,
                    fontFamily: 'system-ui, sans-serif',
                  }}
                >
                  {ELEMENT_META[hoveredSpell.element].label}
                </span>
              </div>
              <div className="hud-tooltip-meta">
                <span>{TARGET_MODE_LABELS[hoveredSpell.targetMode]}</span>
                <span>· {hoveredSpell.manaCost} SP</span>
                <span>· Cast {formatSec(hoveredSpell.castTimeMs)}</span>
                <span>· Recarga {formatSec(hoveredSpell.cooldownMs)}</span>
              </div>
              <div className="hud-tooltip-desc">{hoveredSpell.description}</div>
              {hoveredSpell.elementalCombo && (
                <div className="hud-tooltip-combo">
                  <strong>⚡ Combo {hoveredSpell.elementalCombo.comboName}:</strong> requer alvo{' '}
                  <em>{STATUS_META[hoveredSpell.elementalCombo.requiresStatus].label}</em> (+
                  {Math.round((hoveredSpell.elementalCombo.bonusDamageMultiplier - 1) * 100)}% dano
                  {hoveredSpell.elementalCombo.bonusStatus
                    ? ` + ${STATUS_META[hoveredSpell.elementalCombo.bonusStatus].label}`
                    : ''}
                  ).
                </div>
              )}
            </div>
          )}

          {!hoveredSpell && hoveredPotionMeta && hoveredPotionDef && (
            <div className="hud-tooltip">
              <div className="hud-tooltip-title">
                <span>{hoveredPotionDef.name}</span>
                <span style={{ fontSize: 11, color: '#ecd08a' }}>×{hoveredPotionQty}</span>
              </div>
              <div className="hud-tooltip-desc">{hoveredPotionDef.description}</div>
            </div>
          )}

          <div
            className="feporag-hud-panel hud-hotbar"
            onMouseDown={stopHudEvent}
            onPointerDown={stopHudEvent}
            onClick={stopHudEvent}
            onDoubleClick={stopHudEvent}
          >
            {activeSpells.map((spell, idx) => {
              const cdMs = progression.cooldownsRemainingMs[spell.id] ?? 0;
              const cdRatio =
                spell.cooldownMs > 0 ? Math.max(0, Math.min(1, cdMs / spell.cooldownMs)) : 0;
              const notEnoughMana = player.mana < spell.manaCost;
              const isTargeting = targetingSpellId === spell.id;

              return (
                <div
                  key={spell.id}
                  className="hud-spell-slot-wrap"
                  onMouseEnter={() => setHoveredSpellId(spell.id)}
                  onMouseLeave={() =>
                    setHoveredSpellId((curr) => (curr === spell.id ? null : curr))
                  }
                >
                  <button
                    type="button"
                    className={`hud-spell-slot ${isTargeting ? 'targeting' : ''} ${
                      notEnoughMana ? 'no-mana' : ''
                    }`}
                    style={{ '--spell-color': spell.vfxColor } as React.CSSProperties}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCastOrTargetSpell(spell);
                    }}
                  >
                    <span className="hud-slot-key">{idx + 1}</span>
                    <span className={`hud-slot-cost ${notEnoughMana ? 'insufficient' : ''}`}>
                      {spell.manaCost}
                    </span>
                    <span className="hud-spell-icon">{renderElementIcon(spell.element, 16)}</span>
                    <span className="hud-spell-short-name">{getShortSpellLabel(spell.name)}</span>

                    {cdMs > 0 && (
                      <div className="hud-cd-overlay">
                        <div className="hud-cd-sweep" style={{ height: `${cdRatio * 100}%` }} />
                        <span className="hud-cd-text">{formatSec(cdMs)}</span>
                      </div>
                    )}
                  </button>
                </div>
              );
            })}

            <div className="hud-hotbar-divider" />

            {/* Quick Potions: Vitalidade (5), Éter (6), Elixir (7) */}
            {QUICK_POTIONS.map((pot) => {
              const qty = inventoryQtyById.get(pot.itemId) ?? 0;
              return (
                <div
                  key={pot.itemId}
                  className="hud-spell-slot-wrap"
                  onMouseEnter={() => setHoveredPotionId(pot.itemId)}
                  onMouseLeave={() =>
                    setHoveredPotionId((curr) => (curr === pot.itemId ? null : curr))
                  }
                >
                  <button
                    type="button"
                    className={`hud-spell-slot potion ${qty === 0 ? 'empty' : ''}`}
                    style={{ '--spell-color': pot.color } as React.CSSProperties}
                    disabled={qty === 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (qty > 0) {
                        onSendCommand({ type: 'use_item', itemId: pot.itemId });
                      }
                    }}
                  >
                    <span className="hud-slot-key">{pot.keyLabel}</span>
                    <span className="hud-slot-cost" style={{ color: '#ecd08a' }}>
                      ×{qty}
                    </span>
                    <span className="hud-spell-icon">
                      <FlaskConical size={15} />
                    </span>
                    <span className="hud-spell-short-name">{pot.shortName}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* =====================================================================
          5. BOTTOM-LEFT — Log de Combate & Diálogos Estilo RO + Controles
         ===================================================================== */}
      <div className="hud-bottom-left">
        <div
          className="feporag-hud-panel hud-log-box"
          onMouseDown={stopHudEvent}
          onPointerDown={stopHudEvent}
          onClick={stopHudEvent}
          onWheel={stopHudEvent}
        >
          <div className="hud-log-header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <ScrollText size={12} />
              <span>Registro Arcano & Combate</span>
            </span>
            <span>{logEntries.length}</span>
          </div>

          <div ref={logListRef} className="hud-log-list">
            {logEntries.slice(-24).map((entry) => (
              <div key={entry.id} className={`hud-log-line ${entry.kind}`}>
                {entry.text}
              </div>
            ))}
          </div>
        </div>

        <div className="hud-controls-hint">
          WASD / Clique mover · 1–4 Feitiços · 5–7 Poções · I Inventário · C Atributos · Clique em
          NPC/Monstro
        </div>
      </div>
    </div>
  );
};
