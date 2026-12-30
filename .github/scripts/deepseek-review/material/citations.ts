// Which specs and ADRs a text cites, and where a repository keeps them.

import { listRepoDir } from '../github/api.ts';
import { escapeRegExp } from '../shared/text.ts';
import type { Layout } from '../shared/types.ts';

/** Where specs, ADRs and constitutions live when CLAUDE.md does not say. */
export const DEFAULT_LAYOUT: Layout = {
  specs: ['specs/', 'deploy/specs/'],
  adrs: ['docs/adr/', 'adr/'],
  constitutions: ['specs/000-constitution.md', 'deploy/specs/000-constitution.md'],
};

/**
 * The folders the repository's CLAUDE.md Conventions table names (rows
 * `Specs`, `ADRs`, `Constitution`), put before the defaults. A value of `none`
 * is skipped.
 */
export function layoutFrom(claudeMd: string | undefined): Layout {
  const layout: Layout = {
    specs: [...DEFAULT_LAYOUT.specs],
    adrs: [...DEFAULT_LAYOUT.adrs],
    constitutions: [...DEFAULT_LAYOUT.constitutions],
  };
  const keys = { Specs: 'specs', ADRs: 'adrs', Constitution: 'constitutions' } as const;
  for (const line of String(claudeMd ?? '').split('\n')) {
    const m = /^\|\s*(Specs|ADRs|Constitution)\s*\|\s*`([^`]+)`/.exec(line);
    const value = m?.[2].trim();
    if (!m || !value || value === 'none') continue;
    const key = keys[m[1] as keyof typeof keys];
    const path = key === 'constitutions' ? value : value.replace(/\/*$/, '/');
    if (!layout[key].includes(path)) layout[key].unshift(path);
  }
  return layout;
}

/** A regex for `<dir>NNN…` in any of the folders, longest folder first, not inside a longer path. */
function citationPattern(dirs: string[], digits: number) {
  const alternatives = [...dirs]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  return new RegExp(`(?<![\\w/.-])(?:${alternatives})\\d{${digits}}[-\\w.]*`, 'g');
}

/**
 * Spec and ADR paths a text cites: `specs/NNN-….md`, `docs/adr/NNNN-….md`, or
 * bare `specs/NNN`, in the layout's folders. Capped and deduplicated.
 */
export function extractCitations(text: string, max = 8, layout = DEFAULT_LAYOUT) {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string) => {
    const p = raw.replace(/[-.,;:]+$/, '');
    if (p && !seen.has(p)) {
      seen.add(p);
      if (out.length < max) out.push(p);
    }
  };
  for (const m of text.matchAll(citationPattern(layout.specs, 3))) push(m[0]);
  for (const m of text.matchAll(citationPattern(layout.adrs, 4))) push(m[0]);
  return out;
}

/** The ADR numbers a spec's frontmatter lists, as in `adr: [0001, 0007]`. */
export function adrsOf(spec: string | undefined) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(spec ?? ''))?.[1] ?? '';
  const list = /^adr:\s*\[([^\]]*)\]/m.exec(front)?.[1] ?? '';
  return [...list.matchAll(/\d{4}/g)].map(m => m[0]);
}

/**
 * Resolve a citation to a real file path: when the citation has no extension
 * (e.g. `specs/022` from "specs/022 V1"), list the directory and find the file
 * whose name starts with the number and a dash. Returns the resolved path or
 * the original if resolution fails.
 */
export async function resolveCitation(
  cited: string,
  repo: string,
  ref: string,
  dirCache: Map<string, string[]>,
) {
  if (/\.\w+$/.test(cited)) return cited;
  const dir = cited.replace(/\/[^/]+$/, '');
  const base = cited.split('/').at(-1);
  if (!dirCache.has(dir)) dirCache.set(dir, await listRepoDir(repo, dir, ref));
  const entries = dirCache.get(dir) ?? [];
  return entries.find(e => e.startsWith(`${dir}/${base}-`) || e === `${dir}/${base}.md`) ?? cited;
}
