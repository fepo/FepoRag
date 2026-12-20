import { spawn, execFile } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { LocalAgentOptions, LocalAgentResult } from './ollama-agent.js';

const execFileAsync = promisify(execFile);

export function parseCodexResult(message: string): string {
  let result: { status?: string; summary?: string };
  try {
    result = JSON.parse(message) as typeof result;
  } catch {
    throw new Error('Codex retornou uma resposta sem o formato esperado.');
  }
  if (result.status !== 'completed' || !result.summary?.trim()) {
    throw new Error('Codex bloqueado: ' + (result.summary?.slice(0, 1200) || 'sem resumo.'));
  }
  return result.summary.slice(0, 4000);
}

export async function ensureCodexReady(binary = process.env.CODEX_BIN?.trim() || 'codex'): Promise<void> {
  try {
    await execFileAsync(binary, ['login', 'status'], { timeout: 15000, windowsHide: true });
  } catch {
    throw new Error('Codex CLI indisponível ou sem sessão de login.');
  }
}

export async function runCodexAgent(options: LocalAgentOptions & { readOnly?: boolean }): Promise<LocalAgentResult> {
  const binary = process.env.CODEX_BIN?.trim() || 'codex';
  const schema = fileURLToPath(new URL('../codex-result.schema.json', import.meta.url));
  const args = ['--no-daemon', ...(options.readOnly ? ['--ask-for-approval', 'never'] : []), 'exec', '--json', '--no-subagents', '--sandbox', options.readOnly ? 'read-only' : 'workspace-write', '--output-schema', schema, '--cd', options.repoRoot];
  const model = process.env.CODEX_MODEL?.trim();
  if (model) args.push('--model', model);
  args.push('-');

  const prompt = options.readOnly ? options.prompt : options.prompt + '\n\nExecute a tarefa como fallback do Gemini. Respeite as áreas do departamento ' +
    options.department.id + '. Arquivos permitidos: ' + options.department.ownedPaths.join(', ') +
    '. Áreas restritas: ' + options.department.restrictedPaths.join(', ') +
    '. Não altere IDENTITY.md nem docs/01 a docs/07. Não faça commits, push ou mudanças no quadro do Studio. ' +
    'O Cronos registrará a entrega. Valide as alterações. Corrija problemas técnicos na sua área proativamente e não aborte por pastas opcionais ausentes; se estiver bloqueado por arquivo de outro departamento, cite explicitamente o caminho completo do arquivo ao retornar status blocked para roteamento automático ao responsável.';

  return await new Promise<LocalAgentResult>((resolve, reject) => {
    const child = spawn(binary, args, { cwd: options.repoRoot, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const files = new Set<string>();
    const checks = new Set<string>();
    let summary = '';
    let failure = '';
    let stderr = '';
    let approvalRequired = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, (options.readOnly ? 8 : 20) * 60 * 1000);
    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      let event: {
        type?: string;
        message?: string;
        error?: { message?: string };
        item?: { type?: string; text?: string; changes?: Array<{ path?: string }>; command?: string; exit_code?: number };
      };
      try { event = JSON.parse(line) as typeof event; } catch { return; }
      if (event.type === 'error' || event.type === 'turn.failed') failure = event.error?.message || event.message || failure;
      if (event.type !== 'item.completed' || !event.item) return;
      const item = event.item;
      if (item.type === 'agent_message' && item.text) summary = item.text.slice(0, 4000);
      if (item.type === 'file_change') {
        for (const change of item.changes ?? []) {
          if (change.path) files.add(path.isAbsolute(change.path) ? path.relative(options.repoRoot, change.path).replace(/\\/g, '/') : change.path.replace(/\\/g, '/'));
        }
      }
      if (item.type === 'command_execution' && item.exit_code === 0 && item.command) {
        const check = item.command.match(/\bnpm(?:\.cmd)?\s+(?:run\s+)?(typecheck|test|validate:content|playtest)\b/i)?.[1];
        if (check) checks.add(check);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-2000);
      if (/configured to ask a human for approval/i.test(stderr)) approvalRequired = true;
    });
    child.stdin.on('error', () => {});
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error('Tempo limite do Codex excedido. Confira alterações parciais.'));
      if (code !== 0 || failure || !summary) {
        if (approvalRequired) return reject(new Error('Codex bloqueado: execução não interativa exige aprovação humana.'));
        return reject(new Error((failure || stderr || 'Codex encerrou sem resposta.').slice(-1200)));
      }
      try {
        resolve({ summary: parseCodexResult(summary), files: [...files], checks: [...checks] });
      } catch (err) {
        if (approvalRequired) return reject(new Error('Codex bloqueado: execução não interativa exige aprovação humana.'));
        reject(err);
      }
    });
    child.stdin.end(prompt);
  });
}
