import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_REPO_ROOT,
  diffAgainstBaseline,
  formatPlaytestMarkdown,
  runPlaytestSuite,
} from './run-playtest.mjs';

test('playtest suite is deterministic across identical runs', async () => {
  const runA = await runPlaytestSuite(DEFAULT_REPO_ROOT, { ticksPerClass: 600 });
  const runB = await runPlaytestSuite(DEFAULT_REPO_ROOT, { ticksPerClass: 600 });

  assert.deepEqual(runA.scorecard, runB.scorecard);
  assert.deepEqual(
    runA.findings.map((f) => f.id).sort(),
    runB.findings.map((f) => f.id).sort(),
  );
  assert.deepEqual(runA.sessions, runB.sessions);
});

test('current content passes playtest with zero critical failures and covers all Slice 1 classes', async () => {
  const report = await runPlaytestSuite(DEFAULT_REPO_ROOT);

  assert.equal(report.scorecard.bySeverity.critical, 0);
  assert.ok(report.sessions.length >= 3);
  for (const session of report.sessions) {
    assert.equal(session.invariantErrors, 0, `${session.classId} invariant error`);
    assert.equal(session.enteredHuntMap, true, `${session.classId} failed to enter hunt map`);
    assert.equal(session.returnedToTown, true, `${session.classId} failed to return to town`);
  }

  const diff = diffAgainstBaseline(report, {
    scorecard: { ...report.scorecard, overallScore: report.scorecard.overallScore - 5 },
    findingIds: ['resolved_example_id'],
  });
  assert.equal(diff.overallDelta, 5);
  assert.deepEqual(diff.resolvedFindings, ['resolved_example_id']);

  const markdown = formatPlaytestMarkdown(report, diff);
  assert.match(markdown, /Placar dos 4 Pilares Ragnarok/);
  assert.match(markdown, /Bugs & Invariantes/);
  assert.match(markdown, /Hitbox & Colisão/);
  assert.match(markdown, /Expansão do Mapa/);
  assert.match(markdown, /Jogabilidade RO/);
});
