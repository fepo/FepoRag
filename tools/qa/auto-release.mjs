#!/usr/bin/env node
/**
 * Deterministic Tier 0 auto-release helper (0 LLM tokens).
 * Usage:
 *   node tools/qa/auto-release.mjs --dry-run
 *   node tools/qa/auto-release.mjs --bump patch
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const bumpIdx = process.argv.indexOf('--bump');
const bumpKind = bumpIdx >= 0 ? process.argv[bumpIdx + 1] : null;
const root = process.cwd();

function run(cmd, cmdArgs) {
  const executable = process.platform === 'win32' && cmd === 'npm' ? 'cmd.exe' : cmd;
  const finalArgs = process.platform === 'win32' && cmd === 'npm' ? ['/d', '/s', '/c', 'npm', ...cmdArgs] : cmdArgs;
  return execFileSync(executable, finalArgs, { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function nextVersion(current, kind) {
  const [maj = 0, min = 0, pat = 0] = current.split('.').map((n) => Number.parseInt(n, 10) || 0);
  if (kind === 'major') return `${maj + 1}.0.0`;
  if (kind === 'minor') return `${maj}.${min + 1}.0`;
  return `${maj}.${min}.${pat + 1}`;
}

function main() {
  const pkgPath = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

  // 1. Verify release gate
  if (!dryRun) {
    console.log('[release:auto] Running release:check gate...');
    run('npm', ['run', 'release:check']);
  }

  // 2. Collect commits since last v* tag
  let lastTag = '';
  try {
    lastTag = run('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*']);
  } catch {
    lastTag = '';
  }
  const range = lastTag ? `${lastTag}..HEAD` : 'HEAD~10..HEAD';
  let logLines = [];
  try {
    const raw = run('git', ['log', range, '--no-merges', '--pretty=format:- %s (%h)']);
    logLines = raw ? raw.split(/\r?\n/).filter(Boolean) : [];
  } catch {
    logLines = [];
  }

  if (logLines.length === 0) {
    console.log('[release:auto] No new commits to release.');
    return;
  }

  const targetVersion = bumpKind ? nextVersion(pkg.version, bumpKind) : pkg.version;
  const tag = `v${targetVersion}`;
  const notes = [
    `## ${tag} (${new Date().toISOString().slice(0, 10)})`,
    '',
    ...logLines,
    '',
  ].join('\n');

  console.log(notes);
  if (dryRun) {
    console.log(`[release:auto] Dry-run complete. Would release ${tag}.`);
    return;
  }

  if (!bumpKind) {
    console.log('[release:auto] Gate passed. Pass --bump patch|minor|major to commit and tag.');
    return;
  }

  pkg.version = targetVersion;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf-8');

  const changelogPath = path.join(root, 'CHANGELOG.md');
  const prevChangelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf-8') : '# Changelog\n\n';
  fs.writeFileSync(
    changelogPath,
    prevChangelog.startsWith('# Changelog')
      ? prevChangelog.replace(/^# Changelog\r?\n\r?\n?/, `# Changelog\n\n${notes}\n`)
      : `# Changelog\n\n${notes}\n${prevChangelog}`,
    'utf-8',
  );

  run('git', ['add', 'package.json', 'CHANGELOG.md']);
  run('git', ['commit', '-m', `chore(release): ${tag}`]);
  run('git', ['tag', '-a', tag, '-m', `Release ${tag}`]);
  console.log(`[release:auto] Released ${tag}. Push with: git push --follow-tags`);
}

main();
