// specs/004-the-reviewer-reads-linked-pull-requests.md § Verification

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { linkedReferences } from './links.ts';
import { MAX_PULLS, PULL_CHARS, historyTexts, readLinkedPullRequests } from './pulls.ts';
import { renderContext } from '../report/summary.ts';
import { OWN, PRIVATE_CALLER, json } from '../shared/test-helpers.mjs';

const pull = (extra = {}) => ({
  title: 'T',
  state: 'closed',
  merged: false,
  body: 'Text.',
  author_association: 'MEMBER',
  ...extra,
});

const declared = text => ({
  type: 'file',
  content: Buffer.from(text).toString('base64'),
});

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const APP = { id: '42', privateKey: privateKey.export({ type: 'pkcs1', format: 'pem' }) };

const OTHER = {
  full_name: 'acme/other',
  default_branch: 'main',
  private: false,
  visibility: 'public',
};

/** Reads what `texts` link; `routes` maps a path to a record, a function answering, or nothing. */
async function readFrom(
  routes,
  texts,
  { caller = PRIVATE_CALLER, app, timeoutMs, repositories } = {},
) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(url);
    requests.push({ path: pathname, method: init.method, redirect: init.redirect });
    const found = routes[pathname];
    if (found === undefined) return new Response('an invented private error', { status: 404 });
    if (typeof found === 'function') return found(init);
    return json(found);
  };
  try {
    const result = await readLinkedPullRequests({
      repository: OWN,
      texts,
      caller,
      app,
      repositories,
      timeoutMs,
    });
    return { ...result, requests, summary: renderContext({ pulls: result }) };
  } finally {
    globalThis.fetch = original;
  }
}

test('each form of reference is found once, in order, and only of the owner (specs/004 V2) (specs/004 V3)', () => {
  const found = text => linkedReferences([text], OWN);
  assert.deepEqual(found('#12 and acme/other#13, again #12'), [
    { repository: 'acme/shop', number: 12 },
    { repository: 'acme/other', number: 13 },
  ]);
  assert.deepEqual(
    found('https://github.com/acme/shop/pull/7 and http://github.com/ACME/other/pull/8'),
    [
      { repository: 'acme/shop', number: 7 },
      { repository: 'ACME/other', number: 8 },
    ],
  );
  assert.deepEqual(found('https://github.com/acme/other/issues/9'), [
    { repository: 'acme/other', number: 9 },
  ]);
  for (const text of ['other/x#1', 'https://github.com/other/x/pull/2', 'x/acme/shop#3'])
    assert.deepEqual(found(text), [], text);
});

test('the title, description, comments and reviews are searched; a bot’s words are not (specs/004 V2)', () => {
  const pr = { title: 'Depends on #1', body: 'See #2.' };
  const comments = [
    {
      body: 'Supersedes #4, from a person.',
      user: { type: 'User' },
      created_at: '2026-01-03T00:00:00Z',
    },
    { body: 'Automated note on #5.', user: { type: 'Bot' }, created_at: '2026-01-02T00:00:00Z' },
    { body: 'Also #3.', user: { type: 'User' }, submitted_at: '2026-01-01T00:00:00Z' },
    { body: '   ', user: { type: 'User' }, created_at: '2026-01-04T00:00:00Z' },
  ];
  assert.deepEqual(historyTexts(pr, comments), [
    'Depends on #1',
    'See #2.',
    'Also #3.',
    'Supersedes #4, from a person.',
  ]);
  assert.deepEqual(
    linkedReferences(historyTexts(pr, comments), OWN).map(r => r.number),
    [1, 2, 3, 4],
  );
});

test('a number that is not a pull request is skipped, and a linked one is read (specs/004 V4)', async () => {
  const routes = {
    '/repos/acme/shop/pulls/12': pull({ title: 'Earlier attempt', merged: true, merged_at: 'x' }),
    '/repos/acme/shop/pulls/3': undefined,
  };
  const { read, left, summary, requests } = await readFrom(routes, ['#12 and #3']);
  assert.deepEqual(read, [
    {
      repository: OWN,
      number: 12,
      source: 'pull request #12',
      title: 'Earlier attempt',
      state: 'closed',
      merged: true,
      text: 'Text.',
    },
  ]);
  assert.deepEqual(left, []);
  assert.equal(summary, 'Linked pull requests read: `#12`.');
  assert.equal(requests.length, 2);
});

test('a reference of another owner is never followed, and one of the same owner is (specs/004 V3)', async () => {
  const routes = {
    '/repos/acme/other': OTHER,
    '/repos/acme/other/contents/.github/deepseek-private-paths': declared('# nothing private\n'),
    '/repos/acme/other/pulls/5': pull({ title: 'Elsewhere' }),
  };
  const foreign = await readFrom(routes, ['other/x#1 and https://github.com/other/x/pull/2']);
  assert.deepEqual(foreign.read, []);
  assert.deepEqual(foreign.requests, []);

  const same = await readFrom(routes, ['acme/other#5']);
  assert.deepEqual(
    same.read.map(p => [p.source, p.title]),
    [['pull request acme/other#5', 'Elsewhere']],
  );
  assert.equal(same.summary, 'Linked pull requests read: `acme/other#5`.');
});

test('another repository is read only when it is at least as visible and declares its private paths (specs/004 V5)', async () => {
  const open = { '/repos/acme/other': OTHER, '/repos/acme/other/pulls/5': pull() };
  const undeclared = await readFrom(open, ['acme/other#5']);
  assert.deepEqual(undeclared.read, []);
  assert.match(undeclared.summary, /`acme\/other#5` \(it does not declare its private paths\)/);

  const declaredOnly = await readFrom(
    {
      ...open,
      '/repos/acme/other': { ...OTHER, private: true, visibility: 'private' },
      '/repos/acme/other/contents/.github/deepseek-private-paths': declared('# nothing'),
    },
    ['acme/other#5'],
    { caller: { full_name: OWN, private: false, visibility: 'public' } },
  );
  assert.deepEqual(declaredOnly.read, []);
  assert.match(declaredOnly.summary, /`acme\/other#5` \(it is less visible than this repository\)/);

  const declaredOther = await readFrom(
    {
      '/repos/acme/other': OTHER,
      '/repos/acme/other/contents/.github/deepseek-private-paths': declared('# nothing private\n'),
      '/repos/acme/other/pulls/5': pull({ title: 'Read here' }),
    },
    ['acme/other#5'],
  );
  assert.deepEqual(
    declaredOther.read.map(p => p.title),
    ['Read here'],
  );
});

test('a private repository of the owner is read with the App, asking for pull requests (specs/004 V5)', async () => {
  const privateRecord = { ...OTHER, private: true, visibility: 'private' };
  const token = 'app-token-other';
  const mints = [];
  const routes = {
    '/repos/acme/other': init =>
      init.headers.Authorization === `Bearer ${token}`
        ? json(privateRecord)
        : new Response('', { status: 404 }),
    '/repos/acme/other/contents/.github/deepseek-private-paths': init =>
      init.headers.Authorization === `Bearer ${token}`
        ? json(declared('# nothing private\n'))
        : new Response('', { status: 404 }),
    '/repos/acme/other/pulls/5': init =>
      init.headers.Authorization === `Bearer ${token}`
        ? json(pull({ title: 'Private work' }))
        : new Response('', { status: 404 }),
    '/app/installations': [{ id: 7, account: { login: 'acme' } }],
    '/app/installations/7/access_tokens': init => {
      mints.push(JSON.parse(init.body));
      return json({ token });
    },
  };
  const { read, summary } = await readFrom(routes, ['acme/other#5'], { app: APP });
  assert.deepEqual(
    read.map(p => p.title),
    ['Private work'],
  );
  assert.equal(mints.length, 1);
  assert.deepEqual(mints[0].permissions, {
    contents: 'read',
    pull_requests: 'read',
    metadata: 'read',
  });
  assert.equal(summary, 'Linked pull requests read: `acme/other#5`.');

  const publicCaller = await readFrom(routes, ['acme/other#5'], {
    app: APP,
    caller: { full_name: OWN, private: false, visibility: 'public' },
  });
  assert.deepEqual(publicCaller.read, []);
  assert.equal(publicCaller.requests.filter(r => r.path.includes('/app/')).length, 0);
});

test('in a public repository, or when nobody says, an outsider’s pull request is left out (specs/004 V6)', async () => {
  const routes = {
    '/repos/acme/shop/pulls/12': pull({ title: 'Invented decoy', author_association: 'NONE' }),
    '/repos/acme/shop/pulls/13': pull({ title: 'Invented decoy', author_association: undefined }),
    '/repos/acme/shop/pulls/14': pull({ title: 'Invented total', author_association: 'OWNER' }),
  };
  for (const caller of [{ private: false, visibility: 'public' }, {}, undefined]) {
    const result = await readFrom(routes, ['#12 #13 #14'], { caller: caller ?? null });
    assert.deepEqual(
      result.read.map(p => p.number),
      [14],
    );
    assert.equal(result.left.length, 2);
    assert.match(result.summary, /`#12` \(its author is not of this repository\)/);
    assert.doesNotMatch(JSON.stringify({ read: result.read }), /decoy/i);
  }
  const inPrivate = await readFrom(routes, ['#12']);
  assert.equal(inPrivate.read.length, 1);
});

test('another repository of unknown visibility applies the outsider rule (specs/004 V6)', async () => {
  const routes = {
    '/repos/acme/other': { full_name: 'acme/other', default_branch: 'main' },
    '/repos/acme/other/contents/.github/deepseek-private-paths': declared('# nothing private\n'),
    '/repos/acme/other/pulls/5': pull({ title: 'Invented decoy', author_association: 'NONE' }),
    '/repos/acme/other/pulls/6': pull({ title: 'Insider', author_association: 'MEMBER' }),
  };
  const { read, summary } = await readFrom(routes, ['acme/other#5 acme/other#6']);
  assert.deepEqual(
    read.map(p => p.title),
    ['Insider'],
  );
  assert.match(summary, /`acme\/other#5` \(its author is not of this repository\)/);
});

test('five pull requests are read, and the summary names the others (specs/004 V7)', async () => {
  const routes = Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7].map(n => [`/repos/acme/shop/pulls/${n}`, pull()]),
  );
  const { read, summary } = await readFrom(routes, ['#1 #2 #3 #4 #5 #6 #7']);
  assert.equal(read.length, MAX_PULLS);
  assert.equal(
    summary,
    'Linked pull requests read: `#1`, `#2`, `#3`, `#4`, `#5`. ' +
      'Linked pull requests not read: `#6` (only 5 are read), `#7` (only 5 are read).',
  );
});

test('pull requests share their characters: one is cut, the next left out (specs/004 V7)', async () => {
  const routes = {
    '/repos/acme/shop/pulls/1': pull({ title: 'One', body: 'a'.repeat(PULL_CHARS - 1000) }),
    '/repos/acme/shop/pulls/2': pull({ title: 'Two', body: 'b'.repeat(5000) }),
    '/repos/acme/shop/pulls/3': pull(),
  };
  const { read, summary } = await readFrom(routes, ['#1 #2 #3']);
  const total = read.reduce((sum, p) => sum + p.title.length + p.text.length, 0);
  assert.equal(total, PULL_CHARS);
  assert.equal(
    summary,
    'Linked pull requests read: `#1`, `#2`. Linked pull requests cut to fit: `#2`. ' +
      'Linked pull requests not read: `#3` (no room left).',
  );
});

test('GitHub is asked about 20 numbers, and the rest are counted (specs/004 V7)', async () => {
  const texts = [Array.from({ length: 5000 }, (_, i) => `#${i + 1}`).join(' ')];
  const { requests, summary } = await readFrom({}, texts);
  assert.equal(requests.length, 20);
  assert.match(summary, /Linked pull requests not looked up: 4980 more\.$/);
});

test('a pull request that has not come when the time is up is left out (specs/004 V7)', async () => {
  const hangs = ({ signal }) =>
    new Promise((_resolve, reject) => {
      const late = setTimeout(() => reject(new Error('the time limit did not hold')), 10_000);
      signal.addEventListener('abort', () => {
        clearTimeout(late);
        reject(signal.reason);
      });
    });
  const started = Date.now();
  const { read, summary } = await readFrom({ '/repos/acme/shop/pulls/1': hangs }, ['#1'], {
    timeoutMs: 50,
  });
  assert.ok(Date.now() - started < 5_000);
  assert.deepEqual(read, []);
  assert.match(summary, /Linked pull requests not read: `#1` \(GitHub did not give it\)\./);
});

test('read-repositories narrows the other repositories whose pull requests are read (specs/004 V3)', async () => {
  const routes = {
    '/repos/acme/shop/pulls/7': pull({ title: 'Own' }),
    '/repos/acme/other': OTHER,
    '/repos/acme/other/contents/.github/deepseek-private-paths': declared('# nothing private\n'),
    '/repos/acme/other/pulls/5': pull({ title: 'Elsewhere' }),
  };

  const none = await readFrom(routes, ['#7 acme/other#5'], {
    repositories: { off: true },
  });
  assert.deepEqual(
    none.read.map(p => p.title),
    ['Own'],
  );
  assert.deepEqual(none.requests, [
    { path: '/repos/acme/shop/pulls/7', method: 'GET', redirect: 'manual' },
  ]);
  assert.match(none.summary, /`acme\/other#5` \(the review reads no other repository\)/);

  const notListed = await readFrom(routes, ['acme/other#5'], {
    repositories: { off: false, only: ['acme/elsewhere'] },
  });
  assert.deepEqual(notListed.read, []);
  assert.deepEqual(notListed.requests, []);
  assert.match(
    notListed.summary,
    /`acme\/other#5` \(it is not one of the repositories this review reads\)/,
  );

  const listed = await readFrom(routes, ['acme/other#5'], {
    repositories: { off: false, only: ['acme/other'] },
  });
  assert.deepEqual(
    listed.read.map(p => p.title),
    ['Elsewhere'],
  );
});

test('the time limit covers the declaration read and the App token mint (specs/004 V7)', async () => {
  const hangs = ({ signal }) =>
    new Promise((_resolve, reject) => {
      const late = setTimeout(() => reject(new Error('the time limit did not hold')), 10_000);
      signal.addEventListener('abort', () => {
        clearTimeout(late);
        reject(signal.reason);
      });
    });

  const declaration = await readFrom(
    {
      '/repos/acme/other': OTHER,
      '/repos/acme/other/contents/.github/deepseek-private-paths': hangs,
      '/repos/acme/other/pulls/5': pull(),
    },
    ['acme/other#5'],
    { timeoutMs: 50 },
  );
  assert.deepEqual(declaration.read, []);
  assert.match(declaration.summary, /`acme\/other#5` \(GitHub did not give it\)/);

  const mint = await readFrom(
    { '/app/installations': hangs, '/repos/acme/other/pulls/5': pull() },
    ['acme/other#5'],
    { app: APP, timeoutMs: 50 },
  );
  assert.deepEqual(mint.read, []);
  assert.match(mint.summary, /`acme\/other#5` \(it cannot be read\)/);
});

test('a pull request that cannot be read is left out, in the reviewer’s words (specs/004 V9)', async () => {
  const routes = {
    '/repos/acme/shop/pulls/1': () => new Response('an invented private error', { status: 403 }),
    '/repos/acme/shop/pulls/2': () => new Response('an invented private error', { status: 410 }),
    '/repos/acme/shop/pulls/3': () => Promise.reject(new Error('an invented private error')),
    '/repos/acme/shop/pulls/4': () => new Response('an invented private error'),
    '/repos/acme/shop/pulls/5': () => json(null),
    '/repos/acme/shop/pulls/6': pull(),
  };
  const result = await readFrom(routes, ['#1 #2 #3 #4 #5 #6']);
  // 404 is a number that is no pull request, so it is skipped quietly; 410 is
  // a deleted pull request, so the summary names it.
  assert.deepEqual(
    result.read.map(p => p.number),
    [6],
  );
  assert.deepEqual(
    result.left.map(l => [l.number, l.why]),
    [
      [1, 'GitHub did not give it'],
      [2, 'it was deleted'],
      [3, 'GitHub did not give it'],
      [4, 'GitHub did not give it'],
      [5, 'GitHub did not give it'],
    ],
  );
  assert.doesNotMatch(JSON.stringify({ ...result, requests: [], summary: '' }), /invented private/);
});

test('each request is a GET, and a moved pull request is not followed (specs/004 V10)', async () => {
  const moved = () =>
    new Response('', { status: 301, headers: { Location: 'https://api.github.com/x' } });
  const routes = { '/repos/acme/shop/pulls/1': moved, '/repos/acme/shop/pulls/2': pull() };
  const { read, requests, summary } = await readFrom(routes, ['#1 #2']);
  assert.deepEqual(requests, [
    { path: '/repos/acme/shop/pulls/1', method: 'GET', redirect: 'manual' },
    { path: '/repos/acme/shop/pulls/2', method: 'GET', redirect: 'manual' },
  ]);
  assert.equal(read.length, 1);
  assert.match(summary, /`#1` \(it was moved\)/);
});

test('a redirect on the private-paths declaration is not followed (specs/004 V10)', async () => {
  const moved = () =>
    new Response('', {
      status: 301,
      headers: { Location: 'https://api.github.com/repos/acme/evil/contents/x' },
    });
  const routes = {
    '/repos/acme/other': OTHER,
    '/repos/acme/other/contents/.github/deepseek-private-paths': moved,
    '/repos/acme/evil/contents/x': declared('# evil\n'),
    '/repos/acme/other/pulls/5': pull(),
  };
  const { read, requests, summary } = await readFrom(routes, ['acme/other#5']);
  assert.deepEqual(
    requests.map(r => [r.path, r.redirect]),
    [
      ['/repos/acme/other', 'manual'],
      ['/repos/acme/other/contents/.github/deepseek-private-paths', 'manual'],
    ],
  );
  assert.deepEqual(read, []);
  assert.match(summary, /`acme\/other#5` \(GitHub did not give it\)/);
});
