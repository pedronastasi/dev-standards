// What the workflows run is pinned, and the jobs two of them share stay the same.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
