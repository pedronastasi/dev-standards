// The pull requests a pull request links, read for the model:
// specs/004-the-reviewer-reads-linked-pull-requests.md.

import { apiHeaders, apiUrl, readRepoFile } from '../github/api.ts';
import { ownerOf, pullRequestToken, sameName, visibilityOf } from '../github/repositories.ts';
import { PRIVATE_PATHS_FILE, declaredPrivatePaths } from './private-paths.ts';
import { linkedReferences, pullLabel } from './links.ts';
import type {
  App,
  Comment,
  LinkedPullRequest,
  PullRequest,
  PullRequestsRead,
  Reference,
  RepositoryRecord,
} from '../shared/types.ts';

/** The most pull requests sent, the characters they share, and the numbers GitHub is asked about. */
export const MAX_PULLS = 5;
export const PULL_CHARS = 20_000;
export const MAX_PULL_LOOKUPS = 20;

/** How long reading them may take in all, so that a slow answer cannot hold the review. */
const PULLS_MS = 30_000;

/** Whose words are read in a public repository. */
const INSIDERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

const VISIBILITY = { public: 0, internal: 1, private: 2 };

type Visible = keyof typeof VISIBILITY;

/** A record as GitHub describes it, as far as this reads one. */
type Record_ = Record<string, unknown>;

/** What reading one repository needs: its token, and whether an outsider's pull request is read. */
type Access = { token: string | undefined; open: boolean };

/**
 * One record, or why it was not read, in words of the reviewer's own. A
 * redirect is not followed: a record moved to another repository answers with
 * one.
 */
async function readRecord(
  path: string,
  token: string | undefined,
  signal: AbortSignal,
): Promise<Record_ | string> {
  try {
    const res = await fetch(apiUrl(path), {
      method: 'GET',
      headers: apiHeaders(token),
      redirect: 'manual',
      signal,
    });
    if (res.status >= 300 && res.status < 400) return 'it was moved';
    if (res.status === 404) return 'not found';
    if (res.status === 410) return 'it was deleted';
    if (!res.ok) return 'GitHub did not give it';
    const data: unknown = await res.json();
    return data && typeof data === 'object' ? (data as Record_) : 'GitHub did not give it';
  } catch {
    return 'GitHub did not give it';
  }
}

/**
 * How one repository of the same owner may be read: at least as visible as the
 * caller, and declaring its private paths. Returns its token and visibility, or
 * why it cannot be read.
 */
async function accessTo({
  name,
  own,
  caller,
  app,
  repositories,
  signal,
}: {
  name: string;
  own: string;
  caller: Visible;
  app: App | undefined;
  /** The caller's `read-repositories`, which narrows the other repository reads. */
  repositories: { off: boolean; only?: string[] | undefined };
  signal: AbortSignal;
}): Promise<Access | string> {
  if (sameName(name, own)) return { token: undefined, open: caller === 'public' };
  if (ownerOf(name) !== ownerOf(own)) return 'it has another owner';
  if (repositories.off) return 'the review reads no other repository';
  if (repositories.only && !repositories.only.some(allowed => sameName(allowed, name)))
    return 'it is not one of the repositories this review reads';

  const withRecord = async (
    record: Record_,
    token: string | undefined,
  ): Promise<Access | string> => {
    const stated = visibilityOf(record as Partial<RepositoryRecord>);
    // Unknown is private for the visibility gate, but public for the outsider
    // rule, as spec 001 and spec 004 say.
    const visibility = stated ?? 'private';
    if (!sameName(record.full_name, name)) return 'it was moved';
    if (ownerOf(String(record.full_name)) !== ownerOf(own)) return 'it has another owner';
    if (VISIBILITY[visibility] > VISIBILITY[caller])
      return 'it is less visible than this repository';
    let declaration: string[] | undefined;
    try {
      declaration = declaredPrivatePaths(
        await readRepoFile(name, PRIVATE_PATHS_FILE, String(record.default_branch ?? 'main'), {
          token,
          signal,
          redirect: 'manual',
        }),
      );
    } catch {
      return 'GitHub did not give it';
    }
    // A comment-only file declares no paths and is consent; an empty or
    // unmatched one is not.
    if (!declaration) return 'it does not declare its private paths';
    return { token, open: stated === 'public' || stated === undefined };
  };

  const first = await readRecord(`/repos/${name}`, undefined, signal);
  if (typeof first !== 'string') return withRecord(first, undefined);
  // A public caller never uses the App: a private repository stays
  // indistinguishable from one that does not exist.
  if (!app || caller === 'public') return first === 'not found' ? 'it cannot be read' : first;
  let token: string;
  try {
    token = await pullRequestToken(app, name, signal);
  } catch {
    return 'it cannot be read';
  }
  const second = await readRecord(`/repos/${name}`, token, signal);
  if (typeof second !== 'string') return withRecord(second, token);
  return second === 'not found' ? 'it cannot be read' : second;
}

/**
 * The pull requests that the given texts link, in the pull request's own
 * repository or one of the same owner's, the first named first, with what was
 * cut or left out. A number that is not a pull request is skipped, since the
 * same number may be an issue. In a public repository, or one whose visibility
 * is unknown, a pull request an outsider wrote is left out. It never throws.
 */
export async function readLinkedPullRequests({
  repository,
  texts,
  caller,
  app,
  repositories = { off: false },
  timeoutMs = PULLS_MS,
}: {
  repository: string;
  /** The title, description, comments and reviews, searched in that order. */
  texts: string[];
  /** GitHub's own record of the pull request's repository. */
  caller: Partial<RepositoryRecord> | undefined;
  app?: App | undefined;
  /** The caller's `read-repositories`: `none` or a list narrows other repositories. */
  repositories?: { off: boolean; only?: string[] | undefined } | undefined;
  timeoutMs?: number;
}): Promise<PullRequestsRead> {
  const references = linkedReferences(texts, repository);
  const asked = references.slice(0, MAX_PULL_LOOKUPS);
  const signal = AbortSignal.timeout(timeoutMs);
  const callerVisibility = visibilityOf(caller) ?? 'public';
  const access = new Map<string, Promise<Access | string>>();
  const accessFor = (name: string) => {
    const key = name.toLowerCase();
    let found = access.get(key);
    if (!found) {
      found = accessTo({
        name,
        own: repository,
        caller: callerVisibility,
        app,
        repositories,
        signal,
      });
      access.set(key, found);
    }
    return found;
  };

  type Answer = {
    reference: Reference;
    /** Set when the number is not a pull request of its repository. */
    skip?: boolean;
    /** Why it was left out; empty when a record was read. */
    why?: string;
    record?: Record_;
    open?: boolean;
  };
  const answers = await Promise.all(
    asked.map(async (reference): Promise<Answer> => {
      const allowed = await accessFor(reference.repository);
      if (typeof allowed === 'string') return { reference, why: allowed };
      const path = `/repos/${reference.repository}/pulls/${reference.number}`;
      const record = await readRecord(path, allowed.token, signal);
      if (record === 'not found') return { reference, skip: true };
      if (typeof record === 'string') return { reference, why: record };
      return { reference, record, open: allowed.open };
    }),
  );

  const read: LinkedPullRequest[] = [];
  const cut: Reference[] = [];
  const left: PullRequestsRead['left'] = [];
  let room = PULL_CHARS;
  for (const answer of answers) {
    const { reference } = answer;
    const leave = (why: string) => left.push({ ...reference, why });
    if (answer.skip) continue;
    if (answer.why) {
      leave(answer.why);
      continue;
    }
    const record = answer.record;
    if (!record || typeof record.title !== 'string') {
      leave('GitHub did not give it');
      continue;
    }
    if (answer.open && !INSIDERS.has(String(record.author_association ?? ''))) {
      leave('its author is not of this repository');
      continue;
    }
    if (read.length === MAX_PULLS) {
      leave(`only ${MAX_PULLS} are read`);
      continue;
    }
    if (record.title.length >= room) {
      leave('no room left');
      continue;
    }
    const body = String(record.body ?? '').trim();
    const text = body.slice(0, room - record.title.length);
    if (text.length < body.length) cut.push(reference);
    room -= record.title.length + text.length;
    read.push({
      repository: reference.repository,
      number: reference.number,
      source: pullLabel(reference, repository),
      title: record.title,
      state: String(record.state ?? ''),
      merged: Boolean(record.merged ?? record.merged_at),
      text,
    });
  }
  return { repository, read, cut, left, unasked: references.length - asked.length };
}

/** The text of the pull request's title, description and conversation, in the order they were written. */
export function historyTexts(pr: Pick<PullRequest, 'title' | 'body'>, comments: Comment[]) {
  const written = comments
    .filter(c => c.user?.type !== 'Bot' && c.body?.trim())
    .sort(
      (a, b) =>
        new Date(a.created_at ?? a.submitted_at ?? 0).getTime() -
        new Date(b.created_at ?? b.submitted_at ?? 0).getTime(),
    )
    .map(c => c.body ?? '');
  return [pr.title, pr.body ?? '', ...written];
}
