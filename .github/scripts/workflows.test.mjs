// What the workflows run is pinned, and the jobs two of them share stay the same.
// specs/003-the-reviewer-reads-issues.md § Verification
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const DIR = new URL('../workflows/', import.meta.url);
const read = name => readFileSync(new URL(name, DIR), 'utf8');
// Comments show callers how to write a `uses:` line; nothing runs them.
const code = name => read(name).replace(/^\s*#.*$/gm, '');
const workflows = readdirSync(DIR).filter(name => name.endsWith('.yml'));

/** Each `found` match in the workflows whose first group does not match `pinned`. */
function unpinned(found, pinned) {
  return workflows.flatMap(name =>
    [...code(name).matchAll(found)]
      .map(match => match[1])
      .filter(value => !pinned.test(value))
      .map(value => `${name}: ${value}`),
  );
}

/** The workflow's jobs, by name, as text. */
function jobs(name) {
  const text = read(name);
  const parts = text.slice(text.indexOf('\njobs:\n') + 7).split(/^ {2}([\w-]+):\n/m);
  const found = {};
  for (let i = 1; i < parts.length; i += 2) found[parts[i]] = parts[i + 1].trimEnd();
  return found;
}

test('actions and reusable workflows are pinned to a commit', () => {
  assert.deepEqual(unpinned(/^\s*(?:- )?uses:\s*(\S+)/gm, /^\.\/|@[0-9a-f]{40}$/), []);
});

test('containers are pinned to a digest', () => {
  assert.deepEqual(unpinned(/^\s*(?:container|image):\s*(\S+)/gm, /@sha256:[0-9a-f]{64}$/), []);
});

test('npx packages are pinned to a version', () => {
  assert.deepEqual(
    unpinned(/\bnpx\s+(?:--yes\s+)?(?:--package[ =])?(\S+)/g, /@\d+\.\d+\.\d+$/),
    [],
  );
});

test('downloads are checked against a checksum', () => {
  for (const name of workflows) {
    const steps = code(name).split(/^ +- /m);
    for (const step of steps.filter(text => /\bcurl\b/.test(text))) {
      assert.match(step, /sha256sum --check/, `${name}: ${step.split('\n')[0]}`);
    }
  }
});

test('node-ci.yml and python-ci.yml share every job but verify', () => {
  const node = jobs('node-ci.yml');
  const python = jobs('python-ci.yml');
  assert.deepEqual(Object.keys(python), Object.keys(node));
  assert.ok(Object.keys(node).length > 1);
  delete node.verify;
  delete python.verify;
  node.codeql = node.codeql.replace('languages: javascript-typescript', 'languages: python');
  assert.deepEqual(python, node);
});

test('ci.yml installs the same gitleaks as the reusable workflows', () => {
  const install = name =>
    jobs(name).secrets.match(/- name: Install gitleaks\n[\s\S]*?(?=\n {6}- )/);
  assert.ok(install('ci.yml'));
  assert.equal(install('ci.yml')[0], install('node-ci.yml')[0]);
});

// A caller's pin covers the reviewer only if both come from one commit (C3,
// docs/adr/0008).
test('the DeepSeek workflow runs the reviewer of its own commit', () => {
  const steps = code('deepseek-review.yml')
    .split(/^ {4}steps:\n/m)[1]
    .split(/^ {6}- /m)
    .slice(1);
  const [guard, checkout, , review, ...rest] = steps;
  assert.deepEqual(rest, []);
  assert.match(guard, /REPOSITORY: \$\{\{ job\.workflow_repository \}\}/);
  assert.match(guard, /SHA: \$\{\{ job\.workflow_sha \}\}/);
  assert.match(checkout, /^uses: actions\/checkout@/);
  assert.match(checkout, /repository: \$\{\{ job\.workflow_repository \}\}/);
  assert.match(checkout, /ref: \$\{\{ job\.workflow_sha \}\}/);
  const script = review.match(/run: node (\S+)\n/)[1];
  assert.ok(existsSync(new URL(`../../${script}`, import.meta.url)), script);
});

test('the DeepSeek workflow stops when GitHub gives no commit to run', () => {
  const guard = code('deepseek-review.yml')
    .match(/run: \|\n([\s\S]*?)\n {6}- uses/)[1]
    .replace(/^ {10}/gm, '');
  const status = (REPOSITORY, SHA) =>
    spawnSync('bash', ['-e', '-c', guard], { env: { ...process.env, REPOSITORY, SHA } }).status;
  const sha = 'a'.repeat(40);
  assert.equal(status('owner/name', sha), 0);
  assert.equal(status('owner/name', ''), 1);
  assert.equal(status('', sha), 1);
  assert.equal(status('owner/name', 'main'), 1);
});

// GitHub does not start a called workflow that asks for more than its caller grants.
test('the DeepSeek workflow and its callers have issues: read (specs/003 V11)', () => {
  const template = '../../plugins/sdlc/skills/adopt/templates/workflows/deepseek.yml';
  for (const name of ['deepseek-review.yml', 'deepseek.yml', template]) {
    const [, granted] = code(name).match(/^ {4}permissions: \{(.*)\}$/m);
    assert.deepEqual(
      granted.split(',').map(entry => entry.trim()),
      ['contents: read', 'issues: read', 'pull-requests: write', 'checks: write'],
      name,
    );
  }
});

test('read-issues is off by default, and reaches the reviewer (specs/003 V1)', () => {
  const workflow = code('deepseek-review.yml');
  assert.match(workflow, /\n {6}read-issues:\n[\s\S]*?type: boolean\n {8}default: false\n/);
  assert.match(workflow, /\n {10}READ_ISSUES: \$\{\{ inputs\.read-issues \}\}\n/);
});

test('read-pull-requests is off by default, and reaches the reviewer (specs/004 V1)', () => {
  const workflow = code('deepseek-review.yml');
  assert.match(workflow, /\n {6}read-pull-requests:\n[\s\S]*?type: boolean\n {8}default: false\n/);
  assert.match(workflow, /\n {10}READ_PULL_REQUESTS: \$\{\{ inputs\.read-pull-requests \}\}\n/);
});

test('the Renovate preset reads a standards-ref with its version', () => {
  const preset = JSON.parse(readFileSync(new URL('../../default.json', import.meta.url), 'utf8'));
  const [manager] = preset.customManagers;
  const read = line => new RegExp(manager.matchStrings[0]).exec(line)?.groups;
  const sha = 'a'.repeat(40);

  assert.deepEqual(
    { ...read(`      standards-ref: ${sha} # v0.12.1`) },
    { currentDigest: sha, currentValue: 'v0.12.1' },
  );
  // Without a release there is nothing to compare, so Renovate leaves it alone.
  assert.equal(read(`      standards-ref: ${sha}`), undefined);
  assert.equal(read(`      standards-ref: ${sha} # main`), undefined);
});
