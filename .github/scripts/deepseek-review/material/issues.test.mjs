// specs/003-the-reviewer-reads-issues.md § Verification

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ISSUE_CHARS, linkedNumbers, readLinkedIssues } from './issues.ts';
import { renderContext } from '../report/summary.ts';
import { OWN, PRIVATE_CALLER, json } from '../shared/test-helpers.mjs';

const issue = (extra = {}) => ({
  title: 'T',
  state: 'open',
  body: 'Text.',
  author_association: 'MEMBER',
  ...extra,
});

/** Reads what `body` links; `issues` maps a number to its record, or to a function answering. */
async function readFrom(issues, body, caller = PRIVATE_CALLER, timeoutMs = undefined) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    requests.push({ path: new URL(url).pathname, method: init.method, redirect: init.redirect });
    const found = issues[url.split('/').at(-1)];
    if (typeof found === 'function') return found(init);
    return found ? json(found) : new Response('an invented private error', { status: 404 });
  };
  try {
    const pr = { title: 'T', body };
    const result = await readLinkedIssues({ repository: OWN, pr, caller, timeoutMs });
    return { ...result, requests, summary: renderContext({ issues: result }) };
  } finally {
    globalThis.fetch = original;
  }
}

test('each form of link is found once, in order (specs/003 V2)', () => {
  const found = text => linkedNumbers(text, OWN);
  assert.deepEqual(found('Closes #59, and see (#7).'), [59, 7]);
  assert.deepEqual(found('#3\n- #2: x\n#3'), [3, 2]);
  assert.deepEqual(found('acme/shop#59 and Acme/Shop#60'), [59, 60]);
  assert.deepEqual(
    found(
      'https://github.com/acme/shop/issues/8#issuecomment-99, http://github.com/ACME/shop/issues/9',
    ),
    [8, 9],
  );
  assert.deepEqual(found('[the plan](https://github.com/acme/shop/issues/8)'), [8]);
  assert.deepEqual(found('[#8](https://github.com/acme/shop/issues/8)'), [8]);
});

test('another repository’s issue, and what only looks like a link, is not (specs/003 V2)', () => {
  for (const text of [
    'acme/other#59',
    'other/shop#59',
    'x/acme/shop#59',
    'https://github.com/acme/other/issues/59',
    '[#59](https://github.com/acme/other/issues/59)',
    'https://example.com/acme/shop/issues/59',
    'https://example.com/#59 and page#59',
    '&#59; #0 #59a ##59 #',
  ])
    assert.deepEqual(linkedNumbers(text, OWN), [], text);
});

test('a very long description is searched quickly (specs/003 V2)', () => {
  const started = Date.now();
  for (const piece of ['[', 'a', 'a/', 'a.', '#1', '[a](', 'https://github.com/'])
    linkedNumbers(piece.repeat(65_536 / piece.length), OWN);
  assert.ok(Date.now() - started < 2_000);
});

test('a pull request’s number is skipped, and takes no issue’s place (specs/003 V2)', async () => {
  const issues = Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [n, issue()]));
  issues[1] = issue({ pull_request: {} });
  const { read, left, requests, summary } = await readFrom(issues, '#1 #2 #3 #4 #5 #6 other/x#7');
  assert.deepEqual(
    read.map(i => i.number),
    [2, 3, 4, 5, 6],
  );
  assert.deepEqual(left, []);
  assert.equal(requests.length, 6);
  assert.doesNotMatch(summary, /#1`|#7/);
});

test('five issues are read, and the summary names the others (specs/003 V3)', async () => {
  const issues = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(n => [n, issue()]));
  const { read, summary } = await readFrom(issues, '#1 #2 #3 #4 #5 #6 #7');
  assert.equal(read.length, 5);
  assert.equal(
    summary,
    'Linked issues read: `#1`, `#2`, `#3`, `#4`, `#5`. ' +
      'Linked issues not read: `#6` (only 5 are read), `#7` (only 5 are read).',
  );
});

test('issues share their characters: one is cut, the next left out (specs/003 V3)', async () => {
  const issues = {
    1: issue({ title: 'One', body: 'a'.repeat(ISSUE_CHARS - 1000) }),
    2: issue({ title: 'Two', body: 'b'.repeat(5000) }),
    3: issue(),
  };
  const { read, summary } = await readFrom(issues, '#1 #2 #3');
  const total = read.reduce((sum, i) => sum + i.title.length + i.text.length, 0);
  assert.equal(total, ISSUE_CHARS);
  assert.equal(
    summary,
    'Linked issues read: `#1`, `#2`. Linked issues cut to fit: `#2`. ' +
      'Linked issues not read: `#3` (no room left).',
  );
});

test('GitHub is asked about 20 numbers, and the rest are counted (specs/003 V3)', async () => {
  const body = Array.from({ length: 5000 }, (_, i) => `#${i + 1}`).join(' ');
  const { requests, summary } = await readFrom({}, body);
  assert.equal(requests.length, 20);
  assert.match(summary, /`#20` \(not found\)\. Linked numbers not looked up: 4980 more\.$/);
});

test('an issue that has not come when the time is up is left out (specs/003 V3)', async () => {
  const hangs = ({ signal }) =>
    new Promise((_resolve, reject) => {
      const late = setTimeout(() => reject(new Error('the time limit did not hold')), 10_000);
      signal.addEventListener('abort', () => {
        clearTimeout(late);
        reject(signal.reason);
      });
    });
  const started = Date.now();
  const { read, summary } = await readFrom({ 1: hangs, 2: issue() }, '#1 #2', PRIVATE_CALLER, 50);
  assert.ok(Date.now() - started < 5_000);
  assert.deepEqual(
    read.map(i => i.number),
    [2],
  );
  assert.match(summary, /Linked issues not read: `#1` \(GitHub did not give it\)\./);
});

test('each request is a GET, and a moved issue is not followed (specs/003 V5)', async () => {
  const moved = () =>
    new Response('', { status: 301, headers: { Location: 'https://api.github.com/x' } });
  const { read, requests, summary } = await readFrom({ 1: moved, 2: issue() }, '#1 #2');
  assert.deepEqual(requests, [
    { path: '/repos/acme/shop/issues/1', method: 'GET', redirect: 'manual' },
    { path: '/repos/acme/shop/issues/2', method: 'GET', redirect: 'manual' },
  ]);
  assert.equal(read.length, 1);
  assert.match(summary, /`#1` \(it was moved\)/);
});

test('in public, or when nobody says, an outsider’s issue is left out (specs/003 V7)', async () => {
  const issues = {
    1: issue({ title: 'Invented decoy', author_association: 'NONE' }),
    2: issue({ title: 'Invented decoy', author_association: 'CONTRIBUTOR' }),
    3: issue({ title: 'Invented decoy', author_association: undefined }),
    4: issue({ author_association: 'OWNER' }),
    5: issue({ author_association: 'MEMBER' }),
    6: issue({ author_association: 'COLLABORATOR' }),
  };
  const body = '#1 #2 #3 #4 #5 #6';
  for (const caller of [{ private: false, visibility: 'public' }, {}, undefined]) {
    const result = await readFrom(issues, body, caller ?? null);
    assert.deepEqual(
      result.read.map(i => i.number),
      [4, 5, 6],
    );
    assert.match(result.summary, /`#1` \(its author is not of this repository\)/);
    assert.doesNotMatch(JSON.stringify(result), /decoy/);
  }
  const inPrivate = await readFrom({ 1: issues[1] }, '#1');
  assert.equal(inPrivate.read.length, 1);
});

test('an issue that cannot be read is left out, in the reviewer’s words (specs/003 V9)', async () => {
  const issues = {
    1: () => new Response('an invented private error', { status: 403 }),
    2: () => new Response('an invented private error', { status: 410 }),
    3: () => Promise.reject(new Error('an invented private error')),
    4: () => new Response('an invented private error'),
    5: () => json(null),
    6: issue(),
  };
  const result = await readFrom(issues, '#1 #2 #3 #4 #5 #6');
  assert.deepEqual(
    result.read.map(i => i.number),
    [6],
  );
  assert.deepEqual(result.left, [
    { number: 1, why: 'GitHub did not give it' },
    { number: 2, why: 'not found' },
    { number: 3, why: 'GitHub did not give it' },
    { number: 4, why: 'GitHub did not give it' },
    { number: 5, why: 'GitHub did not give it' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /invented private/);
});
