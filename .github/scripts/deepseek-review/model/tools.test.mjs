// specs/001-the-reviewer-explores-code.md § Verification

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hiddenPaths, withholdPrivate } from '../material/private-paths.ts';
import { createTools, maxToolCalls } from './tools.ts';
import {
  DECLARES,
  OWN,
  SHOP,
  openOwn,
  publicRepo,
  tarEntry,
  toolsWith,
  withWorld,
} from '../shared/test-helpers.mjs';

/** What each tool answers about a private path, in one repository. */
async function askAbout(tools, repository, folder, file, query) {
  const run = (name, args) => tools.run(name, JSON.stringify({ ...args, repository }));
  return {
    read: await run('read_file', { path: file }),
    absent: await run('read_file', { path: 'no/such.md' }),
    search: await run('search_text', { query }),
    root: await run('list_files', {}),
    folder: await run('list_files', { path: folder }),
  };
}

test('no tool reads, finds or lists a private path of the pull request’s repository (specs/001 V3)', async () => {
  const files = { ...SHOP, 'moved.md': 'priceOf a plan that was private\n' };
  const changed = withholdPrivate(
    [{ filename: 'moved.md', previous_filename: 'secret/old.md' }],
    ['secret/'],
  );
  await withWorld({ repos: { [OWN]: { files } } }, async () => {
    const tools = createTools(openOwn(hiddenPaths(changed, ['secret/'])));
    const got = await askAbout(tools, undefined, 'secret', 'secret/plan.md', 'priceOf');
    assert.match(got.read, /^The file secret\/plan\.md is not available/);
    assert.equal(
      got.read.split('\n')[0].replace('secret/plan.md', 'no/such.md'),
      got.absent.split('\n')[0],
    );
    assert.match(got.search, /src\/cart\.ts/);
    assert.match(got.root, /^src\/$/m);
    assert.match(got.folder, /is not available/);
    for (const text of [got.search, got.root]) assert.doesNotMatch(text, /secret|plan|moved/);
    assert.ok(![...tools.material.keys()].some(p => /secret|moved/.test(p)));
  });
});

test('no tool reads, finds or lists what another repository declares private (specs/001 V3)', async () => {
  await withWorld({ repos: { 'acme/contract': publicRepo() } }, async () => {
    const tools = await toolsWith();
    const got = await askAbout(tools, 'acme/contract', 'vault', 'vault/keys.md', 'total_cents');
    assert.match(got.read, /is not available/);
    assert.match(got.folder, /is not available/);
    assert.match(got.search, /^In acme\/contract:\napi\.md:1: /);
    for (const text of [got.search, got.root])
      assert.doesNotMatch(text, /vault|deepseek-private-paths/);
    const declares = JSON.stringify({ path: DECLARES, repository: 'acme/contract' });
    assert.match(await tools.run('read_file', declares), /is not available/);
  });
});

test('maxToolCalls: 0 turns tools off, unset or invalid means the default (specs/001 V6)', () => {
  assert.deepEqual(['0', '-1', '7', '', undefined, 'x'].map(maxToolCalls), [0, 0, 7, 40, 40, 40]);
});

test('bad arguments, symlinks and .git are refused (specs/001 V8)', async () => {
  const extra = [
    tarEntry('wrap/link', '', '2'),
    tarEntry('wrap/.git/config', 'invented'),
    tarEntry('wrap/../up.md', 'invented'),
  ];
  await withWorld({ repos: { [OWN]: { files: SHOP, extra } } }, async () => {
    const tools = createTools(openOwn());
    for (const path of ['../x', 'src/../secret', '/etc/passwd', '/', '.git/config', 'a\\b', 'a//b'])
      assert.match(await tools.run('read_file', JSON.stringify({ path })), /^path must be/, path);
    for (const args of ['{', '[]', 'null', '{"path":7}', '{"path":"src/cart.ts","start_line":0}'])
      assert.match(await tools.run('read_file', args), / must be |not JSON/, args);
    for (const query of ['', 'x', 'a\nb', 'y'.repeat(201), 5])
      assert.match(await tools.run('search_text', JSON.stringify({ query })), /^query must/);
    assert.match(await tools.run('read_file', '{"path":"link"}'), /is not available/);
    assert.match(await tools.run('constructor', '{}'), /^There is no such tool/);
    assert.match(await tools.run('write_file', '{}'), /^There is no such tool/);
    assert.doesNotMatch(await tools.run('list_files', '{}'), /link|\.git|up\.md/);
    assert.equal(tools.material.size, 0);
  });
});
