// docs/spec-metadata.md § Verification: the checks spec-index --check performs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  check,
  listOf,
  loadRepository,
  parseArgs,
  parseFrontmatter,
  renderIndex,
} from './spec-index.mjs';

const CONSTITUTION = `---
status: standing
---

# 000 — Constitution

## C1. No private data in version control

## C2. Tests assert against specs
`;

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'spec-index-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

function run(files, extra = []) {
  const options = parseArgs(['--root', fixture(files), ...extra]);
  const repository = loadRepository(options);
  return { options, repository, problems: check(repository, options) };
}

function withIndex(files, extra = []) {
  const { options, repository } = run(files, extra);
  const specsDir = options.specs;
  return { ...files, [`${specsDir}/README.md`]: renderIndex(repository, options) };
}

const clean = {
  'specs/000-constitution.md': CONSTITUTION,
  'specs/001-export.md':
    '---\nstatus: implemented\nimplemented: 2026-12-01\nconstitution: [C2]\nadr: [0001]\n---\n\n# 001 — Export\n',
  'specs/002-import.md': '---\nstatus: specified\n---\n\n# 002 — Import\n',
  'docs/adr/0001-csv-over-json.md':
    '# ADR-0001 — CSV over JSON\n\n**Status:** accepted · **Date:** 2026-12-01\n',
  'test/export.test.ts': '// specs/001-export.md § Verification\n',
};

test('a consistent repository passes', () => {
  assert.deepEqual(run(withIndex(clean)).problems, []);
});

test('the frontmatter parser reads values and strips comments', () => {
  const meta = parseFrontmatter('---\nstatus: implemented # live\nadr: [0001, 0002]\n---\n# T\n');
  assert.equal(meta.status, 'implemented');
  assert.deepEqual(listOf(meta, 'adr'), ['0001', '0002']);
  assert.equal(parseFrontmatter('# no frontmatter\n'), null);
});

test('implemented without a citing test fails', () => {
  const files = withIndex({ ...clean, 'test/export.test.ts': '// nothing here\n' });
  assert.match(run(files).problems.join('\n'), /001-export\.md: implemented, but no file/);
});

test('a test under .github cites the spec, and a hidden tooling folder does not', () => {
  const uncited = { ...clean, 'test/export.test.ts': '// nothing here\n' };
  const github = withIndex(
    {
      ...uncited,
      '.github/scripts/export.test.mjs': '// specs/001-export.md\n',
    },
    ['--tests', '.'],
  );
  assert.deepEqual(run(github, ['--tests', '.']).problems, []);

  const tooling = withIndex(
    {
      ...uncited,
      '.claude/worktrees/w/test/export.test.ts': '// specs/001-export.md\n',
    },
    ['--tests', '.'],
  );
  assert.match(
    run(tooling, ['--tests', '.']).problems.join('\n'),
    /001-export\.md: implemented, but no file/,
  );
});

test('an unrecognised key fails', () => {
  const files = withIndex({
    ...clean,
    'specs/002-import.md': '---\nstatus: specified\nowner: someone\n---\n\n# 002 — Import\n',
  });
  assert.match(run(files).problems.join('\n'), /unrecognised key `owner`/);
});

test('an unknown status, and a missing implemented date, fail', () => {
  const files = withIndex({
    ...clean,
    'specs/002-import.md': '---\nstatus: partial\n---\n\n# 002 — Import\n',
  });
  assert.match(run(files).problems.join('\n'), /status `partial` is not one of/);
  const undated = withIndex({
    ...clean,
    'specs/001-export.md': '---\nstatus: implemented\n---\n\n# 001 — Export\n',
  });
  assert.match(run(undated).problems.join('\n'), /`implemented` date must be present/);
});

test('standing is reserved for the constitution', () => {
  const files = withIndex({
    ...clean,
    'specs/002-import.md': '---\nstatus: standing\n---\n\n# 002 — Import\n',
  });
  assert.match(run(files).problems.join('\n'), /reserved for 000-constitution\.md/);
});

test('superseded_by must name a spec that exists', () => {
  const files = withIndex({
    ...clean,
    'specs/002-import.md': '---\nstatus: superseded\nsuperseded_by: 009\n---\n\n# 002 — Import\n',
  });
  assert.match(run(files).problems.join('\n'), /superseded_by 009 names no spec/);
});

test('unknown clauses and missing or superseded ADRs fail', () => {
  const files = withIndex({
    ...clean,
    'specs/002-import.md':
      '---\nstatus: specified\nconstitution: [C99]\nadr: [0002]\n---\n\n# 002 — Import\n',
  });
  const problems = run(files).problems.join('\n');
  assert.match(problems, /cites C99/);
  assert.match(problems, /ADR 0002, which does not exist/);
  const superseded = withIndex({
    ...clean,
    'docs/adr/0001-csv-over-json.md':
      '# ADR-0001 — X\n\n**Status:** superseded by ADR-0002 · **Date:** 2026-12-01\n',
  });
  assert.match(run(superseded).problems.join('\n'), /ADR 0001, which is superseded/);
});

test('a stale or hand-edited index fails', () => {
  assert.match(run(clean).problems.join('\n'), /README\.md is stale/);
  const files = withIndex(clean);
  files['specs/README.md'] += 'edited by hand\n';
  assert.match(run(files).problems.join('\n'), /README\.md is stale/);
});

test('a misnamed spec file fails', () => {
  const files = withIndex({ ...clean, 'specs/notes.md': '# Notes\n' });
  assert.match(run(files).problems.join('\n'), /notes\.md: not named NNN-kebab-case\.md/);
});

test('two specs with the same number fail', () => {
  const files = withIndex({
    ...clean,
    'specs/002-gateway.md': '---\nstatus: specified\n---\n\n# 002 — Gateway\n',
  });
  assert.match(
    run(files).problems.join('\n'),
    /002 is the number of 2 specs: 002-gateway\.md, 002-import\.md/,
  );
});

test('directories and the citation pattern are configurable', () => {
  const moved = {
    'docs/specs/000-constitution.md': CONSTITUTION,
    'docs/specs/001-export.md':
      '---\nstatus: implemented\nimplemented: 2026-12-01\n---\n\n# 001 — Export\n',
    'test/feature.test.ts': '// Spec 001 (docs/specs, 001-export.md)\n',
  };
  const extra = ['--specs', 'docs/specs', '--cite', 'Spec (\\d{3})'];
  const files = withIndex(moved, extra);
  assert.deepEqual(run(files, extra).problems, []);
});

test('a fixture that mentions a spec is not evidence for it', () => {
  const files = withIndex({
    ...clean,
    'test/export.test.ts': '// nothing here\n',
    'test/fixtures/example/index.js': '// specs/001-export.md\n',
  });
  assert.match(run(files).problems.join('\n'), /001-export\.md: implemented, but no file/);
});

test('the index links ADRs relative to the specs directory', () => {
  const { options, repository } = run(clean);
  assert.match(
    renderIndex(repository, options),
    /^\[0001\]: \.\.\/docs\/adr\/0001-csv-over-json\.md$/m,
  );
});

test('a repository without specs passes and writes nothing to check', () => {
  assert.deepEqual(run({ 'README.md': '# x\n' }).problems, []);
});
