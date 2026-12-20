import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const held = new AsyncLocalStorage<Set<string>>();

async function ownerAlive(lock: string): Promise<boolean> {
  const text = await fs.readFile(lock, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (text === null) return false;
  const pid = Number(text);
  if (!Number.isInteger(pid) || pid <= 0) {
    const stat = await fs.stat(lock).catch(() => null);
    return Boolean(stat && Date.now() - stat.mtimeMs < 30000);
  }
  try { process.kill(pid, 0); return true; }
  catch (err) { return (err as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

export async function withStudioState<T>(root: string, work: () => Promise<T>): Promise<T> {
  const key = path.resolve(root).toLowerCase();
  if (held.getStore()?.has(key)) return work();
  const digest = createHash('sha256').update(key).digest('hex').slice(0, 20);
  const lock = path.join(os.tmpdir(), `feporag-state-${digest}.lock`);
  for (let attempt = 0; attempt < 200; attempt++) {
    const handle = await fs.open(lock, 'wx').catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'EEXIST') return null;
      throw err;
    });
    if (handle) {
      try {
        await handle.writeFile(String(process.pid));
        return await held.run(new Set([...(held.getStore() ?? []), key]), work);
      } finally { await handle.close(); await fs.unlink(lock); }
    }
    if (!(await ownerAlive(lock))) {
      const cleanup = await fs.open(`${lock}.cleanup`, 'wx').catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'EEXIST') return null;
        throw err;
      });
      if (cleanup) {
        try {
          if (!(await ownerAlive(lock))) await fs.unlink(lock).catch((err: NodeJS.ErrnoException) => { if (err.code !== 'ENOENT') throw err; });
        } finally { await cleanup.close(); await fs.unlink(`${lock}.cleanup`); }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Estado do estúdio ocupado.');
}
