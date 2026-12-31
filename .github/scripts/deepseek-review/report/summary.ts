// What the reviewer writes on the pull request.

import { referenceName } from '../material/links.ts';
import type {
  Finding,
  IssuesRead,
  PullRequestsRead,
  Review,
  ReadContext,
} from '../shared/types.ts';

export const MARKER = '<!-- deepseek-review -->';

export const CHECK_NAME = 'DeepSeek Review';

/** The most files read with tools that a summary names, so it fits in a comment. */
const MAX_NAMED = 100;

/**
 * The linked issues that were read, cut or left out, by number. In code marks, so
 * that GitHub does not note on each issue that the review mentions it.
 */
function renderIssues({ read, cut, left, unasked }: IssuesRead) {
  const list = (numbers: number[]) => numbers.map(n => `\`#${n}\``).join(', ');
  const parts = [];
  if (read.length) parts.push(`Linked issues read: ${list(read.map(i => i.number))}.`);
  if (cut.length) parts.push(`Linked issues cut to fit: ${list(cut)}.`);
  if (left.length)
    parts.push(
      `Linked issues not read: ${left.map(i => `\`#${i.number}\` (${i.why})`).join(', ')}.`,
    );
  if (unasked) parts.push(`Linked numbers not looked up: ${unasked} more.`);
  return parts;
}

/** The linked pull requests that were read, cut or left out, by reference. */
function renderPulls({ repository, read, cut, left, unasked }: PullRequestsRead) {
  const name = (reference: { repository: string; number: number }) =>
    referenceName(reference, repository);
  const parts = [];
  if (read.length) parts.push(`Linked pull requests read: ${read.map(name).join(', ')}.`);
  if (cut.length) parts.push(`Linked pull requests cut to fit: ${cut.map(name).join(', ')}.`);
  if (left.length)
    parts.push(
      `Linked pull requests not read: ${left.map(r => `${name(r)} (${r.why})`).join(', ')}.`,
    );
  if (unasked) parts.push(`Linked pull requests not looked up: ${unasked} more.`);
  return parts;
}

/** One line naming what the review read, and what it could not. */
export function renderContext({
  read = [],
  changed = 0,
  cut = [],
  left = [],
  notFound = [],
  withheld = [],
  explored = [],
  refused = [],
  note = '',
  stopped = '',
  issues,
  pulls,
}: ReadContext) {
  const list = (paths: string[]) => paths.map(p => `\`${p}\``).join(', ');
  const parts = [];
  const whole = changed ? `${changed} changed file${changed === 1 ? '' : 's'} in full` : '';
  const readList = [read.length ? list(read) : '', whole].filter(Boolean).join(', and ');
  const more = explored.length - MAX_NAMED;
  const withTools = explored.length
    ? `with tools, ${list(explored.slice(0, MAX_NAMED))}${more > 0 ? ` and ${more} more` : ''}`
    : '';
  const readAll = [readList, withTools].filter(Boolean).join('; ');
  if (readAll) parts.push(`Read: ${readAll}.`);
  if (issues) parts.push(...renderIssues(issues));
  if (pulls) parts.push(...renderPulls(pulls));
  if (cut.length) parts.push(`Cut to fit: ${list(cut)}.`);
  if (left.length) parts.push(`Left out to fit: ${list(left)}.`);
  if (notFound.length) parts.push(`Cited but not found: ${list(notFound)}.`);
  if (withheld.length) parts.push(`Private, withheld: ${list(withheld)}.`);
  if (refused.length)
    parts.push(
      `Repositories not read: ${refused.map(r => `\`${r.name}\` (${r.why})`).join(', ')}.`,
    );
  if (note) parts.push(`Other repositories: ${note}.`);
  if (stopped) parts.push(`Exploring stopped early: ${stopped}.`);
  return parts.join(' ');
}

/** The summary comment, a new one on each review. */
export function renderSummary({
  findings,
  verdict,
  sha,
  model,
  truncated,
  retriedAt,
  context,
  readAt,
}: Review & {
  sha: string;
  model: string;
  truncated?: boolean;
  context?: ReadContext;
  readAt?: string;
}) {
  const lines = [MARKER];
  // What the next review needs to know of this one: see earlierReview.
  if (readAt) lines.push(`<!-- replies read at ${readAt}; findings: ${findings.length} -->`);
  lines.push(`**DeepSeek review** of \`${sha.slice(0, 7)}\` · ${model}`, '');
  const blocking = findings.filter(f => f.blocking);
  const rest = findings.filter(f => !f.blocking);
  if (findings.length === 0) {
    lines.push('No issues found.');
  } else {
    if (blocking.length) {
      lines.push(`### Blocking (${blocking.length})`);
      for (const f of blocking) lines.push(summaryLine(f));
    }
    if (rest.length) {
      lines.push('', '### Non-blocking');
      for (const f of rest) lines.push(summaryLine(f));
    }
    if (verdict) lines.push('', `**Verdict:** ${verdict}`);
  }
  if (truncated)
    lines.push('', 'The diff was too large to send whole; only its first part was reviewed.');
  if (retriedAt)
    lines.push(
      '',
      `The first answer could not be read; this review is a second one, at \`${retriedAt}\` reasoning effort.`,
    );
  const read = context ? renderContext(context) : '';
  if (read) lines.push('', `<sub>${read}</sub>`);
  lines.push(
    '',
    '<sub>Blocking findings fail the `DeepSeek Review` check. Answer a finding in a reply; the next review reads it, and drops the finding if the reply settles it.</sub>',
  );
  return lines.join('\n');
}

export function summaryLine(f: Finding) {
  const where = f.file ? ` \`${f.file}${f.line ? `:${f.line}` : ''}\`` : '';
  const fix = f.fix ? ` Fix: ${f.fix}` : '';
  const note = f.downgraded
    ? ' _(Downgraded from blocking: its evidence is not in the material reviewed.)_'
    : '';
  return `- **${f.severity}**${where}: ${f.problem}${fix}${note}`;
}

/** The inline comment for one blocking finding, anchored to a changed line. */
export function renderInline(f: Finding) {
  const fix = f.fix ? ` Fix: ${f.fix}` : '';
  return `${MARKER}\n**${f.severity}** — ${f.problem}${fix}`;
}
