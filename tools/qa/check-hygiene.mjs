import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..', '..');

const PURE_PACKAGES = ['packages/shared', 'packages/game-core'];

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.vite',
  '.turbo',
  'coverage',
]);

const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
]);

const FORBIDDEN_IMPORT_SPECIFIER_RE =
  /^(three|react|react-dom|@react-three|pixi\.js|phaser|window|document)(\/|$)/i;

const FORBIDDEN_PKG_DEPS = new Set([
  'three',
  '@types/three',
  'react',
  'react-dom',
  '@types/react',
  '@types/react-dom',
  'vite',
]);

const DOM_GLOBALS = [
  'window',
  'document',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'navigator',
  'HTMLElement',
  'HTMLCanvasElement',
  'WebGLRenderingContext',
  'requestAnimationFrame',
  'cancelAnimationFrame',
];

const DOM_GLOBAL_RE = new RegExp(`\\b(${DOM_GLOBALS.join('|')})\\b`, 'g');
const GLOBAL_THIS_DOM_RE = new RegExp(
  `\\b(?:globalThis|self)\\.(${DOM_GLOBALS.join('|')})\\b`,
  'g',
);

const ORPHAN_FILE_EXTENSIONS = new Set([
  '.tmp',
  '.bak',
  '.orig',
  '.rej',
  '.swp',
  '.swo',
]);

const ORPHAN_EXACT_NAMES = new Set(['Thumbs.db', '.DS_Store', 'desktop.ini']);

const VALID_TASK_STATUSES = new Set(['backlog', 'in_progress', 'review', 'done']);

function toPosixRelative(repoRoot, absPath) {
  return path.relative(repoRoot, absPath).split(path.sep).join('/');
}

/**
 * Strips JS/TS comments while preserving line breaks so line numbers remain exact.
 * Optionally blanks string/template literal interiors while preserving `${...}` code
 * expressions inside template literals to avoid both false positives and blind spots.
 */
function stripJsTokens(source, blankStrings) {
  let out = '';
  let i = 0;
  const n = source.length;
  let state = 'code'; // code | lineComment | blockComment | single | double | template
  const templateBraceDepths = [];

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : '';

    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'lineComment';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'blockComment';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === "'") {
        state = 'single';
        out += ch;
        i += 1;
        continue;
      }
      if (ch === '"') {
        state = 'double';
        out += ch;
        i += 1;
        continue;
      }
      if (ch === '`') {
        state = 'template';
        out += ch;
        i += 1;
        continue;
      }
      if (templateBraceDepths.length > 0) {
        if (ch === '{') {
          templateBraceDepths[templateBraceDepths.length - 1] += 1;
        } else if (ch === '}') {
          const depth = templateBraceDepths[templateBraceDepths.length - 1];
          if (depth === 0) {
            templateBraceDepths.pop();
            state = 'template';
            out += ch;
            i += 1;
            continue;
          }
          templateBraceDepths[templateBraceDepths.length - 1] = depth - 1;
        }
      }
      out += ch;
      i += 1;
      continue;
    }

    if (state === 'lineComment') {
      if (ch === '\n') {
        state = 'code';
        out += '\n';
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }

    if (state === 'blockComment') {
      if (ch === '*' && next === '/') {
        state = 'code';
        out += '  ';
        i += 2;
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }

    // Inside string / template literal
    if (ch === '\\' && i + 1 < n) {
      out += blankStrings ? (next === '\n' ? ' \n' : '  ') : ch + next;
      i += 2;
      continue;
    }

    if (state === 'template' && ch === '$' && next === '{') {
      templateBraceDepths.push(0);
      state = 'code';
      out += '${';
      i += 2;
      continue;
    }

    if (
      (state === 'single' && ch === "'") ||
      (state === 'double' && ch === '"') ||
      (state === 'template' && ch === '`')
    ) {
      state = 'code';
      out += ch;
      i += 1;
      continue;
    }

    if (blankStrings) {
      out += ch === '\n' ? '\n' : ' ';
    } else {
      out += ch;
    }
    i += 1;
  }

  return out;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function walkFiles(dirPath, onFile) {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkFiles(path.join(dirPath, entry.name), onFile);
    } else if (entry.isFile()) {
      onFile(path.join(dirPath, entry.name), entry.name);
    }
  }
}

function checkPurePackageBoundaries(repoRoot) {
  const errors = [];
  const warnings = [];
  let scannedFiles = 0;
  const checkedPackages = [];

  for (const relPkg of PURE_PACKAGES) {
    const pkgDir = path.join(repoRoot, relPkg);
    if (!fs.existsSync(pkgDir)) {
      warnings.push(`Pacote puro esperado não encontrado (ainda não criado): ${relPkg}`);
      continue;
    }
    checkedPackages.push(relPkg);

    // 1. Check package.json dependencies
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
      try {
        const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
        for (const depField of [
          'dependencies',
          'devDependencies',
          'peerDependencies',
          'optionalDependencies',
        ]) {
          const deps = pkgJson[depField];
          if (!deps || typeof deps !== 'object') continue;
          for (const depName of Object.keys(deps)) {
            if (FORBIDDEN_PKG_DEPS.has(depName.toLowerCase())) {
              errors.push(
                `[Fronteira Arquitetural] ${relPkg}/package.json declara dependência proibida de DOM/Render em "${depField}": "${depName}".`,
              );
            }
          }
        }
      } catch (err) {
        errors.push(
          `[Fronteira Arquitetural] Falha ao ler ${relPkg}/package.json: ${err.message}`,
        );
      }
    }

    // 2. Scan source files inside pure package
    walkFiles(pkgDir, (absFile, fileName) => {
      const ext = path.extname(fileName).toLowerCase();
      if (!SOURCE_EXTENSIONS.has(ext)) return;
      scannedFiles += 1;

      const relFile = toPosixRelative(repoRoot, absFile);
      const raw = fs.readFileSync(absFile, 'utf8');
      const noComments = stripJsTokens(raw, false);
      const codeOnly = stripJsTokens(raw, true);

      // 2a. Static imports/re-exports, side-effect imports, dynamic import(), and require()
      const importPatterns = [
        /\b(?:import|export)\s+(?:type\s+)?[^;=]+?\s+from\s+['"]([^'"]+)['"]/g,
        /\bimport\s+['"]([^'"]+)['"]/g,
        /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
      ];

      const reportedImportKeys = new Set();
      for (const regex of importPatterns) {
        regex.lastIndex = 0;
        let match;
        while ((match = regex.exec(noComments)) !== null) {
          const specifier = match[1];
          if (FORBIDDEN_IMPORT_SPECIFIER_RE.test(specifier)) {
            const line = lineNumberAt(noComments, match.index);
            const key = `${line}:${specifier}`;
            if (!reportedImportKeys.has(key)) {
              reportedImportKeys.add(key);
              errors.push(
                `[Fronteira Arquitetural] ${relFile}:${line} importa módulo proibido de browser/render: "${specifier}".`,
              );
            }
          }
        }
      }

      // 2b. globalThis.<dom> / self.<dom>
      const reportedDomLines = new Set();
      GLOBAL_THIS_DOM_RE.lastIndex = 0;
      let gMatch;
      while ((gMatch = GLOBAL_THIS_DOM_RE.exec(codeOnly)) !== null) {
        const line = lineNumberAt(codeOnly, gMatch.index);
        const token = gMatch[0];
        const key = `${line}:${gMatch[1]}`;
        if (!reportedDomLines.has(key)) {
          reportedDomLines.add(key);
          errors.push(
            `[Fronteira Arquitetural] ${relFile}:${line} acessa global de DOM/browser proibido: "${token}".`,
          );
        }
      }

      // 2c. Direct DOM/browser globals (excluding member properties like foo.window or object keys like window:)
      DOM_GLOBAL_RE.lastIndex = 0;
      let dMatch;
      while ((dMatch = DOM_GLOBAL_RE.exec(codeOnly)) !== null) {
        const idx = dMatch.index;
        const name = dMatch[1];
        const line = lineNumberAt(codeOnly, idx);
        const key = `${line}:${name}`;
        if (reportedDomLines.has(key)) continue;

        // Inspect previous non-whitespace char
        let prevIdx = idx - 1;
        while (prevIdx >= 0 && /[ \t]/.test(codeOnly[prevIdx])) prevIdx -= 1;
        const prevChar = prevIdx >= 0 ? codeOnly[prevIdx] : '';

        // Skip property access on arbitrary object (e.g., obj.window), since globalThis/self is already caught above
        if (prevChar === '.') continue;

        // Inspect next non-whitespace char
        let nextIdx = idx + name.length;
        while (nextIdx < codeOnly.length && /[ \t]/.test(codeOnly[nextIdx])) nextIdx += 1;
        const nextChar = nextIdx < codeOnly.length ? codeOnly[nextIdx] : '';

        // Skip object literal keys / TS property declarations like `window: number` or `window?: number`
        if (nextChar === ':' || (nextChar === '?' && codeOnly[nextIdx + 1] === ':')) {
          continue;
        }

        reportedDomLines.add(key);
        errors.push(
          `[Fronteira Arquitetural] ${relFile}:${line} referencia global de DOM/browser proibido: "${name}".`,
        );
      }
    });
  }

  return {
    id: 'pure-package-boundaries',
    name: 'Fronteiras Arquiteturais (Zero DOM/Three/React em shared e game-core)',
    ok: errors.length === 0,
    details: `${checkedPackages.length}/${PURE_PACKAGES.length} pacotes verificados, ${scannedFiles} arquivos analisados`,
    errors,
    warnings,
  };
}

function checkOrphanTempFiles(repoRoot) {
  const errors = [];
  const warnings = [];
  let scannedFiles = 0;

  walkFiles(repoRoot, (absFile, fileName) => {
    scannedFiles += 1;
    const ext = path.extname(fileName).toLowerCase();
    const isOrphan =
      ORPHAN_FILE_EXTENSIONS.has(ext) ||
      ORPHAN_EXACT_NAMES.has(fileName) ||
      fileName.endsWith('~');

    if (isOrphan) {
      const relFile = toPosixRelative(repoRoot, absFile);
      errors.push(`[Zero-Lixo] Arquivo temporário/órfão detectado no repositório: ${relFile}`);
    }
  });

  return {
    id: 'orphan-temp-files',
    name: 'Política Zero-Lixo (Arquivos Temporários e Órfãos)',
    ok: errors.length === 0,
    details: `${scannedFiles} arquivos inspecionados (ignorando node_modules, .git, dist)`,
    errors,
    warnings,
  };
}

function checkStudioGovernance(repoRoot) {
  const errors = [];
  const warnings = [];

  const orgChartPath = path.join(repoRoot, 'studio', 'org-chart.json');
  const tasksPath = path.join(repoRoot, 'studio', 'board', 'tasks.json');

  if (!fs.existsSync(orgChartPath)) {
    errors.push('[Governança Studio] Arquivo obrigatório ausente: studio/org-chart.json');
  }
  if (!fs.existsSync(tasksPath)) {
    errors.push('[Governança Studio] Arquivo obrigatório ausente: studio/board/tasks.json');
  }

  if (errors.length > 0) {
    return {
      id: 'studio-governance',
      name: 'Governança do Estúdio (tasks.json vs org-chart.json)',
      ok: false,
      details: 'Arquivos de governança ausentes',
      errors,
      warnings,
    };
  }

  let orgChart;
  let board;
  try {
    orgChart = JSON.parse(fs.readFileSync(orgChartPath, 'utf8'));
  } catch (err) {
    errors.push(`[Governança Studio] JSON inválido em studio/org-chart.json: ${err.message}`);
  }

  try {
    board = JSON.parse(fs.readFileSync(tasksPath, 'utf8'));
  } catch (err) {
    errors.push(`[Governança Studio] JSON inválido em studio/board/tasks.json: ${err.message}`);
  }

  if (errors.length > 0) {
    return {
      id: 'studio-governance',
      name: 'Governança do Estúdio (tasks.json vs org-chart.json)',
      ok: false,
      details: 'Falha ao parsear JSON de governança',
      errors,
      warnings,
    };
  }

  const departments = Array.isArray(orgChart.departments) ? orgChart.departments : [];
  if (departments.length === 0) {
    errors.push('[Governança Studio] studio/org-chart.json não possui departamentos válidos.');
  }

  const validDeptIds = new Set();
  for (const dept of departments) {
    if (!dept || typeof dept.id !== 'string' || dept.id.trim().length === 0) {
      errors.push('[Governança Studio] Departamento sem "id" válido em studio/org-chart.json.');
      continue;
    }
    if (validDeptIds.has(dept.id)) {
      errors.push(`[Governança Studio] Departamento duplicado em studio/org-chart.json: "${dept.id}".`);
    }
    validDeptIds.add(dept.id);
  }

  const tasks = Array.isArray(board.tasks) ? board.tasks : null;
  if (!tasks) {
    errors.push('[Governança Studio] studio/board/tasks.json deve conter um array "tasks".');
    return {
      id: 'studio-governance',
      name: 'Governança do Estúdio (tasks.json vs org-chart.json)',
      ok: false,
      details: 'Estrutura inválida em tasks.json',
      errors,
      warnings,
    };
  }

  const seenIds = new Set();
  for (let i = 0; i < tasks.length; i += 1) {
    const task = tasks[i];
    const label = task?.id ? `Tarefa "${task.id}"` : `Tarefa no índice ${i}`;

    if (!task || typeof task !== 'object') {
      errors.push(`[Governança Studio] ${label} não é um objeto válido.`);
      continue;
    }
    if (typeof task.id !== 'string' || task.id.trim().length === 0) {
      errors.push(`[Governança Studio] ${label} não possui "id" válido.`);
    } else if (seenIds.has(task.id)) {
      errors.push(`[Governança Studio] ID de tarefa duplicado em tasks.json: "${task.id}".`);
    } else {
      seenIds.add(task.id);
    }

    if (typeof task.departmentId !== 'string' || !validDeptIds.has(task.departmentId)) {
      errors.push(
        `[Governança Studio] ${label} possui "departmentId" inválido ("${task.departmentId ?? ''}") — departamentos válidos: ${[...validDeptIds].join(', ')}.`,
      );
    }

    if (typeof task.parentAgentId !== 'string' || task.parentAgentId.trim().length === 0) {
      errors.push(
        `[Governança Studio] ${label} não possui "parentAgentId" obrigatório (regra de Agente Pai / Guardião).`,
      );
    } else if (!validDeptIds.has(task.parentAgentId)) {
      errors.push(
        `[Governança Studio] ${label} possui "parentAgentId" inválido ("${task.parentAgentId}") — não existe em studio/org-chart.json.`,
      );
    }

    if (typeof task.status !== 'string' || !VALID_TASK_STATUSES.has(task.status)) {
      errors.push(
        `[Governança Studio] ${label} possui "status" inválido ("${task.status ?? ''}").`,
      );
    }
  }

  // Validate dependsOn cross-references
  for (const task of tasks) {
    if (!task || typeof task !== 'object' || !Array.isArray(task.dependsOn)) continue;
    for (const depId of task.dependsOn) {
      if (depId === task.id) {
        errors.push(`[Governança Studio] Tarefa "${task.id}" depende de si mesma.`);
      } else if (!seenIds.has(depId)) {
        errors.push(
          `[Governança Studio] Tarefa "${task.id}" depende de tarefa inexistente "${depId}".`,
        );
      }
    }
  }

  return {
    id: 'studio-governance',
    name: 'Governança do Estúdio (tasks.json vs org-chart.json)',
    ok: errors.length === 0,
    details: `${tasks.length} tarefas validadas contra ${validDeptIds.size} departamentos`,
    errors,
    warnings,
  };
}

/**
 * Runs the complete Zero-Lixo & architectural boundaries hygiene audit.
 * @param {string} [repoRoot]
 */
export function runHygieneCheck(repoRoot = DEFAULT_REPO_ROOT) {
  const resolvedRoot = path.resolve(repoRoot);
  const startedAt = Date.now();

  const checks = [
    checkPurePackageBoundaries(resolvedRoot),
    checkOrphanTempFiles(resolvedRoot),
    checkStudioGovernance(resolvedRoot),
  ];

  const errors = checks.flatMap((c) => c.errors);
  const warnings = checks.flatMap((c) => c.warnings);
  const durationMs = Date.now() - startedAt;

  return {
    ok: errors.length === 0,
    repoRoot: resolvedRoot,
    durationMs,
    checks,
    errors,
    warnings,
    summary: {
      totalChecks: checks.length,
      passedChecks: checks.filter((c) => c.ok).length,
      failedChecks: checks.filter((c) => !c.ok).length,
      errorCount: errors.length,
      warningCount: warnings.length,
    },
  };
}

export function formatHygieneReport(result) {
  const lines = [];
  lines.push('=== FepoRag QA — Auditoria Zero-Lixo & Fronteiras Arquiteturais ===');
  lines.push(`Repositório: ${result.repoRoot}`);
  lines.push('');

  for (const check of result.checks) {
    const badge = check.ok ? '[PASS]' : '[FAIL]';
    lines.push(`${badge} ${check.name}`);
    lines.push(`       ${check.details}`);
    for (const warn of check.warnings) {
      lines.push(`       [WARN] ${warn}`);
    }
    for (const err of check.errors) {
      lines.push(`       [ERRO] ${err}`);
    }
  }

  lines.push('');
  const verdict = result.ok ? 'APROVADO' : 'REPROVADO';
  lines.push(
    `Resultado: ${verdict} (${result.summary.passedChecks}/${result.summary.totalChecks} checks ok, ${result.summary.errorCount} erros, ${result.summary.warningCount} avisos, ${result.durationMs}ms)`,
  );
  return lines.join('\n');
}

function parseCliArgs(argv) {
  let repoRoot = DEFAULT_REPO_ROOT;
  let jsonOutput = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      jsonOutput = true;
    } else if (arg === '--root' && argv[i + 1]) {
      repoRoot = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return { repoRoot, jsonOutput };
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const { repoRoot, jsonOutput } = parseCliArgs(process.argv.slice(2));
  const result = runHygieneCheck(repoRoot);
  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatHygieneReport(result));
  }
  process.exitCode = result.ok ? 0 : 1;
}
