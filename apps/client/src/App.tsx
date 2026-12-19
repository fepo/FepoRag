import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { contentBundle } from '@feporag/content';
import { InProcessTransport, type GameSaveState } from '@feporag/game-core';
import type { ClientCommand, Vec2, WorldSnapshot } from '@feporag/shared';
import type { Hd2dRendererHandle } from './client-contracts';
import { mountHd2dRenderer } from './renderer/index';
import { HudOverlay } from './ui/HudOverlay';
import { AudioManager } from './audio/audio-manager';
import { clearSave, loadSave, persistSave } from './storage/save-store';

export default function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<Hd2dRendererHandle | null>(null);
  const transportRef = useRef<InProcessTransport | null>(null);
  const audioRef = useRef<AudioManager | null>(null);

  const [snapshot, setSnapshot] = useState<WorldSnapshot | null>(null);
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const [targetingSpellId, setTargetingSpellId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<string>('Carregando save local...');
  const [audioMuted, setAudioMuted] = useState<boolean>(false);

  const targetingSpellRef = useRef<string | null>(null);
  targetingSpellRef.current = targetingSpellId;
  const selectedTargetRef = useRef<string | null>(null);
  selectedTargetRef.current = selectedTargetId;
  const snapshotRef = useRef<WorldSnapshot | null>(null);
  snapshotRef.current = snapshot;

  const spellById = useMemo(
    () => new Map(contentBundle.spells.spells.map((s) => [s.id, s])),
    [],
  );

  const sendCommand = useCallback((command: ClientCommand) => {
    audioRef.current?.unlock();
    transportRef.current?.sendCommand(command);
  }, []);

  const handleSaveNow = useCallback(async () => {
    const t = transportRef.current;
    if (!t) return;
    try {
      const state = t.getEngine().exportState();
      await persistSave(state);
      const timeStr = new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setSaveStatus(`Salvo localmente às ${timeStr}`);
    } catch (err) {
      setSaveStatus(`Erro ao salvar: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const handleResetSave = useCallback(async () => {
    await clearSave();
    window.location.reload();
  }, []);

  const handleExportSave = useCallback(() => {
    const t = transportRef.current;
    if (!t) return '{}';
    return JSON.stringify(t.getEngine().exportState(), null, 2);
  }, []);

  const handleImportSave = useCallback(async (json: string) => {
    const t = transportRef.current;
    if (!t) return;
    const parsed = JSON.parse(json) as GameSaveState;
    t.getEngine().importState(parsed);
    await persistSave(parsed);
    setSaveStatus('Save importado com sucesso!');
  }, []);

  const handleToggleAudioMute = useCallback(() => {
    setAudioMuted((prev) => {
      const next = !prev;
      audioRef.current?.setMuted(next);
      return next;
    });
  }, []);

  // Boot transport + renderer + audio + autosave
  useEffect(() => {
    let disposed = false;
    const audio = new AudioManager();
    audioRef.current = audio;

    const transport = new InProcessTransport(contentBundle, {
      engineOptions: {
        startingClassId: 'elementalista',
        startingHouseId: 'coruja-cinza',
        startingMapId: 'patio_das_lanternas',
        dayCycleDurationMs: 180_000,
        initialDayTime: 0.35,
      },
    });
    transportRef.current = transport;

    let renderer: Hd2dRendererHandle | null = null;
    if (canvasHostRef.current) {
      renderer = mountHd2dRenderer(canvasHostRef.current, contentBundle, {
        onGroundClick: (worldPos: Vec2) => {
          audio.unlock();
          const activeSpellId = targetingSpellRef.current;
          if (activeSpellId) {
            transport.sendCommand({
              type: 'cast_spell',
              spellId: activeSpellId,
              targetPos: worldPos,
              targetEntityId: selectedTargetRef.current ?? undefined,
            });
            setTargetingSpellId(null);
            return;
          }
          transport.sendCommand({ type: 'move_to', target: worldPos });
        },
        onEntityClick: (entityId, kind) => {
          audio.unlock();
          setSelectedTargetId(entityId);
          if (kind === 'npc') {
            transport.sendCommand({ type: 'interact_npc', npcId: entityId });
          } else if (targetingSpellRef.current) {
            transport.sendCommand({
              type: 'cast_spell',
              spellId: targetingSpellRef.current,
              targetEntityId: entityId,
            });
            setTargetingSpellId(null);
          }
        },
      });
      rendererRef.current = renderer;
    }

    let lastMapId: string | null = null;
    const unsubscribe = transport.onSnapshot((snap) => {
      if (disposed) return;
      rendererRef.current?.updateSnapshot(snap);
      setSnapshot(snap);
      if (snap.mapId !== lastMapId) {
        lastMapId = snap.mapId;
        audio.onMapChange(snap.mapId);
      }
      if (snap.events.length > 0) {
        audio.onCombatEvents(snap.events);
      }
    });

    void (async () => {
      try {
        const saved = await loadSave();
        if (saved && !disposed) {
          transport.getEngine().importState(saved);
          setSaveStatus('Save local carregado (IndexedDB)');
        } else if (!disposed) {
          setSaveStatus('Novo personagem no Colégio de Véspera');
        }
      } catch {
        if (!disposed) setSaveStatus('Save local indisponível — modo memória');
      }
      if (!disposed) {
        await transport.connect();
      }
    })();

    const autosaveTimer = window.setInterval(() => {
      void handleSaveNow();
    }, 15000);

    return () => {
      disposed = true;
      window.clearInterval(autosaveTimer);
      unsubscribe();
      void transport.disconnect();
      renderer?.dispose();
      audio.dispose();
      rendererRef.current = null;
      transportRef.current = null;
      audioRef.current = null;
    };
  }, [handleSaveNow]);

  // Sync targeting & selection overlays to renderer
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    if (!targetingSpellId) {
      renderer.setTargetingOverlay(null, 0, '#ffffff');
      return;
    }
    const spell = spellById.get(targetingSpellId);
    renderer.setTargetingOverlay(
      targetingSpellId,
      spell?.radius || 1.8,
      spell?.vfxColor || '#7dd3fc',
    );
  }, [targetingSpellId, spellById]);

  useEffect(() => {
    rendererRef.current?.setSelectedTarget(selectedTargetId);
  }, [selectedTargetId]);

  // WASD movement + Hotkeys 1-4 + Esc
  useEffect(() => {
    const pressed = new Set<string>();
    const emitMove = () => {
      let vx = 0;
      let vy = 0;
      if (pressed.has('KeyW') || pressed.has('ArrowUp')) vy -= 1;
      if (pressed.has('KeyS') || pressed.has('ArrowDown')) vy += 1;
      if (pressed.has('KeyA') || pressed.has('ArrowLeft')) vx -= 1;
      if (pressed.has('KeyD') || pressed.has('ArrowRight')) vx += 1;
      if (vx === 0 && vy === 0) {
        transportRef.current?.sendCommand({ type: 'stop_move' });
      } else {
        const len = Math.hypot(vx, vy);
        transportRef.current?.sendCommand({ type: 'move_vector', vx: vx / len, vy: vy / len });
      }
    };

    const isMoveKey = (code: string) =>
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight';

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.code === 'Escape') {
        setTargetingSpellId(null);
        return;
      }
      if (isMoveKey(e.code)) {
        if (!pressed.has(e.code)) {
          pressed.add(e.code);
          emitMove();
        }
        return;
      }
      if (e.key >= '1' && e.key <= '4') {
        const snap = snapshotRef.current;
        const player = snap?.entities.find((ent) => ent.id === snap.selfPlayerId);
        const cls = contentBundle.classes.classes.find((c) => c.id === player?.classId);
        const spellId = cls?.startingSpells[Number(e.key) - 1];
        if (!spellId) return;
        const spell = spellById.get(spellId);
        if (!spell) return;
        if (spell.targetMode === 'ground_aoe') {
          setTargetingSpellId((curr) => (curr === spellId ? null : spellId));
        } else {
          sendCommand({
            type: 'cast_spell',
            spellId,
            targetEntityId: selectedTargetRef.current ?? undefined,
          });
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isMoveKey(e.code) && pressed.has(e.code)) {
        pressed.delete(e.code);
        emitMove();
      }
    };

    const onBlur = () => {
      if (pressed.size > 0) {
        pressed.clear();
        transportRef.current?.sendCommand({ type: 'stop_move' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [sendCommand, spellById]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <div
        ref={canvasHostRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      />
      <HudOverlay
        content={contentBundle}
        snapshot={snapshot}
        selectedTargetId={selectedTargetId}
        targetingSpellId={targetingSpellId}
        onSelectTargetingSpell={setTargetingSpellId}
        onSendCommand={sendCommand}
        onSaveNow={handleSaveNow}
        onResetSave={handleResetSave}
        onExportSave={handleExportSave}
        onImportSave={handleImportSave}
        saveStatus={saveStatus}
        audioMuted={audioMuted}
        onToggleAudioMute={handleToggleAudioMute}
      />
    </div>
  );
}
