import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_LAYOUT,
  adrsOf,
  extractCitations,
  layoutFrom,
  resolveCitation,
} from './citations.ts';
import { CLAUDE_MD } from '../shared/test-helpers.mjs';

test('extractCitations collects spec and ADR paths, capped and deduplicated', () => {
  const text =
    'specs/010-release-workflow.md and deploy/specs/004-prices-live-in-the-catalog.md, docs/adr/0001-x.md and specs/010-release-workflow.md again.';
  assert.deepEqual(extractCitations(text), [
    'specs/010-release-workflow.md',
    'deploy/specs/004-prices-live-in-the-catalog.md',
    'docs/adr/0001-x.md',
  ]);
  assert.deepEqual(extractCitations(text, 1), ['specs/010-release-workflow.md']);
});

test('resolveCitation returns the path unchanged when it has an extension', async () => {
  const dirCache = new Map();
  const result = await resolveCitation('specs/022-bunny-video-links.md', 'o/r', 'main', dirCache);
  assert.equal(result, 'specs/022-bunny-video-links.md');
  assert.equal(dirCache.size, 0); // no directory listing needed
});

test('resolveCitation resolves a bare number to the matching file', async () => {
  const dirCache = new Map();
  dirCache.set('specs', [
    'specs/000-constitution.md',
    'specs/021-campus-login.md',
    'specs/022-bunny-video-links.md',
    'specs/README.md',
  ]);
  const result = await resolveCitation('specs/022', 'o/r', 'main', dirCache);
  assert.equal(result, 'specs/022-bunny-video-links.md');
});

test('resolveCitation returns the original when no match is found', async () => {
  const dirCache = new Map();
  dirCache.set('specs', ['specs/000-constitution.md']);
  const result = await resolveCitation('specs/099', 'o/r', 'main', dirCache);
  assert.equal(result, 'specs/099');
});

test('resolveCitation resolves deploy/specs and docs/adr paths too', async () => {
  const dirCache = new Map();
  dirCache.set('deploy/specs', ['deploy/specs/004-prices.md']);
  dirCache.set('docs/adr', ['docs/adr/0001-drizzle.md', 'docs/adr/0002-zod.md']);
  assert.equal(
    await resolveCitation('deploy/specs/004', 'o/r', 'main', dirCache),
    'deploy/specs/004-prices.md',
  );
  assert.equal(
    await resolveCitation('docs/adr/0002', 'o/r', 'main', dirCache),
    'docs/adr/0002-zod.md',
  );
});

test('layoutFrom puts the Conventions table folders before the defaults', () => {
  const layout = layoutFrom(CLAUDE_MD);
  assert.deepEqual(layout.specs, ['docs/specs/', 'specs/', 'deploy/specs/']);
  assert.deepEqual(layout.adrs, ['docs/decisions/', 'docs/adr/', 'adr/']);
  assert.equal(layout.constitutions[0], 'docs/specs/000-constitution.md');
  assert.deepEqual(layoutFrom(''), DEFAULT_LAYOUT);
  assert.deepEqual(layoutFrom('| Specs | `none` |').specs, DEFAULT_LAYOUT.specs);
});

test('extractCitations reads the layout folders, and not a shorter folder inside a longer path', () => {
  const layout = layoutFrom(CLAUDE_MD);
  assert.deepEqual(
    extractCitations('See docs/specs/012 and docs/decisions/0003-x.md.', 8, layout),
    ['docs/specs/012', 'docs/decisions/0003-x.md'],
  );
  assert.deepEqual(extractCitations('deploy/specs/004-a.md'), ['deploy/specs/004-a.md']);
  assert.deepEqual(extractCitations('docs/adr/0001-x.md'), ['docs/adr/0001-x.md']);
});

test('extractCitations drops a trailing dash, as in "specs/022-… § Verification"', () => {
  assert.deepEqual(extractCitations('`specs/022-… § Verification`'), ['specs/022']);
});

test('adrsOf reads the adr list in a spec frontmatter', () => {
  assert.deepEqual(adrsOf('---\nstatus: implemented\nadr: [0001, 0007]\n---\n# 012'), [
    '0001',
    '0007',
  ]);
  assert.deepEqual(adrsOf('---\nadr: []\n---\n'), []);
  assert.deepEqual(adrsOf('# No frontmatter\nadr: [0001]'), []);
});
