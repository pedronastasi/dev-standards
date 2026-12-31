// The issues a pull request links, read for the model: specs/003-the-reviewer-reads-issues.md.

import { apiHeaders, apiUrl } from '../github/api.ts';
import { sameName, visibilityOf } from '../github/repositories.ts';
import type { IssuesRead, LinkedIssue, PullRequest, RepositoryRecord } from '../shared/types.ts';

/** The most issues sent, the characters they share, and the numbers GitHub is asked about. */
export const MAX_ISSUES = 5;
export const ISSUE_CHARS = 20_000;
export const MAX_LOOKUPS = 20;

/** How long reading them may take in all, so that a slow answer cannot hold the review. */
const ISSUES_MS = 30_000;

/** Whose words are read in a public repository. */
const INSIDERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/** An issue as GitHub describes it, as far as it is read. */
type IssueRecord = {
  title: string;
  state: string;
  body?: string | null;
  author_association?: string;
  /** Set when the number is a pull request's. */
  pull_request?: object;
};

/** How a finding names an issue as its source. */
export const issueLabel = (n: number) => `issue #${n}`;

/** An issue's address, `owner/name#59` or `#59`, in that order of preference. */
const LINK =
  /https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d{0,9})\b|(?<![\w./-])([\w.-]+\/[\w.-]+)#([1-9]\d{0,9})\b|(?<![\w/&#])#([1-9]\d{0,9})\b/gi;

/**
 * The numbers a text links in `repository`, each once, in the order they are
 * named. Some may be a pull request's: only GitHub can tell.
 */
export function linkedNumbers(text: string, repository: string) {
  // `[#59](https://…)` leads to its address, whatever the words in it say.
  const plain = text.replace(/\[[^[\]\n]*\]\((?=https?:)/gi, '(');
  const numbers = new Set<number>();
  for (const [, urlRepo, urlNumber, repo, number, bare] of plain.matchAll(LINK)) {
    const other = urlRepo ?? repo;
    if (!other || sameName(other, repository)) numbers.add(Number(urlNumber ?? number ?? bare));
  }
  return [...numbers];
}

/**
 * One issue, or why it was not read, in words of the reviewer's own. A redirect
 * is not followed: an issue moved to another repository answers with one.
 */
async function readIssue(
  repository: string,
  n: number,
  signal: AbortSignal,
): Promise<IssueRecord | string> {
  try {
    const res = await fetch(apiUrl(`/repos/${repository}/issues/${n}`), {
      method: 'GET',
      headers: apiHeaders(),
      redirect: 'manual',
      signal,
    });
    if (res.status >= 300 && res.status < 400) return 'it was moved';
    if (res.status === 404 || res.status === 410) return 'not found';
    if (!res.ok) return 'GitHub did not give it';
    const issue = (await res.json()) as IssueRecord;
    return typeof issue?.title === 'string' ? issue : 'GitHub did not give it';
  } catch {
    return 'GitHub did not give it';
  }
}

/**
 * The issues that the pull request's title and body link in its own
 * repository, the first named first, with what was cut or left out. In a public
 * repository, or one whose visibility is unknown, an issue that an outsider
 * wrote is left out. It never throws.
 */
export async function readLinkedIssues({
  repository,
  pr,
  caller,
  timeoutMs = ISSUES_MS,
}: {
  repository: string;
  pr: Pick<PullRequest, 'title' | 'body'>;
  /** GitHub's own record of the repository. */
  caller: Partial<RepositoryRecord> | undefined;
  timeoutMs?: number;
}): Promise<IssuesRead> {
  const numbers = linkedNumbers(`${pr.title}\n${pr.body ?? ''}`, repository);
  const asked = numbers.slice(0, MAX_LOOKUPS);
  const signal = AbortSignal.timeout(timeoutMs);
  const answers = await Promise.all(asked.map(n => readIssue(repository, n, signal)));
  const open = (visibilityOf(caller) ?? 'public') === 'public';

  const read: LinkedIssue[] = [];
  const cut: number[] = [];
  const left: IssuesRead['left'] = [];
  let room = ISSUE_CHARS;
  for (const [i, issue] of answers.entries()) {
    const number = asked[i];
    const leave = (why: string) => left.push({ number, why });
    if (typeof issue === 'string') leave(issue);
    else if (issue.pull_request) continue;
    else if (open && !INSIDERS.has(issue.author_association ?? ''))
      leave('its author is not of this repository');
    else if (read.length === MAX_ISSUES) leave(`only ${MAX_ISSUES} are read`);
    else if (issue.title.length >= room) leave('no room left');
    else {
      const body = (issue.body ?? '').trim();
      const text = body.slice(0, room - issue.title.length);
      if (text.length < body.length) cut.push(number);
      room -= issue.title.length + text.length;
      read.push({ number, title: issue.title, state: issue.state, text });
    }
  }
  return { read, cut, left, unasked: numbers.length - asked.length };
}
