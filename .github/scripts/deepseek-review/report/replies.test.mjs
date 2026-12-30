// specs/002-a-reply-starts-a-review.md § Verification

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  MAX_SEEN,
  collectReplies,
  earlierReview,
  findPrevious,
  markSeen,
  whyNoReview,
  whyNothingToAnswer,
} from './replies.ts';
import { review } from '../review.ts';
import { MARKER } from './summary.ts';
import { finding, summaryOf } from '../shared/test-helpers.mjs';

test('findPrevious takes the last bot comment with the marker, not a person quoting it', () => {
  const comments = [
    { id: 1, user: { type: 'Bot' }, body: `${MARKER} old` },
    { id: 2, user: { type: 'User' }, body: `quoting ${MARKER}` },
    { id: 3, user: { type: 'Bot' }, body: `${MARKER} newer` },
    { id: 4, user: { type: 'Bot' }, body: 'another bot' },
  ];
  assert.equal(findPrevious(comments).id, 3);
  assert.equal(findPrevious([]), undefined);
});

test('collectReplies keeps people after the earlier review, oldest first', () => {
  const items = [
    { user: { type: 'User', login: 'ann' }, body: 'before', created_at: '2026-01-01T00:00:00Z' },
    {
      user: { type: 'User', login: 'bob' },
      body: 'second',
      created_at: '2026-01-03T00:00:00Z',
      path: 'a.ts',
      line: 3,
    },
    { user: { type: 'Bot', login: 'bot' }, body: 'noise', created_at: '2026-01-04T00:00:00Z' },
    { user: { type: 'User', login: 'ann' }, body: 'first', submitted_at: '2026-01-02T12:00:00Z' },
    { user: { type: 'User', login: 'ann' }, body: '  ', created_at: '2026-01-05T00:00:00Z' },
  ];
  assert.deepEqual(collectReplies(items, '2026-01-02T00:00:00Z'), [
    { author: 'ann', body: 'first' },
    { author: 'bob on a.ts:3', body: 'second' },
  ]);
});

test('a comment starts no review where a push would not (specs/002 V1)', () => {
  const pr = {
    state: 'open',
    draft: false,
    user: { type: 'User' },
    head: { repo: { full_name: 'acme/app' } },
  };
  const why = (event, change = {}) =>
    whyNoReview({ event, repository: 'acme/app', pr: { ...pr, ...change } });
  const refusals = [
    [{ state: 'closed' }, /not open/],
    [{ draft: true }, /draft/],
    [{ user: { type: 'Bot' } }, /bot/],
    [{ head: { repo: { full_name: 'other/app' } } }, /fork/],
    // The fork was deleted.
    [{ head: { repo: null } }, /fork/],
  ];
  for (const event of ['issue_comment', 'pull_request_review_comment']) {
    assert.equal(why(event), '');
    for (const [change, reason] of refusals) assert.match(why(event, change), reason);
  }
  for (const [change] of refusals) assert.equal(why('pull_request', change), '');
});

test('a comment with nothing to change starts no review (specs/002 V2)', () => {
  const why = (change = {}) =>
    whyNothingToAnswer({
      event: 'issue_comment',
      headSha: 'abcdef0123',
      earlier: { sha: 'abcdef0', findings: 2 },
      replies: [{ author: 'ann', body: 'answered' }],
      ...change,
    });
  assert.equal(why(), '');
  assert.match(why({ earlier: { sha: 'abcdef0', findings: 0 } }), /no findings/);
  assert.match(why({ replies: [] }), /already read every reply/);
  // An older summary does not say how many findings it had.
  assert.equal(why({ earlier: { sha: 'abcdef0' } }), '');
  // This commit has no review yet, so one is due whatever was said.
  assert.equal(why({ earlier: { sha: '1234567', findings: 0 }, replies: [] }), '');
  assert.equal(why({ earlier: { sha: '', findings: 0 }, replies: [] }), '');
  assert.equal(why({ earlier: undefined, replies: [] }), '');
  assert.equal(why({ event: 'pull_request', replies: [] }), '');
});

test('a summary tells the next review when it read the replies (specs/002 V3)', () => {
  const readAt = '2026-01-02T00:00:00.000Z';
  const created_at = '2026-01-02T00:02:00Z';
  const body = summaryOf([finding('low', 'Nit.')], readAt);
  assert.ok(body.startsWith(MARKER));
  assert.deepEqual(earlierReview({ body, created_at }), {
    sha: 'abcdef0',
    since: readAt,
    findings: 1,
  });
  assert.deepEqual(earlierReview({ body: summaryOf([]), created_at }), {
    sha: 'abcdef0',
    since: created_at,
    findings: undefined,
  });
  assert.equal(earlierReview(undefined), undefined);
});

test('a reply written while a review ran is read by the next (specs/002 V4)', () => {
  const previous = {
    body: summaryOf([finding('low', 'Nit.')], '2026-01-02T00:00:00.000Z'),
    created_at: '2026-01-02T00:02:00Z',
  };
  const items = [
    {
      user: { type: 'User', login: 'ann' },
      body: 'meanwhile',
      created_at: '2026-01-02T00:01:00Z',
    },
  ];
  assert.deepEqual(collectReplies(items, earlierReview(previous).since), [
    { author: 'ann', body: 'meanwhile' },
  ]);
});

test('a reply over the size budget is cut, not dropped (specs/002 V4)', () => {
  const said = (body, created_at) => ({ user: { type: 'User', login: 'ann' }, body, created_at });
  const long = said('x'.repeat(30), '2026-01-02T00:00:00Z');
  const short = said('short', '2026-01-03T00:00:00Z');
  const cut = [{ author: 'ann', body: `${'x'.repeat(10)}\n(cut to fit)` }];
  assert.deepEqual(collectReplies([long], undefined, 10), cut);
  // The newest reply goes first, and an older one that does not fit is left out.
  assert.deepEqual(collectReplies([long, short], undefined, 10), [
    { author: 'ann', body: 'short' },
  ]);
});

test('each comment the review reads gets 👀 (specs/002 V7)', async () => {
  const at = '2026-12-30T10:00:00Z';
  const user = { login: 'ana', type: 'User' };
  const replies = collectReplies([
    { id: 1, user, body: 'below', created_at: at },
    { id: 2, user, body: 'on a line', created_at: at, path: 'a.ts', line: 3 },
    { id: 3, user, body: 'a review', submitted_at: at },
  ]);
  const reacted = [];
  await markSeen(replies, async (...reaction) => reacted.push(reaction));
  assert.deepEqual(reacted, [
    ['pulls/comments/2', 'eyes'],
    ['issues/comments/1', 'eyes'],
  ]);
});

test('many comments, or a refused reaction, cost few requests (specs/002 V7)', async () => {
  const replies = Array.from({ length: MAX_SEEN + 5 }, (_, i) => ({
    comment: `issues/comments/${i + 1}`,
  }));
  const reacted = [];
  await markSeen(replies, async comment => reacted.push(comment));
  assert.equal(reacted.length, MAX_SEEN);
  assert.equal(reacted[0], replies.at(-1).comment);

  let tried = 0;
  const logged = [];
  await markSeen(
    replies,
    async () => {
      tried += 1;
      throw new Error('403');
    },
    line => logged.push(line),
  );
  assert.equal(tried, 1);
  assert.deepEqual(logged, [`No reaction on ${replies.at(-1).comment}: 403`]);
});

test('a comment left out for size gets no 👀 (specs/002 V7)', async () => {
  const user = { login: 'ana', type: 'User' };
  const replies = collectReplies(
    [
      { id: 1, user, body: 'x'.repeat(10), created_at: '2026-12-30T10:00:00Z' },
      { id: 2, user, body: 'y'.repeat(10), created_at: '2026-12-30T10:01:00Z' },
    ],
    undefined,
    15,
  );
  const reacted = [];
  await markSeen(replies, async comment => reacted.push(comment));
  assert.deepEqual(reacted, ['issues/comments/2']);
});

test('the callers listen to replies, and only a push cancels a review (specs/002 V6)', async () => {
  const { readFileSync } = await import('node:fs');
  for (const path of [
    '../../../workflows/deepseek.yml',
    '../../../../plugins/sdlc/skills/adopt/templates/workflows/deepseek.yml',
  ]) {
    const caller = readFileSync(new URL(path, import.meta.url), 'utf8');
    for (const event of ['issue_comment', 'pull_request_review_comment'])
      assert.match(caller, new RegExp(`\\n  ${event}:\\n    types: \\[created\\]\\n`));
    assert.match(caller, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
    assert.match(
      caller,
      /group: .*github\.event\.pull_request\.number \|\| github\.event\.issue\.number/,
    );
  }
});
