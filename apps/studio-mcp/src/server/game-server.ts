import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const GAME_PORT = 5173;
export const GAME_URL = `http://localhost:${GAME_PORT}`;

const CLOSE_GRACE_MS = 4_000;
const PING_TIMEOUT_MS = 15_000;
const WATCHDOG_INTERVAL_MS = 3_000;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

// Injected only by the local test server so closing the browser tab/window stops the server.
const LIFECYCLE_SCRIPT = `<script>
(function(){
  var ping = function(){ fetch('/__feporag/ping',{method:'POST',keepalive:true}).catch(function(){}); };
  ping();
  var t = setInterval(ping, 3000);
  window.addEventListener('pagehide', function(){
    clearInterval(t);
    if (navigator.sendBeacon) navigator.sendBeacon('/__feporag/close');
  });
})();
</script>`;

export interface GameServerStatus {
  running: boolean;
  starting: boolean;
  managed: boolean;
  pid: number | null;
  url: string;
  lastError: string | null;
}

let managedServer: http.Server | null = null;
let startPromise: Promise<GameServerStatus> | null = null;
let lastError: string | null = null;
let hasConnectedClient = false;
let lastPingAt = 0;
let closeTimer: NodeJS.Timeout | null = null;
let watchdogTimer: NodeJS.Timeout | null = null;

function clearLifecycleTimers(): void {
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
  hasConnectedClient = false;
  lastPingAt = 0;
}

function probeHost(host: string, port: number, timeoutMs = 250): Promise<boolean> {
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
    socket.connect(port, host);
  });
}

export async function isPortListening(port = GAME_PORT): Promise<boolean> {
  const [v4, v6] = await Promise.all([
    probeHost('127.0.0.1', port),
    probeHost('::1', port),
  ]);
  return v4 || v6;
}

export async function getGameServerStatus(): Promise<GameServerStatus> {
  const listening = managedServer ? managedServer.listening : await isPortListening();
  return {
    running: listening,
    starting: startPromise !== null,
    managed: Boolean(managedServer && managedServer.listening),
    pid: managedServer && managedServer.listening ? process.pid : null,
    url: GAME_URL,
    lastError,
  };
}

async function runClientBuild(repoRoot: string): Promise<void> {
  const opts = {
    cwd: repoRoot,
    windowsHide: true,
    timeout: 180_000,
    maxBuffer: 10 * 1024 * 1024,
  };
  try {
    if (process.platform === 'win32') {
      await execFileAsync('cmd.exe', ['/d', '/s', '/c', 'npm', 'run', 'build:client'], opts);
    } else {
      await execFileAsync('npm', ['run', 'build:client'], opts);
    }
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = (e.stderr || e.stdout || e.message || 'Falha desconhecida no build').trim();
    throw new Error(`Falha no build do jogo (npm run build:client):\n${detail.slice(-800)}`);
  }
}

function createStaticHandler(distDir: string): http.RequestListener {
  const resolvedRoot = path.resolve(distDir);
  return async (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];

    if (urlPath === '/__feporag/ping') {
      hasConnectedClient = true;
      lastPingAt = Date.now();
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (urlPath === '/__feporag/close') {
      if (managedServer) {
        if (closeTimer) clearTimeout(closeTimer);
        closeTimer = setTimeout(() => {
          void stopGameServer();
        }, CLOSE_GRACE_MS);
      }
      res.writeHead(204);
      res.end();
      return;
    }

    let safeRel = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.(\/|\\|$))+/, '');
    if (safeRel === '/' || safeRel === '\\' || safeRel === '.') {
      safeRel = 'index.html';
    } else if (safeRel.startsWith('/') || safeRel.startsWith('\\')) {
      safeRel = safeRel.slice(1);
    }

    let filePath = path.resolve(resolvedRoot, safeRel);
    if (filePath !== resolvedRoot && !filePath.startsWith(resolvedRoot + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const stat = await fs.stat(filePath);
      if (stat.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
    } catch {
      if (!path.extname(filePath)) {
        filePath = path.join(resolvedRoot, 'index.html');
      } else {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
    }

    try {
      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
      const content = await fs.readFile(filePath);
      if (ext === '.html') {
        const html = content.toString('utf8');
        const injected = html.includes('</body>')
          ? html.replace('</body>', `${LIFECYCLE_SCRIPT}</body>`)
          : `${html}\n${LIFECYCLE_SCRIPT}`;
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
        res.end(injected);
        return;
      }
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  };
}

export async function startGameServer(repoRoot: string): Promise<GameServerStatus> {
  if (managedServer?.listening) {
    lastError = null;
    return getGameServerStatus();
  }
  if (await isPortListening()) {
    lastError = null;
    return getGameServerStatus();
  }
  if (startPromise) {
    return startPromise;
  }

  startPromise = (async () => {
    lastError = null;
    try {
      await runClientBuild(repoRoot);
      const distDir = path.join(repoRoot, 'apps', 'client', 'dist');
      await fs.access(path.join(distDir, 'index.html'));

      clearLifecycleTimers();
      const server = http.createServer(createStaticHandler(distDir));
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(GAME_PORT, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });

      managedServer = server;
      watchdogTimer = setInterval(() => {
        if (hasConnectedClient && Date.now() - lastPingAt > PING_TIMEOUT_MS) {
          void stopGameServer();
        }
      }, WATCHDOG_INTERVAL_MS);

      return getGameServerStatus();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      clearLifecycleTimers();
      if (managedServer) {
        await stopGameServer();
      }
      throw new Error(lastError);
    }
  })();

  try {
    return await startPromise;
  } finally {
    startPromise = null;
  }
}

export async function stopGameServer(): Promise<GameServerStatus> {
  clearLifecycleTimers();
  const server = managedServer;
  managedServer = null;
  if (server) {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });
  }
  lastError = null;
  return getGameServerStatus();
}
