// The queue is disposable. No test may look up or mutate the user's inbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ROOT, NODE } from './helpers.mjs';

const cli = join(ROOT, 'agent-inbox.mjs');
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'inbox-receipt-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const inbox = join(cwd, 'queue.md');
  const options = {
    cwd, encoding: 'utf8', timeout: 30_000,
    env: { ...process.env, CAREER_OPS_ROOT: cwd, CAREER_OPS_INBOX: inbox },
  };
  function run(...args) {
    const result = spawnSync(NODE, [cli, ...args], options);
    if (result.error) throw result.error;
    return result;
  }
  function receipt(...args) {
    const { status, stdout, stderr } = run(...args, '--json');
    assert.equal(status, 0, stderr);
    assert.equal(stderr, '');
    return JSON.parse(stdout);
  }
  return { inbox, run, options, receipt };
}

test('receipts follow one position, omit private text, and never modify the queue on lookup', (t) => {
  const { inbox, run, receipt } = fixture(t);
  assert.equal(run('add', 'private first').stdout, 'Queued: private first\n');
  const pending = { item: 2, state: 'pending' };
  assert.deepEqual(receipt('add', 'private second'), pending);
  const before = readFileSync(inbox, 'utf8');
  assert.doesNotMatch(before, /--json/);
  assert.deepEqual(receipt('get', '2'), pending);
  assert.equal(readFileSync(inbox, 'utf8'), before);
  assert.equal(run('resolve', '2', '--result', 'private result').status, 0);
  const after = readFileSync(inbox, 'utf8');
  assert.deepEqual(receipt('get', '2'), { item: 2, state: 'resolved' });
  assert.equal(run('get', '2').stdout, '#2: resolved\n');
  assert.equal(readFileSync(inbox, 'utf8'), after);
  assert.equal(run('reopen', '2').status, 0);
  assert.deepEqual(receipt('get', '2'), pending);
});

test('superseding and resolved rows count toward the receipt; a pasted separator still yields one readable item', (t) => {
  const { inbox, receipt } = fixture(t);
  writeFileSync(inbox, '# Header\r\n- [x] handled\r\n- [ ] alert: old');
  assert.deepEqual(receipt('add', 'alert: new\u2028line', '--supersede=alert:'), { item: 3, state: 'pending' });
  assert.deepEqual(receipt('get', '2'), { item: 2, state: 'resolved' });
  assert.deepEqual(receipt('get', '3'), { item: 3, state: 'pending' });
  assert.match(readFileSync(inbox, 'utf8'), /alert: new line\r\n$/);
});

test('bad flags, invalid positions and absent items return structured errors without queuing or leaking entries', (t) => {
  const { inbox, run } = fixture(t);
  const missing = run('get', '1', '--json');
  assert.equal(missing.status, 2);
  assert.equal(JSON.parse(missing.stdout).code, 'NOT_FOUND');
  assert.equal(existsSync(inbox), false);
  const before = '- [ ] private text\n';
  writeFileSync(inbox, before);
  for (const args of [
    ['get'], ['get', '0'], ['get', '-1'], ['get', '1.0'], ['get', '1e0'],
    ['get', '9007199254740992'], ['get', '1', '--all'], ['get', '1', '2'],
    ['add'], ['add', 'foo', '--supersede'], ['add', 'foo', '--json'],
  ]) {
    const { status, stdout, stderr } = run(...args, '--json');
    assert.equal(status, 1);
    const error = JSON.parse(stdout);
    assert.equal(error.code, args[0] === 'get' ? 'INVALID_ITEM' : 'INVALID_ARGUMENT');
    assert.ok(error.error);
    assert.doesNotMatch(stdout + stderr, /private text/);
  }
  const absent = run('get', '2', '--json');
  assert.equal(absent.status, 2);
  assert.equal(JSON.parse(absent.stdout).code, 'NOT_FOUND');
  assert.doesNotMatch(absent.stdout + absent.stderr, /private text/);
  assert.equal(readFileSync(inbox, 'utf8'), before);
});

test('parallel adds return the exact position written by each process', async (t) => {
  const { inbox, options } = fixture(t);
  const requests = ['one', 'two', 'three', 'four'];
  const results = await Promise.all(requests.map((text) =>
    promisify(execFile)(NODE, [cli, 'add', '--json', text], options)));
  const rows = readFileSync(inbox, 'utf8').split('\n').filter((line) => line.startsWith('- [ ] '));
  assert.equal(rows.length, requests.length);
  results.forEach(({ stdout }, i) => {
    const row = rows.findIndex((text) => text.endsWith(' — ' + requests[i]));
    assert.notEqual(row, -1);
    assert.deepEqual(JSON.parse(stdout), { item: row + 1, state: 'pending' });
  });
});
