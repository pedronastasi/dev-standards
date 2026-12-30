import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceSources, hunkRanges, joinPatches, onChangedLine, patchText } from './diff.ts';
import { hasEvidence } from '../report/findings.ts';
import { withholdPrivate } from './private-paths.ts';
import { review } from '../review.ts';
import { PRIVATE, SPEC, says, sources } from '../shared/test-helpers.mjs';

test('joinPatches cuts a large diff and says so', () => {
  const files = [{ filename: 'a.ts', patch: '@@ x' }, { filename: 'b.png' }];
  const whole = joinPatches(files, 1000);
  assert.equal(whole.truncated, false);
  assert.match(whole.diff, /\+\+\+ b\.png\n\(no textual diff/);
  assert.deepEqual(joinPatches(files, 10), { diff: whole.diff.slice(0, 10), truncated: true });
});

test('hunkRanges and onChangedLine locate a line inside a changed hunk', () => {
  const files = [{ filename: 'a.ts', patch: '@@ -1,2 +5,3 @@\n x\n+y\n+z' }, { filename: 'b.ts' }];
  const ranges = hunkRanges(files);
  assert.ok(onChangedLine(ranges, 'a.ts', 5));
  assert.ok(onChangedLine(ranges, 'a.ts', 7));
  assert.ok(!onChangedLine(ranges, 'a.ts', 8));
  assert.ok(!onChangedLine(ranges, 'b.ts', 1));
  assert.ok(!onChangedLine(ranges, 'a.ts', 0));
  assert.ok(!onChangedLine(ranges, '', 5));
});

test('patchText keeps the code of a patch without its markers', () => {
  assert.equal(
    patchText('@@ -1,2 +1,2 @@\n keep\n+added\n-removed\n\\ No newline at end of file'),
    'keep\nadded\nremoved',
  );
});

test('evidenceSources keeps only the part of a patch the model was sent', () => {
  const files = [
    { filename: 'a.ts', patch: '@@ -1 +1,2 @@\n+seen line\n+unseen line' },
    { filename: 'b.ts', patch: '@@ -1 +1 @@\n+never sent' },
  ];
  const { diff } = joinPatches(files, 45);
  assert.match(diff, /seen line/);
  assert.doesNotMatch(diff, /unseen/);
  const sources = evidenceSources(new Map(), files, 45);
  assert.ok(hasEvidence({ source: 'a.ts', quote: 'seen line' }, sources));
  assert.ok(!hasEvidence({ source: 'a.ts', quote: 'unseen line' }, sources));
  assert.ok(!sources.has('b.ts'));
});

test('evidenceSources keeps both texts of a file that is context and changed', () => {
  const context = new Map([[SPEC, 'The whole spec as the model read it.']]);
  const files = [{ filename: SPEC, patch: '@@ -1 +1 @@\n+A new line in the spec.' }];
  const sources = evidenceSources(context, files, 10_000);
  assert.ok(hasEvidence({ source: SPEC, quote: 'The whole spec as the model read it.' }, sources));
  assert.ok(hasEvidence({ source: SPEC, quote: 'A new line in the spec.' }, sources));
});

test('a private file is listed by name only: no patch in the diff, none as evidence', () => {
  const files = withholdPrivate(
    [
      { filename: 'config/prompt.md', patch: '@@ -1 +1 @@\n+Tenant sales playbook' },
      { filename: 'src/a.ts', patch: '@@ -1 +1 @@\n+export const a = 1;' },
      { filename: 'moved.md', previous_filename: 'config/old.md', patch: '@@ -1 +1 @@\n+Old' },
    ],
    PRIVATE,
  );
  const { diff } = joinPatches(files, 10_000);
  assert.match(diff, /\+\+\+ config\/prompt\.md\n\(private: its content is withheld from review\)/);
  assert.doesNotMatch(diff, /Tenant sales playbook|\+Old/);
  assert.match(diff, /export const a = 1/);
  const sources = evidenceSources(new Map(), files, 10_000);
  assert.deepEqual([...sources.keys()], ['src/a.ts']);
  assert.ok(!hunkRanges(files).get('config/prompt.md').length);
});
