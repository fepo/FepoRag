export const MAX_MEMORY_ENTRIES = 25;
export const MAX_RETRO_SECTIONS = 12;

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b(?:m\d+-[\w-]+|tsk-\d+|aut-[a-f0-9-]+|dsp-\d+|inb-\d+|shw-\d+)\b:?/g, '')
    .replace(/\d{4}-\d{2}-\d{2}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Compacts MEMORY.md: dedupes `### Aprendizado (...)` entries and keeps only the most recent ones.
 * Pure function; returns the new active content and the evicted entries (to archive).
 */
export function consolidateMemoryText(
  content: string,
  max = MAX_MEMORY_ENTRIES,
): { active: string; evicted: string[] } {
  const parts = content.split(/\n(?=### Aprendizado)/);
  const head = parts[0] ?? '';
  const isEntry = /^### Aprendizado/.test(head);
  const intro = isEntry ? '' : head;
  const entries = isEntry ? parts : parts.slice(1);
  const seen = new Set<string>();
  const unique: string[] = [];
  const evicted: string[] = [];
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    const key = normalize(entry.replace(/^### Aprendizado[^\n]*\n/, ''));
    if (seen.has(key)) { evicted.push(entry.trim()); continue; }
    seen.add(key);
    unique.unshift(entry);
  }
  const keep = unique.slice(-max);
  evicted.push(...unique.slice(0, Math.max(0, unique.length - max)).map((e) => e.trim()));
  const active = [intro.trimEnd(), ...keep.map((e) => e.trim())].filter(Boolean).join('\n\n') + '\n';
  return { active, evicted };
}

/** Compacts RETROSPECTIVES.md keeping the most recent `## ` sections. */
export function consolidateRetroText(
  content: string,
  max = MAX_RETRO_SECTIONS,
): { active: string; evicted: string[] } {
  const parts = content.split(/\n(?=## )/);
  const first = parts[0] ?? '';
  const startsWithSection = /^## /.test(first);
  const intro = startsWithSection ? '' : first;
  const sections = startsWithSection ? parts : parts.slice(1);
  const keep = sections.slice(-max);
  const evicted = sections.slice(0, Math.max(0, sections.length - max)).map((s) => s.trim());
  const active = [intro.trimEnd(), ...keep.map((s) => s.trim())].filter(Boolean).join('\n\n') + '\n';
  return { active, evicted };
}
