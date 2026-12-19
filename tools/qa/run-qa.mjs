import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatHygieneReport, runHygieneCheck } from './check-hygiene.mjs';
import { runBalanceReport } from './balance-report.mjs';
import { formatJevReview, runJevReview } from './jev-review.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const CONTENT_FILE_MAP = [
  ['houses', 'houses.json'],
  ['classes', 'classes.json'],
  ['spells', 'spells.json'],
  ['monsters', 'monsters.json'],
  ['seals', 'seals.json'],
  ['items', 'items.json'],
  ['maps', 'maps.json'],
];

function createColors(enabled) {
  if (!enabled) {
    const id = (s) => s;
    return { bold: id, green: id, red: id, yellow: id, cyan: id, dim: id };
  }
  return {
    bold: (s) => `\x1b[1m${s}\x1b[0m`,
    green: (s) => `\x1b[32m${s}\x1b[0m`,
    red: (s) => `\x1b[31m${s}\x1b[0m`,
    yellow: (s) => `\x1b[33m${s}\x1b[0m`,
    cyan: (s) => `\x1b[36m${s}\x1b[0m`,
    dim: (s) => `\x1b[2m${s}\x1b[0m`,
  };
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function runShellCommand(command, cwd = REPO_ROOT) {
  const startedAt = Date.now();
  const proc = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
    env: { ...process.env },
  });
  const durationMs = Date.now() - startedAt;
  const output = [proc.stdout ?? '', proc.stderr ?? '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n');

  if (proc.error) {
    return {
      ok: false,
      exitCode: proc.status ?? 1,
      durationMs,
      output: output ? `${output}\n${proc.error.message}` : proc.error.message,
    };
  }
  return {
    ok: proc.status === 0,
    exitCode: proc.status ?? 1,
    durationMs,
    output,
  };
}

function runNodeScript(scriptPath, args = [], cwd = REPO_ROOT) {
  const startedAt = Date.now();
  const proc = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    shell: false,
    encoding: 'utf8',
    env: { ...process.env },
  });
  const durationMs = Date.now() - startedAt;
  const output = [proc.stdout ?? '', proc.stderr ?? '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n');

  if (proc.error) {
    return {
      ok: false,
      exitCode: proc.status ?? 1,
      durationMs,
      output: output ? `${output}\n${proc.error.message}` : proc.error.message,
    };
  }
  return {
    ok: proc.status === 0,
    exitCode: proc.status ?? 1,
    durationMs,
    output,
  };
}

function indentBlock(text, spaces = 4) {
  const pad = ' '.repeat(spaces);
  return text
    .split(/\r?\n/)
    .map((line) => `${pad}${line}`)
    .join('\n');
}

async function stepTypecheck(repoRoot) {
  const res = runShellCommand('npm run typecheck', repoRoot);
  return {
    id: 'typecheck',
    name: '1. Typecheck (npm run typecheck)',
    status: res.ok ? 'PASS' : 'FAIL',
    durationMs: res.durationMs,
    summary: res.ok ? 'Sem erros de tipagem TypeScript' : `Falhou com exit code ${res.exitCode}`,
    output: res.output,
  };
}

async function stepBuildWorkspaces(repoRoot) {
  const startedAt = Date.now();
  const outputs = [];
  const built = [];
  const skipped = [];

  const targets = [
    { pkg: '@feporag/shared', dir: path.join(repoRoot, 'packages', 'shared'), required: true },
    { pkg: '@feporag/game-core', dir: path.join(repoRoot, 'packages', 'game-core'), required: false },
    { pkg: '@feporag/studio-jev', dir: path.join(repoRoot, 'packages', 'studio-jev'), required: false },
  ];

  let allOk = true;
  for (const target of targets) {
    const pkgJson = readJsonIfExists(path.join(target.dir, 'package.json'));
    if (!pkgJson || !pkgJson.scripts?.build) {
      if (target.required) {
        allOk = false;
        outputs.push(`Pacote obrigatório ${target.pkg} não encontrado ou sem script "build".`);
      } else {
        skipped.push(target.pkg);
      }
      continue;
    }

    const res = runShellCommand(`npm --workspace=${target.pkg} run build`, repoRoot);
    if (res.output) outputs.push(`[${target.pkg}]\n${res.output}`);
    if (res.ok) {
      built.push(target.pkg);
    } else {
      allOk = false;
      outputs.push(`[${target.pkg}] Build falhou com exit code ${res.exitCode}.`);
    }
  }

  const durationMs = Date.now() - startedAt;
  const parts = [];
  if (built.length > 0) parts.push(`build ok: ${built.join(', ')}`);
  if (skipped.length > 0) parts.push(`ignorado (ausente): ${skipped.join(', ')}`);

  return {
    id: 'build',
    name: '2. Build de @feporag/shared e @feporag/game-core',
    status: allOk ? 'PASS' : 'FAIL',
    durationMs,
    summary: allOk ? parts.join(' | ') : 'Falha no build de workspace',
    output: outputs.join('\n\n'),
  };
}

async function stepValidateContent(repoRoot) {
  const startedAt = Date.now();
  const contentDir = path.join(repoRoot, 'packages', 'content');

  if (!fs.existsSync(contentDir)) {
    return {
      id: 'content-validate',
      name: '3. Validação de Schemas & Referências (packages/content)',
      status: 'SKIP',
      durationMs: Date.now() - startedAt,
      summary: 'packages/content ainda não presente',
      output: '',
    };
  }

  // Prefer packages/content/scripts/validate.mjs if present
  const validateScript = path.join(contentDir, 'scripts', 'validate.mjs');
  if (fs.existsSync(validateScript)) {
    const res = runNodeScript(validateScript, [], contentDir);
    return {
      id: 'content-validate',
      name: '3. Validação de Schemas & Referências (packages/content)',
      status: res.ok ? 'PASS' : 'FAIL',
      durationMs: res.durationMs,
      summary: res.ok
        ? 'Schemas Zod e referências cruzadas validados via packages/content/scripts/validate.mjs'
        : `Validação falhou com exit code ${res.exitCode}`,
      output: res.output,
    };
  }

  // Fallback 1: packages/content/index.mjs exporting validateContentBundle
  const contentEntry = path.join(contentDir, 'index.mjs');
  if (fs.existsSync(contentEntry)) {
    try {
      const mod = await import(pathToFileURL(contentEntry).href);
      if (typeof mod.validateContentBundle === 'function') {
        const result = await mod.validateContentBundle();
        const ok =
          result === true ||
          (result && typeof result === 'object' && result.ok !== false && !(result.errors?.length > 0));
        return {
          id: 'content-validate',
          name: '3. Validação de Schemas & Referências (packages/content)',
          status: ok ? 'PASS' : 'FAIL',
          durationMs: Date.now() - startedAt,
          summary: ok
            ? 'Validado via validateContentBundle()'
            : 'validateContentBundle() reportou erros',
          output: result?.errors ? result.errors.join('\n') : '',
        };
      }
    } catch (err) {
      return {
        id: 'content-validate',
        name: '3. Validação de Schemas & Referências (packages/content)',
        status: 'FAIL',
        durationMs: Date.now() - startedAt,
        summary: 'Erro ao executar validateContentBundle() de packages/content/index.mjs',
        output: err.stack || err.message,
      };
    }
  }

  // Fallback 2: direct validation using built @feporag/shared schemas
  const sharedDist = path.join(repoRoot, 'packages', 'shared', 'dist', 'index.js');
  if (!fs.existsSync(sharedDist)) {
    return {
      id: 'content-validate',
      name: '3. Validação de Schemas & Referências (packages/content)',
      status: 'FAIL',
      durationMs: Date.now() - startedAt,
      summary: 'packages/shared/dist/index.js não encontrado para validação de schemas',
      output: 'Execute o build de @feporag/shared primeiro.',
    };
  }

  const missingJson = CONTENT_FILE_MAP.filter(
    ([, file]) => !fs.existsSync(path.join(contentDir, file)),
  ).map(([, file]) => file);

  if (missingJson.length > 0) {
    return {
      id: 'content-validate',
      name: '3. Validação de Schemas & Referências (packages/content)',
      status: 'FAIL',
      durationMs: Date.now() - startedAt,
      summary: `Pacote de conteúdo incompleto (${missingJson.length} JSONs ausentes)`,
      output: `Arquivos ausentes em packages/content/: ${missingJson.join(', ')}`,
    };
  }

  try {
    const shared = await import(pathToFileURL(sharedDist).href);
    const rawBundle = {};
    for (const [key, file] of CONTENT_FILE_MAP) {
      rawBundle[key] = JSON.parse(fs.readFileSync(path.join(contentDir, file), 'utf8'));
    }

    const parsed = shared.ContentBundleSchema.safeParse(rawBundle);
    if (!parsed.success) {
      const issues = parsed.error.issues.map(
        (iss) => `- ${iss.path.join('.')}: ${iss.message}`,
      );
      return {
        id: 'content-validate',
        name: '3. Validação de Schemas & Referências (packages/content)',
        status: 'FAIL',
        durationMs: Date.now() - startedAt,
        summary: `${issues.length} erro(s) de schema Zod`,
        output: issues.join('\n'),
      };
    }

    const crossErrors = shared.validateContentCrossReferences(parsed.data);
    if (crossErrors.length > 0) {
      return {
        id: 'content-validate',
        name: '3. Validação de Schemas & Referências (packages/content)',
        status: 'FAIL',
        durationMs: Date.now() - startedAt,
        summary: `${crossErrors.length} erro(s) de referência cruzada`,
        output: crossErrors.map((e) => `- ${e}`).join('\n'),
      };
    }

    return {
      id: 'content-validate',
      name: '3. Validação de Schemas & Referências (packages/content)',
      status: 'PASS',
      durationMs: Date.now() - startedAt,
      summary: 'Todos os 7 arquivos JSON validados via @feporag/shared (Zod + referências cruzadas)',
      output: '',
    };
  } catch (err) {
    return {
      id: 'content-validate',
      name: '3. Validação de Schemas & Referências (packages/content)',
      status: 'FAIL',
      durationMs: Date.now() - startedAt,
      summary: 'Exceção durante validação de conteúdo',
      output: err.stack || err.message,
    };
  }
}

async function stepGameCoreTests(repoRoot) {
  const startedAt = Date.now();
  const gameCoreDir = path.join(repoRoot, 'packages', 'game-core');
  const pkgJson = readJsonIfExists(path.join(gameCoreDir, 'package.json'));

  if (!pkgJson || !pkgJson.scripts?.test) {
    return {
      id: 'game-core-tests',
      name: '4. Testes Unitários (packages/game-core)',
      status: 'SKIP',
      durationMs: Date.now() - startedAt,
      summary: 'packages/game-core ou script "test" ainda não presente',
      output: '',
    };
  }

  const res = runShellCommand('npm --workspace=@feporag/game-core test', repoRoot);
  return {
    id: 'game-core-tests',
    name: '4. Testes Unitários (packages/game-core)',
    status: res.ok ? 'PASS' : 'FAIL',
    durationMs: res.durationMs,
    summary: res.ok ? 'Suíte unitária @feporag/game-core aprovada' : `Testes falharam (exit code ${res.exitCode})`,
    output: res.output,
  };
}

async function stepHygieneAudit(repoRoot) {
  const result = runHygieneCheck(repoRoot);
  return {
    id: 'hygiene-audit',
    name: '5. Auditoria Zero-Lixo & Fronteiras Arquiteturais',
    status: result.ok ? 'PASS' : 'FAIL',
    durationMs: result.durationMs,
    summary: result.ok
      ? `${result.summary.passedChecks}/${result.summary.totalChecks} checks limpos (${result.summary.warningCount} avisos)`
      : `${result.summary.errorCount} violação(ões) encontrada(s)`,
    output: result.ok && result.warnings.length === 0 ? '' : formatHygieneReport(result),
    data: result,
  };
}

async function stepBalanceSanity(repoRoot) {
  const startedAt = Date.now();
  const report = runBalanceReport(repoRoot);
  const durationMs = Date.now() - startedAt;

  if (report.incomplete && report.errors.length === 0) {
    return {
      id: 'balance-sanity',
      name: '6. Sanidade de Balanceamento Headless (Anel 1)',
      status: 'SKIP',
      durationMs,
      summary: `Aguardando arquivos ausentes: ${report.missingFiles.join(', ')}`,
      output: '',
    };
  }

  const lines = [];
  for (const err of report.errors) lines.push(`[ERRO] ${err}`);
  for (const warn of report.warnings) lines.push(`[WARN] ${warn}`);

  return {
    id: 'balance-sanity',
    name: '6. Sanidade de Balanceamento Headless (Anel 1)',
    status: report.ok ? 'PASS' : 'FAIL',
    durationMs,
    summary: report.ok
      ? `${report.spellRows.length} feitiços e ${report.monsterMatchups.length} monstros do Anel 1 validados (${report.warnings.length} avisos)`
      : `${report.errors.length} erro(s) de balanceamento (${report.warnings.length} avisos)`,
    output: lines.join('\n'),
  };
}

async function stepJevReview(repoRoot) {
  const startedAt = Date.now();
  const jevDist = path.join(repoRoot, 'packages', 'studio-jev', 'dist', 'src', 'index.js');
  if (!fs.existsSync(jevDist)) {
    return {
      id: 'jev-review',
      name: '7. Revisão Jev de Código & Sprint',
      status: 'SKIP',
      durationMs: Date.now() - startedAt,
      summary: '@feporag/studio-jev ainda não compilado — ignorado',
      output: '',
    };
  }
  const report = await runJevReview(repoRoot);
  const durationMs = Date.now() - startedAt;
  return {
    id: 'jev-review',
    name: '7. Revisão Jev de Código & Sprint (Aegis + Cronos)',
    status: report.ok ? 'PASS' : 'FAIL',
    durationMs,
    summary: `verdict=${report.codeReview.verdict} · saúde sprint ${report.sprintReview.healthScore}/3 · ${report.sprintReview.identityCandidates.length} candidata(s) IDENTITY.md`,
    output: formatJevReview(report),
  };
}

function parseCliArgs(argv) {
  let jsonOutput = false;
  let noColor = Boolean(process.env.NO_COLOR) || !process.stdout.isTTY;
  let skipBalance = false;
  let skipJev = false;
  for (const arg of argv) {
    if (arg === '--json') jsonOutput = true;
    else if (arg === '--no-color') noColor = true;
    else if (arg === '--skip-balance') skipBalance = true;
    else if (arg === '--skip-jev') skipJev = true;
  }
  return { jsonOutput, noColor, skipBalance, skipJev };
}

async function main() {
  const { jsonOutput, noColor, skipBalance, skipJev } = parseCliArgs(process.argv.slice(2));
  const c = createColors(!noColor && !jsonOutput);
  const startedAt = Date.now();

  if (!jsonOutput) {
    console.log(c.bold('===================================================================='));
    console.log(c.bold(' FepoRag Studio — Pipeline Unificado de QA (Nora @qa-engineer)'));
    console.log(c.bold('===================================================================='));
    console.log(c.dim(`Repositório: ${REPO_ROOT}`));
    console.log('');
  }

  const steps = [];
  const pipeline = [
    stepTypecheck,
    stepBuildWorkspaces,
    stepValidateContent,
    stepGameCoreTests,
    stepHygieneAudit,
    ...(skipBalance ? [] : [stepBalanceSanity]),
    ...(skipJev ? [] : [stepJevReview]),
  ];

  for (const fn of pipeline) {
    const res = await fn(REPO_ROOT);
    steps.push(res);

    if (!jsonOutput) {
      const badge =
        res.status === 'PASS'
          ? c.green('[PASS]')
          : res.status === 'SKIP'
            ? c.yellow('[SKIP]')
            : c.red('[FAIL]');
      console.log(`${badge} ${c.bold(res.name)} ${c.dim(`(${res.durationMs}ms)`)}`);
      console.log(`       ${res.summary}`);
      if (
        res.output &&
        (res.status === 'FAIL' ||
          res.id === 'hygiene-audit' ||
          res.id === 'balance-sanity' ||
          res.id === 'jev-review')
      ) {
        console.log(indentBlock(res.output, 7));
      }
    }
  }

  const totalDurationMs = Date.now() - startedAt;
  const failedSteps = steps.filter((s) => s.status === 'FAIL');
  const passedSteps = steps.filter((s) => s.status === 'PASS');
  const skippedSteps = steps.filter((s) => s.status === 'SKIP');
  const ok = failedSteps.length === 0;

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok,
          repoRoot: REPO_ROOT,
          totalDurationMs,
          summary: {
            passed: passedSteps.length,
            failed: failedSteps.length,
            skipped: skippedSteps.length,
          },
          steps: steps.map(({ id, name, status, durationMs, summary, output }) => ({
            id,
            name,
            status,
            durationMs,
            summary,
            output,
          })),
        },
        null,
        2,
      ),
    );
  } else {
    console.log('');
    console.log(c.bold('--------------------------------------------------------------------'));
    const verdict = ok ? c.green('QA APROVADO') : c.red('QA REPROVADO');
    console.log(
      `${verdict} — ${passedSteps.length} passed, ${failedSteps.length} failed, ${skippedSteps.length} skipped (${totalDurationMs}ms)`,
    );
    if (!skipBalance) {
      console.log(c.dim('Dica: rode "node tools/qa/balance-report.mjs" para tabelas completas de DPS e TTK.'));
    }
    console.log(c.bold('--------------------------------------------------------------------'));
  }

  process.exitCode = ok ? 0 : 1;
}

main().catch((err) => {
  console.error('[QA Runner] Erro fatal inesperado:', err);
  process.exitCode = 1;
});
