import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkspaceSummary, summarizeWorkspace } from '../lib/workspace-summary.mjs';
import { computeTrackerStats } from '../stats.mjs';
import { ROOT } from './helpers.mjs';

const tracker = [
  '| # | Entreprise | Date | Role | Statut | Score | PDF | Report | Notes |',
  '|---|------------|------|------|--------|-------|-----|--------|-------|',
  '| 1 | PrivateCo | 2026-01-01 | QA | **postulé** | 4/5 | - | - | private text |',
  '| 2 | PrivateCo | 2026-01-02 | QA | Rejected 2026-01-03 | 4/5 | - | - | private text |',
  '| 3 | PrivateCo | 2026-01-03 | QA | private label | 4/5 | - | - | [note](reports/private.md) |',
].join('\n');

const pipeline = [
  '## Pending',
  '- [ ] https://private.example/1 | PrivateCo | QA',
  '- [ ] local:jds/private.md | PrivateCo | QA',
  '- [x] https://private.example/2 | PrivateCo | QA',
  '- [ ] ~~https://private.example/3 | PrivateCo | QA~~',
  '- [!] https://private.example/4',
  '- [ ] #-- | https://private.example/5 | skipped',
  '  - [ ] https://private.example/6',
  '- [ ] no posting here',
  '## Processed',
  '- [ ] https://private.example/7 | PrivateCo | QA',
].join('\n');

test('localized, reordered tracker columns count canonical labels without revealing cells', () => {
  const result = summarizeWorkspace({ tracker, pipeline });
  const { total, byStatus } = result.tracker;
  assert.equal(total, 3);
  assert.equal(byStatus.Applied, 1);
  assert.equal(byStatus.Rejected, 1);
  assert.equal(byStatus.Unknown, 1);
  assert.deepEqual(byStatus, computeTrackerStats(tracker).byStatus);
  assert.doesNotMatch(JSON.stringify(result), /private|https?:|reports\/|jds\//i);
});

test('only open posting rows are actionable, including local JDs, with either line ending', () => {
  const expected = summarizeWorkspace({ tracker, pipeline });
  assert.deepEqual(expected.pipeline, { source: 'ok', actionable: 2 });
  assert.deepEqual(summarizeWorkspace({
    tracker: tracker.replaceAll('\n', '\r\n'),
    pipeline: pipeline.replaceAll('\n', '\r\n'),
  }), expected);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'career-workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, trackerPath: join(root, 'custom.md'), pipelinePath: join(root, 'lane.md') };
}

test('distinguishes missing, unreadable and empty sources independently', t => {
  const { root, trackerPath, pipelinePath } = fixture(t);
  assert.deepEqual(readWorkspaceSummary({ trackerPath, pipelinePath: root }), {
    tracker: { source: 'missing' }, pipeline: { source: 'unreadable' },
  });
  writeFileSync(pipelinePath, '');
  assert.deepEqual(readWorkspaceSummary({ trackerPath: root, pipelinePath }), {
    tracker: { source: 'unreadable' }, pipeline: { source: 'ok', actionable: 0 },
  });
  writeFileSync(trackerPath, '');
  const empty = readWorkspaceSummary({ trackerPath, pipelinePath });
  assert.equal(empty.tracker.source, 'ok');
  assert.equal(empty.tracker.total, 0);
  assert.equal(empty.tracker.byStatus.Applied, 0);
});

test('stats --workspace honors both file overrides, without creating an index or changing data', t => {
  const { root, trackerPath, pipelinePath } = fixture(t);
  writeFileSync(trackerPath, tracker);
  writeFileSync(pipelinePath, pipeline);
  const env = {
    ...process.env, CAREER_OPS_ROOT: root, CAREER_OPS_TRACKER: trackerPath,
    CAREER_OPS_PIPELINE: pipelinePath,
  };
  const cli = (...args) => spawnSync(process.execPath,
    [join(ROOT, 'stats.mjs'), '--workspace', ...args], { cwd: root, env, encoding: 'utf8' });
  const result = cli();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), summarizeWorkspace({ tracker, pipeline }));
  for (const flag of ['--summary', '--prune']) {
    const conflict = cli(flag);
    assert.equal(conflict.status, 1, conflict.stderr);
    assert.equal(conflict.stdout, '');
  }
  assert.deepEqual(readdirSync(root).sort(), ['custom.md', 'lane.md']);
  assert.equal(readFileSync(trackerPath, 'utf8'), tracker);
  assert.equal(readFileSync(pipelinePath, 'utf8'), pipeline);
});
