import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JevClient,
  evaluateSprintImprovements,
  reviewCodeChanges,
} from '../../packages/studio-jev/dist/src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

function runGit(repoRoot, args, trimLeading = true) {
  try {
    const out = execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return trimLeading ? out.trim() : out.trimEnd();
  } catch {
    return '';
  }
}

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

async function readTextSafe(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return '';
  }
}

export async function runJevReview(repoRoot = REPO_ROOT) {
  const client = new JevClient();
  const orgChart = await readJson(path.join(repoRoot, 'studio', 'org-chart.json'));
  const board = await readJson(path.join(repoRoot, 'studio', 'board', 'tasks.json'));

  // 1. Collect working-tree changed files (or latest commit if working tree is clean)
  const statusOut = runGit(repoRoot, ['status', '--porcelain'], false);
  let touchedPaths = statusOut
    .split(/\r?\n/)
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
  let diffExcerpt = '';

  if (touchedPaths.length > 0) {
    diffExcerpt = runGit(repoRoot, ['diff', '--unified=1', '--', 'packages/', 'apps/client/']).slice(0, 4500);
  } else {
    const lastFiles = runGit(repoRoot, ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD']);
    touchedPaths = lastFiles.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    diffExcerpt = runGit(repoRoot, ['show', '--format=', '--unified=1', 'HEAD', '--', 'packages/', 'apps/client/']).slice(0, 4500);
  }

  const codeReview = await reviewCodeChanges(client, {
    departmentId: 'repo-auditor',
    ownedPaths: ['packages/', 'apps/', 'tools/', 'studio/', 'docs/', '.agents/', 'TASK.md', 'package.json', 'tsconfig.base.json', 'README.md', 'AGENTS.md'],
    restrictedPaths: [],
    touchedPaths,
    summary: `Auditoria automática QA/Aegis de ${touchedPaths.length} arquivo(s) no repositório.`,
    diffExcerpt,
  });

  // 2. Sprint improvement & team lifecycle evaluation across all departments
  const statusById = new Map(board.tasks.map((t) => [t.id, t.status]));
  const readyBacklogTaskIds = board.tasks
    .filter((t) => {
      if (t.status !== 'backlog') return false;
      const deps = t.dependsOn ?? [];
      return deps.every((d) => {
        const st = statusById.get(d);
        return st === 'review' || st === 'done';
      });
    })
    .map((t) => t.id);

  const nowMs = Date.now();
  const stalledTaskIds = board.tasks
    .filter((t) => {
      if (t.status !== 'in_progress') return false;
      const hb = t.lastHeartbeatAt ?? t.updatedAt;
      if (!hb) return false;
      return nowMs - Date.parse(hb) > 30 * 60 * 1000;
    })
    .map((t) => t.id);

  const deptSnapshots = await Promise.all(
    orgChart.departments.map(async (dept) => {
      const deptTasks = board.tasks.filter((t) => t.departmentId === dept.id);
      const retro = await readTextSafe(
        path.join(repoRoot, 'studio', 'departments', dept.id, 'RETROSPECTIVES.md'),
      );
      return {
        departmentId: dept.id,
        agentName: dept.agentName,
        activeTasks: deptTasks.filter((t) => t.status === 'in_progress').length,
        reviewTasks: deptTasks.filter((t) => t.status === 'review').length,
        doneTasks: deptTasks.filter((t) => t.status === 'done').length,
        backlogTasks: deptTasks.filter((t) => t.status === 'backlog').length,
        retrospectiveExcerpt: retro,
      };
    }),
  );

  const sprintReview = await evaluateSprintImprovements(client, {
    milestone: orgChart.currentMilestone,
    departments: deptSnapshots,
    readyBacklogTaskIds,
    stalledTaskIds,
  });

  const ok = codeReview.verdict !== 'request_changes';
  return {
    ok,
    jevMode: client.isConfigured() ? 'jev_api' : 'deterministic_fallback',
    touchedCount: touchedPaths.length,
    codeReview,
    sprintReview,
    telemetry: client.getTelemetry(),
  };
}

export function formatJevReview(report) {
  const lines = [
    `Modo Jev: ${report.jevMode === 'jev_api' ? 'TypeSafe AI API (jev-latest)' : 'Fallback Determinístico Local (configure TYPESAFE_API_KEY para modo API)'}`,
    `Code Review (${report.touchedCount} arquivo(s)): verdict=${report.codeReview.verdict.toUpperCase()} | lixo=${Math.round(report.codeReview.deadCodeRisk * 100)}% | drift=${Math.round(report.codeReview.architectureDriftRisk * 100)}% | revisor=${report.codeReview.recommendedReviewer}`,
    `Motivo: ${report.codeReview.reason}`,
  ];
  for (const f of report.codeReview.findings) {
    lines.push(`  - [Achado] ${f}`);
  }
  lines.push(`Sprint Review: ${report.sprintReview.summary}`);
  for (const cand of report.sprintReview.identityCandidates) {
    lines.push(`  - [Candidata IDENTITY.md -> ${cand.agentName}]: ${cand.suggestedRule}`);
  }
  return lines.join('\n');
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isCli) {
  const jsonFlag = process.argv.includes('--json');
  runJevReview(REPO_ROOT)
    .then((report) => {
      if (jsonFlag) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log('====================================================================');
        console.log(' FepoRag Studio — Revisão Jev de Código & Sprint (Aegis + Cronos)');
        console.log('====================================================================');
        console.log(formatJevReview(report));
      }
      process.exitCode = report.ok ? 0 : 1;
    })
    .catch((err) => {
      console.error('[Jev Review] Erro fatal:', err);
      process.exitCode = 1;
    });
}
