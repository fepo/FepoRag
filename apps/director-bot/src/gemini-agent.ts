import { spawn, execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { LocalAgentOptions, LocalAgentResult } from './ollama-agent.js';

const execFileAsync = promisify(execFile);

export function parseGeminiOutput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Gemini CLI encerrou sem resposta.');
  const lines = trimmed.split(/\r?\n/);
  const jsonStart = lines.findIndex((line) => line.trim().startsWith('{'));
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(lines.slice(jsonStart).join('\n')) as {
        response?: string;
        error?: { message?: string } | string;
      };
      if (parsed.error) {
        const msg = typeof parsed.error === 'string' ? parsed.error : parsed.error.message || 'erro desconhecido';
        throw new Error(`Gemini CLI erro: ${msg.slice(0, 1200)}`);
      }
      if (typeof parsed.response === 'string' && parsed.response.trim()) {
        return parsed.response.trim().slice(0, 4000);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Gemini CLI erro:')) throw err;
    }
  }
  return trimmed.slice(0, 4000);
}

export async function ensureGeminiReady(
  binary = process.env.GEMINI_BIN?.trim() || 'gemini',
): Promise<void> {
  try {
    await execFileAsync(binary, ['--version'], {
      timeout: 15_000,
      windowsHide: true,
      shell: process.platform === 'win32' && !path.extname(binary),
    });
  } catch {
    throw new Error(
      `Gemini CLI indisponível (${binary}). Instale com: npm i -g @google/gemini-cli e faça login com: gemini`,
    );
  }
}

async function listDirtyPaths(repoRoot: string): Promise<Set<string>> {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', repoRoot, 'status', '--porcelain', '-uall'],
      { maxBuffer: 8_000_000, windowsHide: true },
    );
    const out = new Set<string>();
    for (const line of stdout.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const filePart = line.slice(3).trim();
      const target = filePart.includes(' -> ') ? filePart.split(' -> ').pop()! : filePart;
      out.add(target.replace(/\\/g, '/').replace(/^"|"$/g, ''));
    }
    return out;
  } catch {
    return new Set<string>();
  }
}

export async function runGeminiAgent(
  options: LocalAgentOptions & { readOnly?: boolean },
): Promise<LocalAgentResult> {
  const binary = process.env.GEMINI_BIN?.trim() || 'gemini';
  const model = process.env.GEMINI_MODEL?.trim();
  const args = [
    '--output-format', 'json',
    '--approval-mode', options.readOnly ? 'plan' : 'yolo',
    ...(model ? ['--model', model] : []),
    '-p', 'Execute a instrução recebida via stdin.',
  ];

  const prompt = options.readOnly
    ? options.prompt
    : `${options.prompt}\n\nRespeite o departamento ${options.department.id}. ` +
      `Arquivos permitidos: ${options.department.ownedPaths.join(', ')}. ` +
      `Áreas restritas: ${options.department.restrictedPaths.join(', ')}. ` +
      `Não altere IDENTITY.md nem docs/01 a docs/07. Não faça commits, push ou mudanças no quadro do Studio. ` +
      `Valide com npm run validate:content, npm test ou npm run build:client quando aplicável e cite os arquivos alterados.`;

  const before = options.readOnly ? new Set<string>() : await listDirtyPaths(options.repoRoot);

  const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd: options.repoRoot,
      windowsHide: true,
      shell: process.platform === 'win32' && !path.extname(binary),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, (options.readOnly ? 8 : 20) * 60 * 1000);

    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { err = (err + chunk.toString('utf8')).slice(-4000); });
    child.stdin.on('error', () => {});
    child.on('error', (spawnErr) => { clearTimeout(timer); reject(spawnErr); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error('Tempo limite do Gemini CLI excedido. Confira alterações parciais.'));
      if (code !== 0) {
        return reject(new Error((err || out || `Gemini CLI saiu com código ${code}.`).slice(-1500)));
      }
      resolve({ stdout: out, stderr: err });
    });
    child.stdin.end(prompt);
  });

  const summary = parseGeminiOutput(stdout || stderr);
  const after = options.readOnly ? new Set<string>() : await listDirtyPaths(options.repoRoot);
  const files = [...after].filter((file) => !before.has(file));
  const checks = new Set<string>();
  for (const match of summary.matchAll(/\b(typecheck|test|validate:content|playtest|build:client)\b/gi)) {
    checks.add(match[1]!.toLowerCase());
  }
  return { summary, files, checks: [...checks] };
}
