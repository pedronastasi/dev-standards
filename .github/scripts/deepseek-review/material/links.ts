// The records a text links, and in which repositories: specs/003-the-reviewer-reads-issues.md,
// specs/004-the-reviewer-reads-linked-pull-requests.md.

import { ownerOf, sameName } from '../github/repositories.ts';
import type { Reference } from '../shared/types.ts';

/** The most characters searched for references in one review, so a long thread costs no more. */
export const SEARCH_CHARS = 200_000;

/** A record's address: a URL, `owner/name#59` or `#59`, in that order of preference. */
const LINK =
  /https?:\/\/(?:www\.)?github\.com\/(?<urlRepo>[\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(?<urlNumber>[1-9]\d{0,9})\b|(?<![\w./-])(?<repo>[\w.-]+\/[\w.-]+)#(?<number>[1-9]\d{0,9})\b|(?<![\w/&#])#(?<bare>[1-9]\d{0,9})\b/gi;

/** Every reference in `text`, as written and in order; `#59` names no repository. */
function referencesIn(text: string) {
  // `[#59](https://…)` leads to its address, whatever the words in it say.
  const plain = text.replace(/\[[^[\]\n]*\]\((?=https?:)/gi, '(');
  const found: { repository?: string; number: number }[] = [];
  for (const { groups } of plain.matchAll(LINK)) {
    const repository = groups?.urlRepo ?? groups?.repo;
    const number = Number(groups?.urlNumber ?? groups?.number ?? groups?.bare);
    found.push({ ...(repository ? { repository } : {}), number });
  }
  return found;
}

/**
 * The references in `texts`, searched in order, that name a repository `keep`
 * accepts: each once, in the order they are named, a bare `#59` in `own`.
 */
function collect(texts: string[], own: string, keep: (name: string) => boolean) {
  const seen = new Set<string>();
  const references: Reference[] = [];
  let used = 0;
  for (const text of texts) {
    if (typeof text !== 'string') continue;
    const room = SEARCH_CHARS - used;
    if (room <= 0) break;
    const part = text.length > room ? text.slice(0, room) : text;
    used += part.length;
    for (const found of referencesIn(part)) {
      const repository =
        !found.repository || sameName(found.repository, own) ? own : found.repository;
      if (!keep(repository)) continue;
      const key = `${repository.toLowerCase()}#${found.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      references.push({ repository, number: found.number });
    }
  }
  return references;
}

/** The references in `text` to records of `repository` itself, each once, in order. */
export const ownReferences = (text: string, repository: string) =>
  collect([text], repository, name => sameName(name, repository));

/**
 * The references in `texts` to records of `repository` and of the repositories
 * of the same owner, each once, in order. Another owner's is never one.
 */
export const linkedReferences = (texts: string[], repository: string) =>
  collect(texts, repository, name => ownerOf(name) === ownerOf(repository));

/** How a finding names a linked pull request as its source. */
export const pullLabel = ({ repository, number }: Reference, own: string) =>
  sameName(repository, own) ? `pull request #${number}` : `pull request ${repository}#${number}`;

/** How the summary names a linked record, in code marks. */
export const referenceName = ({ repository, number }: Reference, own: string) =>
  sameName(repository, own) ? `\`#${number}\`` : `\`${repository}#${number}\``;
