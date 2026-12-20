import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface GameLinkStatus {
  url: string;
  port: number;
  running: boolean;
  starting: boolean;
}

export interface GameLinkService {
  status(): Promise<GameLinkStatus>;
  start(): Promise<GameLinkStatus>;
}

const DEFAULT_GAME_PORT = 5173;
const DEFAULT_START_TIMEOUT_MS = 60_000;

let startPromise: Promise<GameLinkStatus> | null = null;
let managedChild: ChildProcess | null = null;

function probeHost(host: string, port: number, timeoutMs = 350): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect({ host, port });
  });
}

export async function isGamePortListening(port: number): Promise<boolean> {
  const [ipv4, ipv6] = await Promise.all([
    probeHost('127.0.0.1', port),
    probeHost('::1', port),
  ]);
  return ipv4 || ipv6;
}

/**
 * A URL pública do jogo local vem da mesma configuração do Vite que o cliente usa.
 * Assim o bot não fica preso a uma porta escrita no README.
 */
export async function resolveGameAddress(
  repoRoot: string,
): Promise<{ url: string; port: number }> {
  let port = DEFAULT_GAME_PORT;
  try {
    const config = await fs.readFile(
      path.join(repoRoot, 'apps', 'client', 'vite.config.ts'),
      'utf8',
    );
    const match = config.match(/\bserver\s*:\s*\{[\s\S]*?\bport\s*:\s*(\d{2,5})/);
    const candidate = Number(match?.[1] ?? NaN);
    if (Number.isInteger(candidate) && candidate > 0 && candidate <= 65535) {
      port = candidate;
    }
  } catch {
    // Sem a config do cliente, mantém a porta histórica documentada no README.
  }
  return { url: `http://localhost:${port}`, port };
}

export async function getGameLinkStatus(repoRoot: string): Promise<GameLinkStatus> {
  const { url, port } = await resolveGameAddress(repoRoot);
  const running = await isGamePortListening(port);
  return { url, port, running, starting: startPromise !== null };
}

async function stopChildTree(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    await execFileAsync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
    }).catch(() => undefined);
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // O processo pode já ter encerrado.
  }
}

/**
 * Sobe o servidor de desenvolvimento do jogo (npm run dev) quando necessário e
 * só retorna depois que a porta configurada estiver aceitando conexões.
 */
export async function ensureGameDevServer(
  repoRoot: string,
  waitMs = DEFAULT_START_TIMEOUT_MS,
): Promise<GameLinkStatus> {
  const initial = await getGameLinkStatus(repoRoot);
  if (initial.running) return initial;
  if (startPromise) return startPromise;

  startPromise = (async () => {
    const { url, port } = await resolveGameAddress(repoRoot);
    let output = '';
    const append = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-3000);
    };

    const child = process.platform === 'win32'
      ? spawn('cmd.exe', ['/d', '/s', '/c', 'npm run dev'], {
          cwd: repoRoot,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : spawn('npm', ['run', 'dev'], {
          cwd: repoRoot,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });

    managedChild = child;
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    let spawnError: unknown = null;
    child.once('error', (err) => {
      spawnError = err;
    });
    const currentSpawnError = (): unknown => spawnError;
    child.once('exit', () => {
      if (managedChild === child) managedChild = null;
    });

    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      if (await isGamePortListening(port)) {
        return { url, port, running: true, starting: false };
      }
      if (currentSpawnError()) break;
      if (child.exitCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    await stopChildTree(child);
    if (managedChild === child) managedChild = null;
    const spawnFailure = currentSpawnError();
    const detail = [
      spawnFailure instanceof Error ? spawnFailure.message : spawnFailure ? String(spawnFailure) : '',
      output.trim().slice(-700),
    ]
      .filter(Boolean)
      .join('\n');
    throw new Error(detail || `Tempo limite aguardando o servidor do jogo em ${url}.`);
  })();

  try {
    return await startPromise;
  } finally {
    startPromise = null;
  }
}

export function createGameLinkService(repoRoot: string): GameLinkService {
  return {
    status: () => getGameLinkStatus(repoRoot),
    start: () => ensureGameDevServer(repoRoot),
  };
}
