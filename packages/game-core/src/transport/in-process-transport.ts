import {
  SIMULATION_TICK_MS,
  type ClientCommand,
  type ContentBundle,
  type GameTransport,
  type SnapshotListener,
  type WorldSnapshot,
} from '@feporag/shared';
import { GameEngine } from '../simulation/engine.js';
import type { GameEngineOptions } from '../simulation/types.js';

export interface InProcessTransportOptions {
  /**
   * Starts a 20 Hz interval loop on `connect()`.
   * Set to `false` in headless tests or custom frame drivers to step manually via `step()`.
   * Default: `true`.
   */
  autoStartLoop?: boolean;
  /** Interval between simulation ticks in milliseconds. Default: `SIMULATION_TICK_MS` (50 ms). */
  tickIntervalMs?: number;
  /** Options forwarded when constructing `GameEngine` from a `ContentBundle`. */
  engineOptions?: GameEngineOptions;
}

/**
 * Local-Server-in-Process transport implementing `GameTransport`.
 * Runs the authoritative `GameEngine` in memory and streams immutable `WorldSnapshot`s at 20 Hz.
 */
export class InProcessTransport implements GameTransport {
  readonly mode = 'in-process' as const;

  private readonly engine: GameEngine;
  private readonly autoStartLoop: boolean;
  private readonly tickIntervalMs: number;
  private readonly listeners = new Set<SnapshotListener>();

  private timer: ReturnType<typeof globalThis.setInterval> | null = null;
  private connected = false;
  private latestSnapshot: WorldSnapshot | null = null;

  constructor(
    engineOrContent: GameEngine | ContentBundle,
    options: InProcessTransportOptions = {},
  ) {
    this.engine =
      engineOrContent instanceof GameEngine
        ? engineOrContent
        : new GameEngine(engineOrContent, options.engineOptions);
    this.autoStartLoop = options.autoStartLoop ?? true;
    this.tickIntervalMs = Math.max(10, options.tickIntervalMs ?? SIMULATION_TICK_MS);
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    this.connected = true;
    this.emitSnapshot(this.engine.getSnapshot());

    if (this.autoStartLoop && this.timer === null) {
      this.timer = globalThis.setInterval(() => {
        this.step(this.tickIntervalMs);
      }, this.tickIntervalMs);
    }
  }

  async disconnect(): Promise<void> {
    if (this.timer !== null) {
      globalThis.clearInterval(this.timer);
      this.timer = null;
    }
    this.connected = false;
  }

  sendCommand(command: ClientCommand): void {
    this.engine.sendCommand(command);
  }

  onSnapshot(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getLatestSnapshot(): WorldSnapshot | null {
    return this.latestSnapshot;
  }

  /**
   * Advances the underlying engine deterministically and broadcasts the resulting snapshot.
   */
  step(dtMs: number = SIMULATION_TICK_MS): WorldSnapshot {
    const snapshot = this.engine.step(dtMs);
    this.emitSnapshot(snapshot);
    return snapshot;
  }

  getEngine(): GameEngine {
    return this.engine;
  }

  private emitSnapshot(snapshot: WorldSnapshot): void {
    this.latestSnapshot = snapshot;
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
