import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DepartmentConfig } from '../../../packages/studio-core/dist/src/index.js';
import { withOllamaLease, type LocalAgentResult } from './ollama-agent.js';

const execFileAsync = promisify(execFile);

async function git(root: string, args: string[]): Promise<Buffer> {
  const result = await execFileAsync('git', ['-C', root, ...args], { encoding: 'buffer', maxBuffer: 32_000_000, windowsHide: true });
  return result.stdout;
}

function matches(file: string, entry: string): boolean {
  const prefix = entry.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const name = file.toLowerCase();
  return Boolean(prefix) && (name === prefix || name.startsWith(`${prefix}/`));
}

async function readFileOrMissing(root: string, file: string): Promise<Buffer | null> {
  const parts = file.split('/');
  if (path.isAbsolute(file) || /^[a-z]:/i.test(file) || parts.some((part) => !part || part === '.' || part === '..' || part === '.git')) {
    throw new Error(`Caminho inválido: ${file}`);
  }
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (!stat) return null;
    if (stat.isSymbolicLink()) throw new Error(`Link não suportado: ${file}`);
  }
  return fs.readFile(current);
}

async function unlinkNodeModulesJunction(checkout: string, linked: boolean): Promise<void> {
  if (!linked) return;
  const target = path.join(checkout, 'node_modules');
  await fs.unlink(target).catch(() => {});
}

async function prepareDependencies(checkout: string, root: string): Promise<boolean> {
  const rootNodeModules = path.join(root, 'node_modules');
  const checkoutNodeModules = path.join(checkout, 'node_modules');
  const rootStat = await fs.stat(rootNodeModules).catch(() => null);
  if (rootStat?.isDirectory()) {
    const existing = await fs.lstat(checkoutNodeModules).catch(() => null);
    if (!existing) {
      try {
        await fs.symlink(rootNodeModules, checkoutNodeModules, process.platform === 'win32' ? 'junction' : 'dir');
        return true;
      } catch {
        // Fallback to npm install below if symlink/junction fails
      }
    }
  }
  const executable = process.platform === 'win32' ? 'cmd.exe' : 'npm';
  const install = ['install', '--prefer-offline', '--no-save', '--package-lock=false', '--no-audit', '--no-fund'];
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'npm', ...install] : install;
  try {
    await execFileAsync(executable, args, { cwd: checkout, timeout: 600000, maxBuffer: 4_000_000, windowsHide: true });
    return false;
  } catch (err) {
    const stderr = (err as Error & { stderr?: string }).stderr ?? '';
    throw new Error(`Falha ao preparar dependências do projeto. ${stderr.split(/\r?\n/).slice(0, 4).join(' ').slice(0, 600)}`);
  }
}

async function removeWorktreeSafely(root: string, parent: string, checkout: string): Promise<void> {
  await git(root, ['worktree', 'remove', '--force', checkout]).catch(() => {});
  await fs.rm(parent, { recursive: true, force: true }).catch(() => {});
}

async function listDirtyOwnedFiles(
  root: string,
  department: Pick<DepartmentConfig, 'ownedPaths' | 'restrictedPaths'>,
): Promise<string[]> {
  const modified = await git(root, ['diff', '--name-only', '--no-renames', '-z']);
  const staged = await git(root, ['diff', '--cached', '--name-only', '--no-renames', '-z']);
  const untracked = await git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  const all = [
    ...new Set(
      `${modified.toString()}${staged.toString()}${untracked.toString()}`
        .split('\0')
        .filter((f) => Boolean(f) && f !== 'node_modules' && !f.startsWith('node_modules/')),
    ),
  ];
  return all.filter(
    (file) =>
      !(/(^|\/)(?:IDENTITY|AGENTS)\.md$/i.test(file) || /^docs\/0[1-7]-/i.test(file)) &&
      department.ownedPaths.some((entry) => matches(file, entry)) &&
      !department.restrictedPaths.some((entry) => matches(file, entry)),
  );
}

function buffersEqual(a: Buffer | null, b: Buffer | null): boolean {
  if (a === null || b === null) return a === b;
  return a.equals(b);
}

export async function runInTaskWorktree(
  root: string,
  department: Pick<DepartmentConfig, 'ownedPaths' | 'restrictedPaths'>,
  execute: (checkout: string) => Promise<LocalAgentResult>,
  prepare?: (checkout: string) => Promise<void>,
): Promise<LocalAgentResult> {
  if (!department.ownedPaths.length) throw new Error('Departamento sem área para worktree.');
  const base = (await git(root, ['rev-parse', 'HEAD'])).toString().trim();
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'feporag-task-'));
  const checkout = path.join(parent, 'checkout');
  try {
    await git(root, ['worktree', 'add', '--detach', checkout, base]);
  } catch (err) {
    await fs.rm(parent, { recursive: true, force: true });
    throw err;
  }
  let linkedNodeModules = false;
  let hasEdits = false;
  let isConflict = false;
  try {
    // Seed dirty owned files from root into the worktree so uncommitted prior work
    // is built upon instead of triggering false integration conflicts against HEAD.
    const dirtyOwned = await listDirtyOwnedFiles(root, department);
    const initialSnapshots = new Map<string, Buffer | null>();
    for (const file of dirtyOwned) {
      const snap = await readFileOrMissing(root, file);
      initialSnapshots.set(file, snap);
      const target = path.join(checkout, file);
      if (snap === null) {
        await fs.unlink(target).catch(() => {});
      } else {
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, snap);
      }
    }

    if (prepare) await prepare(checkout);
    else linkedNodeModules = await prepareDependencies(checkout, root);
    const result = await execute(checkout);
    const changed = await git(checkout, ['diff', '--name-only', '--no-renames', '-z', base]);
    const untracked = await git(checkout, ['ls-files', '--others', '--exclude-standard', '-z']);
    const candidateFiles = [...new Set(`${changed.toString()}${untracked.toString()}`.split('\0').filter((f) => Boolean(f) && f !== 'node_modules' && !f.startsWith('node_modules/')))];
    const files: string[] = [];
    for (const file of candidateFiles) {
      if (initialSnapshots.has(file)) {
        const next = await readFileOrMissing(checkout, file);
        if (buffersEqual(next, initialSnapshots.get(file) ?? null)) continue;
      }
      files.push(file);
    }
    hasEdits = files.length > 0;
    for (const file of files) {
      if (/(^|\/)(?:IDENTITY|AGENTS)\.md$/i.test(file) || /^docs\/0[1-7]-/i.test(file) ||
        !department.ownedPaths.some((entry) => matches(file, entry)) || department.restrictedPaths.some((entry) => matches(file, entry))) {
        throw new Error(`Arquivo fora da área atribuída: ${file}`);
      }
    }
    const changes = await Promise.all(files.map(async (file) => {
      const original = initialSnapshots.has(file)
        ? (initialSnapshots.get(file) ?? null)
        : (await git(root, ['ls-tree', '--name-only', base, '--', `:(literal)${file}`])).length > 0
          ? await git(root, ['show', `${base}:${file}`])
          : null;
      return { file, original, next: await readFileOrMissing(checkout, file) };
    }));
    let integrated = false;
    for (let attempt = 0; attempt < 50 && !integrated; attempt++) {
      const acquired = await withOllamaLease(path.join(root, '.task-integration'), async () => {
        for (const change of changes) {
          const current = await readFileOrMissing(root, change.file);
          if (!buffersEqual(current, change.original)) {
            isConflict = true;
            throw new Error(`Conflito na integração de ${change.file}.`);
          }
        }
        for (const change of changes) {
          const target = path.join(root, change.file);
          if (change.next === null) await fs.unlink(target);
          else { await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, change.next); }
        }
        return true;
      });
      integrated = acquired === true;
      if (!integrated) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!integrated) throw new Error('Integração ocupada.');
    await unlinkNodeModulesJunction(checkout, linkedNodeModules);
    await removeWorktreeSafely(root, parent, checkout);
    return { ...result, files };
  } catch (err) {
    await unlinkNodeModulesJunction(checkout, linkedNodeModules);
    const shouldPreserve = isConflict && hasEdits;
    if (!shouldPreserve) {
      await removeWorktreeSafely(root, parent, checkout);
      throw err;
    }
    throw new Error(`${err instanceof Error ? err.message : String(err)} Worktree preservada em ${checkout}.`);
  }
}
