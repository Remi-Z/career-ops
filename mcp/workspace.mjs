// Read-only projection. The MCP boundary never receives Markdown or file names.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { getCodeRoot, resolvePipelinePath, resolveTrackerPath } from '../path-resolver.mjs';
import { detectColumns, parseScore, parseTrackerRow, stripStatusDecoration } from '../tracker-parse.mjs';
import { loadCanonicalStates, resolveCanonicalState } from '../tracker-utils.mjs';
import { entryPosting, pipelineEntries } from '../lib/pipeline-md.mjs';

const states = loadCanonicalStates(join(getCodeRoot(), 'templates', 'states.yml'));
export const statuses = [...states.map(s => s.label), 'Unknown'];

// Check again on each request: operators can replace files while the server runs.
// Tracker and pipeline overrides must stay inside the selected workspace.
function source(root, resolveFile, parse) {
  try {
    const file = realpathSync(resolveFile(root));
    const rel = relative(root, file);
    if (isAbsolute(rel) || rel.split(sep)[0] === '..' || !statSync(file).isFile()) {
      return { source: 'unreadable' };
    }
    return { source: 'ok', ...parse(readFileSync(file, 'utf8')) };
  } catch (error) {
    return { source: error.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
}

// Do not expose link targets embedded in company or role cells.
function displayText(cell) {
  const pathLike = /(?:^|[\s("'=])(?:~|[A-Za-z]:|\.{1,2})?\/|\\|\]\(/;
  if (pathLike.test(cell) || /(?:file|https?):|[\u0000-\u001f]/i.test(cell)) return null;
  return cell.slice(0, 200);
}

function parseJobs(markdown) {
  const lines = markdown.split(/\r?\n/);
  // A guessed legacy column order could put a note in the role field.
  const columns = detectColumns(lines);
  if (!columns && markdown.trim()) throw new Error('Missing tracker header');
  const jobs = [];
  const seen = new Set();
  for (const line of lines) {
    const row = parseTrackerRow(line, columns);
    if (!row) continue;
    if (!Number.isSafeInteger(row.num) || row.num <= 0 || seen.has(row.num)) {
      throw new Error('Ambiguous tracker number');
    }
    seen.add(row.num);
    const status = resolveCanonicalState(stripStatusDecoration(row.status), states) ?? 'Unknown';
    const score = parseScore(row.score);
    jobs.push({
      num: row.num, company: displayText(row.company), role: displayText(row.role),
      status, score: score > 0 && score <= 5 ? score : null,
    });
  }
  return { jobs };
}

export function workspaceSummary(root) {
  const tracker = source(root, resolveTrackerPath, text => {
    const { jobs } = parseJobs(text);
    const byStatus = Object.fromEntries(statuses.map(label => [label, 0]));
    for (const job of jobs) byStatus[job.status]++;
    return { total: jobs.length, byStatus };
  });
  const pipeline = source(root, resolvePipelinePath, text => ({
    actionable: pipelineEntries(text).filter(entry => !entry.finished && entryPosting(entry)).length,
  }));
  return { tracker, pipeline };
}

export function listJobs(root, { status, offset = 0, limit = 20 }) {
  const result = source(root, resolveTrackerPath, parseJobs);
  if (result.source !== 'ok') return { error: 'Tracker is ' + result.source };
  const rows = status ? result.jobs.filter(job => job.status === status) : result.jobs;
  const end = offset + limit;
  return { jobs: rows.slice(offset, end), total: rows.length, nextOffset: end < rows.length ? end : null };
}
