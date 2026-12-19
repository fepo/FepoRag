import crypto from 'node:crypto';

export interface PendingRedLightAction {
  pin: string;
  createdAtMs: number;
  expiresAtMs: number;
  description: string;
  execute: () => Promise<string>;
}

export class RedLightGuard {
  private readonly pending = new Map<string, PendingRedLightAction>();
  private readonly ttlMs: number;

  constructor(ttlMs = 5 * 60 * 1000) {
    this.ttlMs = ttlMs;
  }

  createChallenge(description: string, execute: () => Promise<string>): PendingRedLightAction {
    this.pruneExpired();
    const pin = String(crypto.randomInt(1000, 9999));
    const now = Date.now();
    const entry: PendingRedLightAction = {
      pin,
      createdAtMs: now,
      expiresAtMs: now + this.ttlMs,
      description,
      execute,
    };
    this.pending.set(pin, entry);
    return entry;
  }

  async confirm(pin: string): Promise<{ ok: boolean; message: string }> {
    this.pruneExpired();
    const entry = this.pending.get(pin);
    if (!entry) {
      return { ok: false, message: `Código ${pin} inválido ou expirado.` };
    }
    this.pending.delete(pin);
    const result = await entry.execute();
    return { ok: true, message: result };
  }

  cancel(pin: string): boolean {
    return this.pending.delete(pin);
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [pin, entry] of this.pending.entries()) {
      if (entry.expiresAtMs <= now) {
        this.pending.delete(pin);
      }
    }
  }
}
