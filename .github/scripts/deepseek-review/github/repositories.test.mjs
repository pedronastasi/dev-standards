// specs/001-the-reviewer-explores-code.md § Verification

import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import { repositoriesText, toolsPrompt } from '../model/prompts.ts';
import { findRepositories } from './repositories.ts';
import { review } from '../review.ts';
import { renderContext } from '../report/summary.ts';
import { TOOL_LIMITS, createTools } from '../model/tools.ts';
import {
  CONTRACT,
  DECLARES,
  OWN,
  PRIVATE_CALLER,
  SHOP,
  asks,
  openOwn,
  publicRepo,
  says,
  toolsWith,
  withWorld,
} from '../shared/test-helpers.mjs';

const PUBLIC_CALLER = { full_name: OWN, private: false, visibility: 'public' };

const readApi = (tools, repository) =>
  tools.run('read_file', JSON.stringify({ path: 'api.md', repository }));

test('a repository that does not declare its private paths is refused, and named (specs/001 V4)', async () => {
  const repos = {
    'acme/contract': publicRepo(),
    'acme/undeclared': publicRepo({ 'api.md': 'text' }),
    'acme/empty': publicRepo({ [DECLARES]: '\n' }),
    'acme/pattern': publicRepo({ [DECLARES]: 'vault/\n!vault/open.md\n' }),
  };
  await withWorld({ repos }, async () => {
    const others = await findRepositories({ caller: PRIVATE_CALLER });
    const tools = createTools(openOwn(), { others });
    for (const name of ['acme/undeclared', 'acme/empty', 'acme/pattern']) {
      assert.match(await readApi(tools, name), /no usable `\.github\/deepseek-private-paths`/);
      await readApi(tools, name);
    }
    assert.equal(tools.material.size, 0);
    // Each once, however often it was asked for.
    assert.deepEqual(
      others.refused.map(r => r.name),
      ['acme/undeclared', 'acme/empty', 'acme/pattern'],
    );
    assert.match(await readApi(tools, 'acme/contract'), /total_cents/);
  });
});

test('every repository of the owner is offered, none is opened before a tool asks (specs/001 V12)', async () => {
  const repos = {
    [OWN]: publicRepo(SHOP),
    'acme/old': publicRepo(CONTRACT, { pushed: '2026-01-01' }),
    'acme/new': publicRepo(CONTRACT, {
      pushed: '2026-02-01',
      description: 'An invented <b>API</b>\nclient',
    }),
  };
  const { result: others, seen } = await withWorld({ repos }, () =>
    findRepositories({ caller: PRIVATE_CALLER }),
  );
  assert.deepEqual(others.available, [
    { name: 'acme/new', description: 'An invented bAPI/b client' },
    { name: 'acme/old', description: '' },
  ]);
  assert.deepEqual(seen.github, ['/users/acme/repos']);
  const text = repositoriesText(others.available);
  assert.match(text, /<repositories>\nacme\/new: An invented bAPI\/b client\nacme\/old\n/);
  assert.match(toolsPrompt(OWN, true, TOOL_LIMITS), /an API and its client[\s\S]*by habit/);
  assert.doesNotMatch(toolsPrompt(OWN, false, TOOL_LIMITS), /<repositories>/);

  const org = { ...PRIVATE_CALLER, owner: { type: 'Organization' } };
  const listed = await withWorld({ repos }, () => findRepositories({ caller: org }));
  assert.deepEqual(listed.seen.github, ['/orgs/acme/repos']);

  const many = Object.fromEntries(
    Array.from({ length: 130 }, (_, i) => [`acme/r${i}`, publicRepo()]),
  );
  const { result } = await withWorld({ repos: many }, () =>
    findRepositories({ caller: PUBLIC_CALLER }),
  );
  assert.equal(result.available.length, 100);
  assert.equal(result.note, 'only the 100 last pushed to were offered, of 130');
});

test('another owner’s repository is never read, even when listed (specs/001 V13)', async () => {
  const repos = {
    'acme/contract': publicRepo(),
    'acme/unlisted': publicRepo(),
    'other/contract': publicRepo(),
  };
  await withWorld({ repos }, async () => {
    const only = ['other/contract', 'ACME/Contract', 'acme-two/x', 'not a name', '../x', OWN];
    const others = await findRepositories({ caller: PRIVATE_CALLER, only });
    // The owner is compared without regard to case, and a list only narrows.
    assert.deepEqual(
      others.available.map(r => r.name),
      ['acme/contract'],
    );
    assert.deepEqual(Object.fromEntries(others.refused.map(r => [r.name, r.why])), {
      'other/contract': 'it has another owner',
      'acme-two/x': 'it has another owner',
      'not a name': 'not an owner/name',
      '../x': 'it has another owner',
    });
    const tools = createTools(openOwn(), { others });
    for (const name of ['other/contract', 'acme/unlisted', 7])
      assert.match(await readApi(tools, name), /^That repository is not one this review may read/);
    assert.match(await readApi(tools, 'Acme/Contract'), /total_cents/);
    const everything = await findRepositories({
      caller: { ...PRIVATE_CALLER, full_name: 'ACME/shop' },
    });
    assert.deepEqual(
      everything.available.map(r => r.name),
      ['acme/contract', 'acme/unlisted'],
    );
  });
});

test('a repository renamed, transferred or made private since is refused (specs/001 V13)', async () => {
  for (const now of [
    { full_name: 'other/contract' },
    { full_name: 'acme/renamed' },
    { private: true, visibility: 'private' },
  ]) {
    const repos = { 'acme/contract': publicRepo(CONTRACT, { now }) };
    const { result, seen } = await withWorld({ repos }, async () => {
      const others = await findRepositories({ caller: PUBLIC_CALLER });
      return readApi(createTools(openOwn(), { others }), 'acme/contract');
    });
    assert.match(result, /cannot be read: it cannot be read/);
    assert.ok(!seen.github.some(p => /tarball|contents/.test(p)));
  }
});

test('no more repositories are opened than the limit (specs/001 V14)', async () => {
  const repos = {
    'acme/undeclared': publicRepo({ 'api.md': 'text' }),
    'acme/a': publicRepo(),
    'acme/b': publicRepo(),
    'acme/c': publicRepo(),
  };
  const { seen } = await withWorld({ repos }, async () => {
    const tools = await toolsWith({}, { ...TOOL_LIMITS, repositories: 2 });
    // One that is refused does not count, and neither does asking twice.
    for (const name of ['acme/undeclared', 'acme/a', 'acme/a', 'acme/b'])
      await readApi(tools, name);
    assert.match(await readApi(tools, 'acme/c'), /the limit of 2 repositories was reached/);
    assert.match(await readApi(tools, 'acme/a'), /total_cents/);
    assert.match(await tools.run('list_files', '{}'), /not be downloaded/);
  });
  assert.equal(seen.github.filter(p => /acme\/[abc]\/tarball/.test(p)).length, 2);
});

test('a repository fewer people can see than the caller is not offered (specs/001 V4)', async () => {
  // All given to the App, so only the visibility rule stops them.
  const at = visibility => ({ files: CONTRACT, visibility });
  const repos = {
    'acme/public': at('public'),
    'acme/internal': at('internal'),
    'acme/private': at('private'),
    'acme/unknown': at(undefined),
  };
  const offered = async caller => {
    const { result } = await withWorld({ repos, installed: Object.keys(repos) }, () =>
      findRepositories({ caller, app: APP }),
    );
    // Not even its name is told.
    assert.deepEqual(result.refused, []);
    return result.available.map(r => r.name.split('/')[1]);
  };
  assert.deepEqual(await offered(PUBLIC_CALLER), ['public']);
  assert.deepEqual(await offered({ full_name: OWN }), ['public']);
  assert.deepEqual(await offered({ ...PRIVATE_CALLER, visibility: 'internal' }), [
    'public',
    'internal',
  ]);
  assert.deepEqual(await offered(PRIVATE_CALLER), ['public', 'internal', 'private', 'unknown']);
});

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const APP = { id: '42', privateKey: privateKey.export({ type: 'pkcs1', format: 'pem' }) };

const PRIVATE_WORLD = {
  repos: {
    'acme/vault': { files: CONTRACT, visibility: 'private', needs: 'app-token-vault' },
  },
  installed: ['acme/vault'],
  owners: ['other', 'Acme'],
};

test('a public caller never uses the App, nor learns that a repository is private (specs/001 V5)', async () => {
  const { result, seen } = await withWorld(PRIVATE_WORLD, () =>
    findRepositories({
      caller: PUBLIC_CALLER,
      app: APP,
      only: ['acme/vault', 'acme/no-such'],
    }),
  );
  assert.deepEqual(result.available, []);
  assert.deepEqual([...new Set(result.refused.map(r => r.why))], ['it cannot be read']);
  assert.equal(result.note, '');
  assert.deepEqual(seen.github, ['/users/acme/repos']);
});

test('the App’s tokens list repositories, or read one, and nothing else (specs/001 V11)', async () => {
  const { result, seen } = await withWorld(PRIVATE_WORLD, async () =>
    readApi(await toolsWith({ app: APP }), 'acme/vault'),
  );
  assert.match(result, /The field is named total_cents/);
  assert.deepEqual(
    seen.mints.map(m => m.body),
    [
      { permissions: { metadata: 'read' } },
      { repositories: ['vault'], permissions: { contents: 'read', metadata: 'read' } },
    ],
  );
  // The App is on two accounts; only this owner's is used.
  assert.deepEqual([...new Set(seen.mints.map(m => m.id))], [1]);
  const [head, claims, signature] = seen.mints[0].jwt.split('.');
  assert.ok(
    verify(
      'RSA-SHA256',
      Buffer.from(`${head}.${claims}`),
      publicKey,
      Buffer.from(signature, 'base64url'),
    ),
  );
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, '42');
});

test('with no App, or one that fails, only public repositories are read, and the summary says so (specs/001 V15)', async () => {
  const world = {
    ...PRIVATE_WORLD,
    repos: { ...PRIVATE_WORLD.repos, 'acme/contract': publicRepo() },
  };
  for (const [options, owners, why] of [
    [{}, ['acme'], 'no GitHub App was given'],
    [{ app: { id: '42', privateKey: 'not a key' } }, ['acme'], 'the GitHub App could not be used'],
    [{ app: APP }, ['other'], 'the GitHub App could not be used'],
  ]) {
    const { result } = await withWorld({ ...world, owners }, () =>
      findRepositories({ caller: PRIVATE_CALLER, ...options }),
    );
    assert.deepEqual(
      result.available.map(r => r.name),
      ['acme/contract'],
    );
    assert.equal(result.note, `only public ones could be read, since ${why}`);
    assert.equal(
      renderContext({ note: result.note }),
      `Other repositories: only public ones could be read, since ${why}.`,
    );
  }
});

test('a failure to list repositories does not fail the review (specs/001 V15)', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('', { status: 500 });
  try {
    const { available, note } = await findRepositories({ caller: PUBLIC_CALLER });
    assert.deepEqual(available, []);
    assert.equal(note, 'GitHub failed to list the public ones');
  } finally {
    globalThis.fetch = original;
  }
});
