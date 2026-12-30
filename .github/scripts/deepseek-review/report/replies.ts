// The reviewer's earlier review and what people answered since, so that a point
// answered or fixed is not raised again: specs/002-a-reply-starts-a-review.md.

import { MARKER } from './summary.ts';
import type { User, Comment, Reply, EarlierReview, PullRequest, Log } from '../shared/types.ts';

type Written = Comment & { user: User; body: string };

/** When a comment was written; a review says when it was submitted. */
const writtenAt = (c: Comment) => new Date(c.created_at ?? c.submitted_at ?? '');

/** The reviewer's own earlier summary comment: the last bot comment carrying the marker. */
export function findPrevious(issueComments: Comment[]) {
  return issueComments.filter(c => c.user?.type === 'Bot' && c.body?.includes(MARKER)).at(-1);
}

/**
 * What the earlier summary comment says of its review: the commit, when it read
 * the replies, and how many findings it had. A comment from before it said so
 * counts from when it was posted, with its findings unknown. Only its first
 * lines are read, since the model wrote the rest.
 */
export function earlierReview(comment: Comment | undefined): EarlierReview | undefined {
  if (!comment) return undefined;
  const [, second = '', third = ''] = (comment.body ?? '').split('\n');
  const read = /^<!-- replies read at (\S+); findings: (\d+) -->$/.exec(second);
  const sha = /^\*\*DeepSeek review\*\* of `([0-9a-f]{7,40})`/.exec(read ? third : second)?.[1];
  return {
    sha: sha ?? '',
    since: read?.[1] ?? comment.created_at ?? '',
    findings: read ? Number(read[2]) : undefined,
  };
}

/** The events a reply sends; any other one always gets a review. */
export const REPLY_EVENTS = new Set(['issue_comment', 'pull_request_review_comment']);

/**
 * Why a reply starts no review, or '' when it does. A reply runs with the
 * repository's secrets even on a pull request from a fork, so the workflow's
 * conditions on the pull request are checked again here, where the event of a
 * comment does not carry them.
 */
export function whyNoReview({
  event,
  repository,
  pr,
}: {
  event: string;
  repository: string;
  pr: PullRequest;
}) {
  if (!REPLY_EVENTS.has(event)) return '';
  if (pr.state !== 'open') return 'the pull request is not open';
  if (pr.draft) return 'the pull request is a draft';
  if (pr.user?.type === 'Bot') return 'a bot opened the pull request';
  if (pr.head?.repo?.full_name !== repository) return 'the pull request comes from a fork';
  return '';
}

/** Why a reply has nothing to change in the earlier review, or '' when it may. */
export function whyNothingToAnswer({
  event,
  headSha,
  earlier,
  replies,
}: {
  event: string;
  headSha: string;
  earlier: EarlierReview | undefined;
  replies: Reply[];
}) {
  if (!REPLY_EVENTS.has(event)) return '';
  // Without a review of this very commit there is one to do, whatever was said.
  if (!earlier?.sha || !headSha.startsWith(earlier.sha)) return '';
  if (earlier.findings === 0) return 'the last review of this commit has no findings';
  if (!replies.length) return 'the last review of this commit already read every reply';
  return '';
}

/** What people wrote after the earlier review read the replies, oldest first, within a size budget. */
export function collectReplies(items: Comment[], since?: string, budget = 20_000): Reply[] {
  const replies = items
    .filter((c): c is Written => c.user?.type !== 'Bot' && Boolean(c.body?.trim()))
    .filter(c => !since || writtenAt(c) > new Date(since))
    .sort((a, b) => writtenAt(a).getTime() - writtenAt(b).getTime())
    .map(c => ({
      author: `${c.user.login}${c.path ? ` on ${c.path}${c.line ? `:${c.line}` : ''}` : ''}`,
      body: c.body,
      // Where to react to it. A review's own text takes no reaction.
      ...(c.id &&
        !c.submitted_at && { comment: `${c.path ? 'pulls' : 'issues'}/comments/${c.id}` }),
    }));
  const kept: Reply[] = [];
  let used = 0;
  for (const r of replies.reverse()) {
    const room = budget - used;
    used += r.body.length;
    if (used > budget) {
      // The newest reply is cut, never dropped: it may be the only answer.
      if (!kept.length) kept.unshift({ ...r, body: `${r.body.slice(0, room)}\n(cut to fit)` });
      break;
    }
    kept.unshift(r);
  }
  return kept;
}

/** The most comments one review reacts to: anyone may write on a public repository. */
export const MAX_SEEN = 20;

/**
 * Puts 👀 on the comments the review is about to read, the newest first, so that
 * whoever wrote one sees it was picked up. GitHub keeps one per comment, so a
 * comment read twice has one. It is only a sign, and the review needs GitHub's
 * request limit more: there are at most `MAX_SEEN`, and the first that fails is
 * logged and ends them.
 */
export async function markSeen(
  replies: Pick<Reply, 'comment'>[],
  react: (comment: string, content: string) => Promise<unknown>,
  log: Log = console.log,
) {
  const comments = replies.map(r => r.comment).filter(comment => comment !== undefined);
  for (const comment of comments.reverse().slice(0, MAX_SEEN)) {
    try {
      await react(comment, 'eyes');
    } catch (error) {
      log(`No reaction on ${comment}: ${(error as Error).message}`);
      return;
    }
  }
}
