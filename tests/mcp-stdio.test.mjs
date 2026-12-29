// Run with node --test tests/mcp-stdio.test.mjs; install the optional SDK under
// mcp/ for the wire-level test. The projection tests run in a core-only checkout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { listJobs, workspaceSummary } from '../mcp/workspace.mjs';
import { ROOT } from './helpers.mjs';

const server = join(ROOT, 'mcp', 'server.mjs');
const tracker = [
  '| # | Company | Role | Notes | Status | Score | PDF | Report |',
  '|---|---------|------|-------|--------|-------|-----|--------|',
  '| 7 | First | QA/QC | secret notes | Applied | 4.2/5 | secret.pdf | secret.md |',
  '| 8 | Second | Design | secret notes | Offer | N/A | - | - |',
  '| 9 | Third | Dev | secret notes | **Applied** | 4/5 | - | - |',
  '| 10 | [Link](file:///secret) | Test | - | secret status | N/A | - | - |',
].join('\r\n');

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'co-mcp-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'data'));
  // Override the caller's own tracker and inbox, even when run in isolation.
  for (const key of ['CAREER_OPS_PIPELINE', 'CAREER_OPS_TRACKER']) {
    const old = process.env[key];
    process.env[key] = '';
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  return root;
}

test('counts and projections omit private fields and only count actionable entries', t => {
  const root = fixture(t);
  writeFileSync(join(root, 'data', 'applications.md'), tracker);
  writeFileSync(join(root, 'data', 'pipeline.md'),
    '- [x] https://example.org/done\n- [ ] ~~https://example.org/expired~~\n- [ ] local:jds/qa.md\n');
  const counts = workspaceSummary(root);
  assert.equal(counts.tracker.total, 4);
  assert.equal(counts.tracker.byStatus.Applied, 2);
  assert.equal(counts.tracker.byStatus.Unknown, 1);
  assert.deepEqual(counts.pipeline, { source: 'ok', actionable: 1 });
  const page = listJobs(root, {});
  assert.deepEqual(page.jobs[0], { num: 7, company: 'First', role: 'QA/QC', status: 'Applied', score: 4.2 });
  assert.equal(page.jobs[1].score, null);
  assert.doesNotMatch(JSON.stringify([counts, page]), /secret|file:|example\.org/);
  assert.deepEqual(readdirSync(join(root, 'data')).sort(), ['applications.md', 'pipeline.md']);
});

test('missing, empty, ambiguous and out-of-workspace trackers are distinct from valid data', t => {
  const root = fixture(t);
  assert.deepEqual(workspaceSummary(root).tracker, { source: 'missing' });
  assert.deepEqual(listJobs(root, {}), { error: 'Tracker is missing' });
  const file = join(root, 'applications.md');
  writeFileSync(file, '');
  assert.equal(workspaceSummary(root).tracker.total, 0);
  writeFileSync(file, tracker + '\n' + tracker);
  assert.deepEqual(workspaceSummary(root).tracker, { source: 'unreadable' });
  const subdirectory = join(root, 'data');
  writeFileSync(file, tracker);
  process.env.CAREER_OPS_TRACKER = file;
  assert.deepEqual(listJobs(subdirectory, {}), { error: 'Tracker is unreadable' });
});

function sdkInstalled() {
  try {
    createRequire(server).resolve('@modelcontextprotocol/server');
    return true;
  } catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') throw e;
    return false;
  }
}

test('stdio: initialize, discover, reject unsupported calls and page filtered jobs', {
  skip: !sdkInstalled() && 'Run npm --prefix mcp install to test the optional server',
  timeout: 15000,
}, async t => {
  const root = fixture(t);
  const child = spawn(process.execPath, [server], {
    cwd: root, env: { ...process.env, CAREER_OPS_ROOT: root }, stdio: 'pipe',
  });
  t.after(() => { if (child.exitCode == null) child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  function send(request) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...request }) + '\n');
  }
  async function request(method, params) {
    send({ id: ++seq, method, params });
    const { value } = await lines.next();
    assert.ok(value, 'Expected an MCP response');
    assert.ok(!value.includes(root));
    assert.doesNotMatch(value, /secret/);
    const message = JSON.parse(value);
    assert.equal(message.id, seq);
    return message;
  }
  const call = (name, args) => request('tools/call', { name, arguments: args });
  const hello = await request('initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fixture', version: '1' },
  });
  assert.equal(hello.result.serverInfo.name, 'career-ops');
  send({ method: 'notifications/initialized' });
  const { result: { tools } } = await request('tools/list', {});
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['list_jobs', 'workspace_summary']);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
  assert.equal((await call('list_jobs', {})).result.isError, true);
  const path = join(root, 'data', 'applications.md');
  writeFileSync(path, tracker);
  assert.equal((await call('workspace_summary', {})).result.structuredContent.tracker.total, 4);
  const page = async offset => (await call('list_jobs', { status: 'Applied', limit: 1, offset })).result.structuredContent;
  const first = await page(0);
  const last = await page(first.nextOffset);
  assert.equal(first.total, 2);
  assert.deepEqual([...first.jobs, ...last.jobs].map(row => row.num), [7, 9]);
  assert.equal(last.nextOffset, null);
  for (const [name, args] of [
    ['list_jobs', { limit: 51 }], ['list_jobs', { offset: -1 }], ['list_jobs', { path: '.' }],
    ['workspace_summary', { root: '.' }], ['update_status', { num: 7 }],
  ]) {
    const denied = await call(name, args);
    assert.ok(denied.error || denied.result?.isError, 'unexpectedly accepted ' + name);
  }
  assert.equal(readFileSync(path, 'utf8'), tracker);
  const closed = once(child, 'close');
  child.stdin.end();
  assert.deepEqual(await closed, [0, null]);
});
