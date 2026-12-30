// specs/001-the-reviewer-explores-code.md § Verification

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declaredPrivatePaths, isPrivate, parsePrivatePaths } from './private-paths.ts';
import { parseRepositories } from '../github/repositories.ts';
import { PRIVATE } from '../shared/test-helpers.mjs';

test('parsePrivatePaths reads lines or commas, skipping blanks and notes', () => {
  assert.deepEqual(PRIVATE, ['config/', 'evals/', 'docs/x.md', '**/*.secret.json']);
  assert.deepEqual(parsePrivatePaths(''), []);
  assert.deepEqual(parsePrivatePaths(undefined), []);
});

test('isPrivate matches a folder, a file and a glob, and nothing near them', () => {
  for (const path of [
    'config/prompt.md',
    'evals/rossy/cases.jsonl',
    'docs/x.md',
    'a/b/k.secret.json',
  ])
    assert.ok(isPrivate(path, PRIVATE), path);
  for (const path of ['configx/a.json', 'src/config/a.ts', 'docs/x.md.bak', 'k.secret.json.txt'])
    assert.ok(!isPrivate(path, PRIVATE), path);
  assert.ok(isPrivate('config', ['config']) && isPrivate('config/a', ['config']));
  assert.ok(isPrivate('top.secret.json', ['*.secret.json']));
  assert.ok(!isPrivate('a/top.secret.json', ['*.secret.json']));
  // `**/` is zero or more folders, so it matches at the root too.
  assert.ok(isPrivate('k.secret.json', PRIVATE));
  assert.ok(isPrivate('config/a.json', ['config/**/*.json']));
  assert.ok(isPrivate('config/x/y/a.json', ['config/**/*.json']));
  assert.ok(!isPrivate('k.secret.json.txt', ['**/*.secret.json']));
  assert.ok(isPrivate('anything/at/all', ['**']));
  assert.ok(!isPrivate('config/prompt.md', []));
});

test('declaredPrivatePaths and parseRepositories read a list with notes (specs/001 V4)', () => {
  assert.deepEqual(declaredPrivatePaths('# nothing private\n'), []);
  assert.deepEqual(declaredPrivatePaths('/config/\n./a.md\n**/*.key'), [
    'config/',
    'a.md',
    '**/*.key',
  ]);
  for (const text of ['', ' \n', undefined, 'a?.md', '[ab].md', '{a,b}.md'])
    assert.equal(declaredPrivatePaths(text), undefined);
  assert.deepEqual(parseRepositories('acme/a\n# note\nacme/b, acme/a'), {
    off: false,
    only: ['acme/a', 'acme/b'],
  });
  assert.deepEqual(parseRepositories(''), { off: false, only: undefined });
  for (const text of ['none', 'None', 'acme/a\nnone', '# nothing'])
    assert.deepEqual(parseRepositories(text), { off: true, only: undefined });
});
