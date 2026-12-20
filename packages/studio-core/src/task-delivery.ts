import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function fingerprintTaskFiles(root: string, files: string[]): Promise<string> {
  if (!files.length) throw new Error('Informe os arquivos da entrega.');
  const normalized = [...new Set(files.map((file) => file.replace(/\\/g, '/')))].sort();
  const hash = createHash('sha256');
  for (const file of normalized) {
    const parts = file.split('/');
    if (path.isAbsolute(file) || /^[a-z]:/i.test(file) || parts.some((part) => !part || part === '.' || part === '..' || part === '.git')) {
      throw new Error(`Caminho inválido na entrega: ${file}`);
    }
    let absolute = path.resolve(root);
    let missing = false;
    for (const part of parts) {
      absolute = path.join(absolute, part);
      const stat = await fs.lstat(absolute).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      });
      if (!stat) { missing = true; break; }
      if (stat.isSymbolicLink()) throw new Error(`Link não suportado na entrega: ${file}`);
    }
    hash.update(JSON.stringify([file, missing ? null : createHash('sha256').update(await fs.readFile(absolute)).digest('hex')]));
  }
  return hash.digest('hex');
}
