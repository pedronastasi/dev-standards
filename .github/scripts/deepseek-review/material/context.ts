// What the review reads besides the diff.

import { adrsOf, extractCitations, layoutFrom, resolveCitation } from './citations.ts';
import { listRepoDir, readRepoFile } from '../github/api.ts';
import { hiddenPaths } from './private-paths.ts';
import { LOCKFILE } from '../shared/text.ts';
import type { Texts, ChangedFile, PullRequest } from '../shared/types.ts';

/**
 * How much the review reads, in characters: the diff, each layer of
 * <repo_context>, and one changed file. Together they leave room in DeepSeek's
 * context of 1M tokens for the longest answer (MAX_OUTPUT_TOKENS); a test
 * checks it. Unused room costs nothing, and what is still cut is named in the
 * summary.
 */
export const DIFF_CHARS = 400_000;

export const BUDGETS = { rules: 80_000, specs: 170_000, code: 380_000 };

export const FILE_CHARS = 100_000;

/**
 * What the review reads besides the diff, in three layers, each with its own
 * budget so one cannot crowd out another:
 *   rules  CLAUDE.md and the constitutions its Conventions table names;
 *   specs  the specs and ADRs the PR cites, the ones it changes, the ones its
 *          changed files cite, and the ADRs those specs list in frontmatter;
 *   code   the current text of each changed file, up to `perFile` each.
 * Returns the text for <repo_context>, each file as sent (for the evidence
 * check), and what was read, cut, left out or not found (for the summary).
 */
export async function gatherRepoContext(
  repo: string,
  ref: string,
  pr: Pick<PullRequest, 'title' | 'body'>,
  {
    files = [],
    budgets = BUDGETS,
    perFile = FILE_CHARS,
    maxCited = 12,
    privatePaths = [],
  }: {
    files?: ChangedFile[];
    budgets?: typeof BUDGETS;
    perFile?: number;
    maxCited?: number;
    privatePaths?: string[];
  } = {},
) {
  const read = (path: string) => readRepoFile(repo, path, ref);
  const dirCache = new Map<string, string[]>();
  const notFound: string[] = [];
  const left: string[] = [];

  const hidden = hiddenPaths(files, privatePaths);

  // A private CLAUDE.md still gives the folders from its Conventions table:
  // that is read here, and its text is never sent.
  const rules: Texts = new Map();
  const claudeMd = await read('CLAUDE.md');
  if (claudeMd && !hidden('CLAUDE.md')) rules.set('CLAUDE.md', claudeMd);
  const layout = layoutFrom(claudeMd);
  for (const path of layout.constitutions) {
    if (rules.has(path) || hidden(path)) continue;
    const text = await read(path);
    if (text) rules.set(path, text);
  }

  const docDirs = [...layout.specs, ...layout.adrs];
  const isDoc = (path: string) => docDirs.some(dir => path.startsWith(dir));
  const changed = files.filter(f => f.status !== 'removed');
  const code: Texts = new Map();
  for (const f of changed) {
    if (f.private || isDoc(f.filename) || LOCKFILE.test(f.filename)) continue;
    const text = await read(f.filename);
    if (text && !text.includes('\u0000')) code.set(f.filename, text);
  }

  const specs: Texts = new Map();
  /** Whether a file is in its folder's listing, which is cached, so a check costs no read. */
  const listed = async (path: string) => {
    const dir = path.replace(/\/[^/]+$/, '');
    if (!dirCache.has(dir)) dirCache.set(dir, await listRepoDir(repo, dir, ref));
    return dirCache.get(dir)?.includes(path);
  };
  // A citation found in code (a test's spec header, a fixture) is followed
  // only when its file exists: code mentions paths that are not citations, and
  // those are neither read nor reported as missing.
  const cite = async (cited: string, { fromCode = false } = {}) => {
    const resolved = await resolveCitation(cited, repo, ref, dirCache);
    if (specs.has(resolved) || rules.has(resolved) || hidden(resolved)) return;
    if (fromCode && !(await listed(resolved))) return;
    if (specs.size >= maxCited) {
      if (!left.includes(resolved)) left.push(resolved);
      return;
    }
    const text = await read(resolved);
    if (text) specs.set(resolved, text);
    else if (!notFound.includes(cited)) notFound.push(cited);
  };
  for (const cited of extractCitations(`${pr.title}\n${pr.body ?? ''}`, Infinity, layout))
    await cite(cited);
  for (const f of changed) {
    const name = f.filename.split('/').at(-1) ?? '';
    if (!f.private && isDoc(f.filename) && /^\d{3,4}-/.test(name)) await cite(f.filename);
  }
  for (const text of code.values())
    for (const cited of extractCitations(text, Infinity, layout))
      await cite(cited, { fromCode: true });
  for (const text of [...specs.values()]) {
    for (const number of adrsOf(text)) {
      let found = '';
      for (const dir of layout.adrs) {
        const resolved = await resolveCitation(`${dir}${number}`, repo, ref, dirCache);
        if (resolved !== `${dir}${number}`) {
          found = resolved;
          break;
        }
      }
      await cite(found || `${layout.adrs[0]}${number}`);
    }
  }

  const parts: string[] = [];
  const sources: Texts = new Map();
  const readPaths: string[] = [];
  const cut: string[] = [];
  let changedRead = 0;
  const pack = (layer: Texts, budget: number, isCode: boolean) => {
    let used = 0;
    for (const [path, text] of layer) {
      if (used >= budget) {
        left.push(path);
        continue;
      }
      let body = isCode ? text.slice(0, perFile) : text;
      if (used + body.length > budget) body = body.slice(0, budget - used);
      parts.push(`<file path="${path}"${isCode ? ' changed="true"' : ''}>\n${body}\n</file>`);
      sources.set(path, body);
      used += body.length;
      if (body.length < text.length) cut.push(path);
      else if (isCode) changedRead++;
      else readPaths.push(path);
    }
  };
  pack(rules, budgets.rules, false);
  pack(specs, budgets.specs, false);
  pack(code, budgets.code, true);
  return {
    text: parts.join('\n\n'),
    sources,
    read: readPaths,
    changed: changedRead,
    cut,
    left,
    notFound,
  };
}
