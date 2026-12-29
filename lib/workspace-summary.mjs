/**
 * Aggregate-only workspace view. Keep path resolution in the caller. The two
 * files are independent observations, not a transaction or a writable index.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getCodeRoot } from '../path-resolver.mjs';
import { parseTrackerRow, resolveColumns, stripStatusDecoration } from '../tracker-parse.mjs';
import { loadCanonicalStates, resolveCanonicalState } from '../tracker-utils.mjs';
import { entryPosting, pipelineEntries } from './pipeline-md.mjs';

function trackerCounts(markdown, states) {
  const lines = markdown.split(/\r?\n/);
  const columns = resolveColumns(lines, { allowLegacyHeader: true });
  // Never use user-provided strings as keys, not even unknown status labels.
  const byStatus = Object.fromEntries(states.map(({ label }) => [label, 0]));
  byStatus.Unknown = 0;
  let total = 0;
  for (const line of lines) {
    const row = parseTrackerRow(line, columns);
    if (!row) continue;
    const label = resolveCanonicalState(stripStatusDecoration(row.status), states);
    byStatus[label ?? 'Unknown']++;
    total++;
  }
  return { total, byStatus };
}

function pipelineCounts(markdown) {
  // Count rows, not unique URLs. A recoverable URL need not be actionable:
  // entryPosting rejects struck-out rows, pre-screen discards and indentation.
  const actionable = pipelineEntries(markdown)
    .filter(entry => !entry.finished && entryPosting(entry)).length;
  return { actionable };
}

function section(text, count) {
  if (text === undefined) return { source: 'missing' };
  if (text === null) return { source: 'unreadable' };
  return { source: 'ok', ...count(text) };
}

/**
 * Summarize tracker and pipeline Markdown without reading the workspace.
 * Omit an absent input; pass null for a failed read and '' for an empty file.
 * Only the shipped state vocabulary supplies labels, never the data root.
 */
export function summarizeWorkspace({ tracker, pipeline }) {
  return {
    tracker: section(tracker, text => trackerCounts(text,
      loadCanonicalStates(join(getCodeRoot(), 'templates', 'states.yml')))),
    pipeline: section(pipeline, pipelineCounts),
  };
}

function readMarkdown(path) {
  if (path == null) return undefined;
  try {
    if (!statSync(path).isFile()) return null;
    return readFileSync(path, 'utf8');
  } catch (err) {
    // Do not forward filesystem errors: their messages include local paths.
    return err.code === 'ENOENT' ? undefined : null;
  }
}

/** Read only the two trusted paths selected by the calling application. */
export function readWorkspaceSummary({ trackerPath, pipelinePath }) {
  return summarizeWorkspace({
    tracker: readMarkdown(trackerPath),
    pipeline: readMarkdown(pipelinePath),
  });
}
