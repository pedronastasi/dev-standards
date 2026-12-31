import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ISSUE_CHARS } from './issues.ts';
import { BUDGETS, DIFF_CHARS, FILE_CHARS, gatherRepoContext } from './context.ts';
import { MAX_OUTPUT_TOKENS } from '../model/requests.ts';
import { withholdPrivate } from './private-paths.ts';
import { systemPrompt } from '../model/prompts.ts';
import { earlierReview } from '../report/replies.ts';
import { review } from '../review.ts';
import { CLAUDE_MD, says } from '../shared/test-helpers.mjs';

/** Runs fn with fetch answering GitHub's contents API from an invented repository. */
async function withRepo(contents, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = decodeURIComponent(
      new URL(url).pathname.replace(/^\/repos\/o\/r\/contents\//, ''),
    );
    const inDir = Object.keys(contents).filter(p => p.startsWith(`${path}/`));
    if (!(path in contents) && inDir.length)
      return new Response(JSON.stringify(inDir.map(p => ({ type: 'file', path: p }))));
    if (!(path in contents)) return new Response('', { status: 404 });
    return new Response(
      JSON.stringify({ type: 'file', content: Buffer.from(contents[path]).toString('base64') }),
    );
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test('gatherRepoContext reads a changed file whose name has # in it', async () => {
  const repo = { 'src/a#b.ts': 'export const x = 1;' };
  const context = await withRepo(repo, () =>
    gatherRepoContext(
      'o/r',
      'sha',
      { title: 'T', body: '' },
      {
        files: [{ filename: 'src/a#b.ts', status: 'added' }],
      },
    ),
  );
  assert.equal(context.changed, 1);
  assert.equal(context.sources.get('src/a#b.ts'), repo['src/a#b.ts']);
});

test('gatherRepoContext finds specs from the PR, the changed files and spec frontmatter', async () => {
  const repo = {
    'CLAUDE.md': CLAUDE_MD,
    'docs/specs/000-constitution.md': 'C1. No secrets.',
    'docs/specs/012-signed-links.md': '---\nadr: [0002]\n---\n# 012',
    'docs/specs/013-changed.md': '# 013',
    'docs/specs/README.md': 'index',
    'docs/decisions/0002-hashing.md': '# 0002',
    'src/sign.ts': '// docs/specs/012-signed-links.md § Verification\nexport const sign = 1;',
    'pnpm-lock.yaml': 'lock',
    'logo.png': 'PNG\u0000binary',
  };
  const files = [
    { filename: 'src/sign.ts', status: 'modified' },
    { filename: 'docs/specs/013-changed.md', status: 'added' },
    { filename: 'docs/specs/README.md', status: 'modified' },
    { filename: 'pnpm-lock.yaml', status: 'modified' },
    { filename: 'logo.png', status: 'added' },
    { filename: 'src/gone.ts', status: 'removed' },
  ];
  const context = await withRepo(repo, () =>
    gatherRepoContext('o/r', 'sha', { title: 'T', body: 'Also docs/specs/099.' }, { files }),
  );
  assert.deepEqual(context.read, [
    'CLAUDE.md',
    'docs/specs/000-constitution.md',
    'docs/specs/013-changed.md',
    'docs/specs/012-signed-links.md',
    'docs/decisions/0002-hashing.md',
  ]);
  assert.equal(context.changed, 1);
  assert.deepEqual(context.notFound, ['docs/specs/099']);
  assert.match(context.text, /<file path="src\/sign\.ts" changed="true">/);
  assert.doesNotMatch(context.text, /pnpm-lock|logo\.png|README|gone\.ts/);
  assert.equal(context.sources.get('src/sign.ts'), repo['src/sign.ts']);
});

test('everything a review may read fits the context beside the longest answer', () => {
  const contextTokens = 1_000_000;
  // Code and prose run at 3 to 4 characters a token, dense data at fewer.
  const charsPerToken = 2;
  // GitHub allows 65,536 characters in a description and in a comment.
  const description = 65_536;
  const earlierReview = 65_536;
  const replies = 20_000;
  const read =
    DIFF_CHARS +
    ISSUE_CHARS +
    BUDGETS.rules +
    BUDGETS.specs +
    BUDGETS.code +
    description +
    earlierReview +
    replies +
    systemPrompt(8).length;
  assert.ok(read / charsPerToken + MAX_OUTPUT_TOKENS < contextTokens);
  assert.ok(FILE_CHARS <= BUDGETS.code);
});

test('gatherRepoContext budgets each layer, so long code cannot crowd out a spec', async () => {
  const repo = {
    'CLAUDE.md': 'rules',
    'specs/012-a.md': 's'.repeat(30),
    'specs/013-b.md': 't'.repeat(30),
    'specs/014-c.md': 'u'.repeat(30),
    'src/big.ts': 'x'.repeat(500),
    'src/small.ts': 'y',
  };
  const files = [
    { filename: 'src/big.ts', status: 'modified' },
    { filename: 'src/small.ts', status: 'modified' },
  ];
  const context = await withRepo(repo, () =>
    gatherRepoContext(
      'o/r',
      'sha',
      { title: 'T', body: 'specs/012, specs/013 and specs/014' },
      { files, budgets: { rules: 100, specs: 45, code: 200 }, perFile: 150 },
    ),
  );
  assert.deepEqual(context.read, ['CLAUDE.md', 'specs/012-a.md']);
  assert.deepEqual(context.cut, ['specs/013-b.md', 'src/big.ts']);
  assert.deepEqual(context.left, ['specs/014-c.md']);
  assert.equal(context.changed, 1);
  assert.equal(context.sources.get('src/big.ts').length, 150);
  assert.equal(context.sources.get('src/small.ts'), 'y');
});

test('gatherRepoContext leaves out citations past the cap, and says so', async () => {
  const repo = { 'specs/001-a.md': 'a', 'specs/002-b.md': 'b' };
  const context = await withRepo(repo, () =>
    gatherRepoContext('o/r', 'sha', { title: 'specs/001 specs/002', body: '' }, { maxCited: 1 }),
  );
  assert.deepEqual(context.read, ['specs/001-a.md']);
  assert.deepEqual(context.left, ['specs/002-b.md']);
});

test('gatherRepoContext reads no private file, changed or cited', async () => {
  const repo = {
    'CLAUDE.md': 'rules',
    'config/prompt.md': 'Tenant sales playbook',
    'config/specs/001-x.md': 'Private spec',
    'src/a.ts': '// config/specs/001-x.md\nexport const a = 1;',
  };
  const files = withholdPrivate(
    [
      { filename: 'config/prompt.md', status: 'modified' },
      { filename: 'src/a.ts', status: 'modified' },
    ],
    ['config/'],
  );
  const context = await withRepo(repo, () =>
    gatherRepoContext(
      'o/r',
      'sha',
      { title: 'T', body: 'See config/specs/001-x.md' },
      { files, privatePaths: ['config/'] },
    ),
  );
  assert.doesNotMatch(context.text, /Tenant sales playbook|Private spec/);
  assert.equal(context.changed, 1);
  assert.deepEqual(context.read, ['CLAUDE.md']);
});

test('a citation in code is followed only when its file exists, and never reported missing', async () => {
  const repo = {
    'specs/012-real.md': '# 012',
    'src/a.test.ts': '// specs/012-real.md\n// fixtures: specs/099-invented.md and specs/098\n',
  };
  const context = await withRepo(repo, () =>
    gatherRepoContext(
      'o/r',
      'sha',
      { title: 'T', body: 'specs/097' },
      {
        files: [{ filename: 'src/a.test.ts', status: 'modified' }],
      },
    ),
  );
  assert.deepEqual(context.read, ['specs/012-real.md']);
  // Only the PR's own citation counts as missing.
  assert.deepEqual(context.notFound, ['specs/097']);
});

test('a file renamed out of a private path is not read, as a changed spec or a citation', async () => {
  const repo = { 'specs/050-moved.md': 'Tenant sales playbook, moved' };
  const files = withholdPrivate(
    [{ filename: 'specs/050-moved.md', previous_filename: 'config/prompt.md', status: 'renamed' }],
    ['config/'],
  );
  const context = await withRepo(repo, () =>
    gatherRepoContext(
      'o/r',
      'sha',
      { title: 'T', body: 'Moves it to specs/050-moved.md, see specs/050' },
      { files, privatePaths: ['config/'] },
    ),
  );
  assert.doesNotMatch(context.text, /Tenant sales playbook/);
  assert.deepEqual(context.read, []);
  assert.deepEqual(context.notFound, []);
});

test('a private CLAUDE.md or constitution is never sent, though its table still gives the folders', async () => {
  const repo = {
    'CLAUDE.md': `Private rules\n${CLAUDE_MD}`,
    'docs/specs/000-constitution.md': 'Private constitution',
    'docs/specs/012-a.md': '# 012',
  };
  const context = await withRepo(repo, () =>
    gatherRepoContext(
      'o/r',
      'sha',
      { title: 'T', body: 'docs/specs/012' },
      { privatePaths: ['CLAUDE.md', 'docs/specs/000-constitution.md'] },
    ),
  );
  assert.doesNotMatch(context.text, /Private rules|Private constitution/);
  assert.deepEqual(context.read, ['docs/specs/012-a.md']);
});
