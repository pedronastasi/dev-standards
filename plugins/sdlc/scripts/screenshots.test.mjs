// skills/screenshots/SKILL.md: what the script checks, draws and publishes.
// Taking the shots needs a browser and two servers, so no test covers it.
import { createServer } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAnswer,
  freePorts,
  IMAGES_BRANCH,
  isUnchanged,
  parseArgs,
  publish,
  readShots,
  renderMarkdown,
} from './screenshots.mjs';

const aShot = (overrides = {}) => ({
  name: 'home-375',
  title: 'Home',
  path: '/?scenario=first-visit',
  viewport: '375x667',
  ...overrides,
});

test('capture needs its arguments, and a port for each of the two servers', () => {
  const args = ['capture', '--shots', 's.json', '--out', 'o', '--serve'];
  assert.equal(parseArgs([...args, 'dev --port {port}']).base, 'origin/main');
  assert.throws(() => parseArgs([...args, 'dev']), /\{port\}/);
  assert.throws(() => parseArgs(args), /--serve needs a value/);
  assert.throws(() => parseArgs(['capture', '--out', 'o']), /--shots/);
  assert.throws(() => parseArgs(['capture', '--nope', 'x']), /Unknown/);
  assert.throws(() => parseArgs([]), /Usage/);
});

test('shots are checked before anything starts', () => {
  const [shot] = readShots([aShot()]);
  assert.deepEqual([shot.width, shot.height, shot.fullPage, shot.steps], [375, 667, true, []]);
  const refuses = (overrides, message) =>
    assert.throws(() => readShots([aShot(overrides)]), message);
  refuses({ name: '../up' }, /name/);
  refuses({ title: '' }, /title/);
  refuses({ path: 'https://example.test/' }, /path/);
  refuses({ path: '//example.test/' }, /path/);
  refuses({ viewport: 'phone' }, /viewport/);
  refuses({ only: 'before' }, /only/);
  refuses({ steps: [{ hover: 'a' }] }, /step/);
  refuses({ steps: [{ click: 'a', press: 'Enter' }] }, /step/);
  assert.throws(() => readShots([aShot(), aShot()]), /twice/);
  assert.throws(() => readShots([]), /list/);
});

test('a page that answers an error fails its shot', () => {
  const answer = status => ({ status: () => status });
  assert.throws(() => checkAnswer(answer(404), '/new'), /404.*only: "after"/);
  assert.throws(() => checkAnswer(answer(500), '/'), /500/);
  checkAnswer(answer(200), '/');
  checkAnswer(answer(304), '/');
  // Playwright answers null for a change of hash alone.
  checkAnswer(null, '/#top');
});

test('the ports are different, and all held until both are chosen', async () => {
  let open = 0;
  let most = 0;
  const counting = () => {
    const server = createServer();
    server.once('listening', () => (most = Math.max(most, (open += 1))));
    server.once('close', () => (open -= 1));
    return server;
  };
  const ports = await freePorts(2, counting);
  assert.equal(new Set(ports).size, 2);
  assert.equal(most, 2);
  assert.equal(open, 0);
});

test('only two identical pictures count as unchanged', () => {
  assert.equal(isUnchanged(Buffer.from('a'), Buffer.from('a')), true);
  assert.equal(isUnchanged(Buffer.from('a'), Buffer.from('b')), false);
  assert.equal(isUnchanged(null, Buffer.from('b')), false);
});

test('the Markdown pairs the images and says when there was no before', () => {
  const shots = readShots([
    aShot({ title: 'Home | "first" visit' }),
    aShot({ name: 'new-1440', viewport: '1440x900', only: 'after' }),
  ]);
  const text = renderMarkdown(shots, name => `https://img.test/${name}`);
  assert.match(text, /home-375-before\.png" width="375"/);
  assert.match(text, /alt="Home &#124; &quot;first&quot; visit, after"/);
  assert.match(text, /_Not there before_ \| <img .*new-1440-after\.png/);
  assert.doesNotMatch(text, /new-1440-before/);
  assert.match(text, /width="440"/);
});

// GitHub's Git API, as far as `publish` uses it.
const fakeGithub = ({ head = null, races = 0 } = {}) => {
  const calls = [];
  const fail = (status, message) =>
    Object.assign(new Error('gh'), {
      stderr: `gh: ${message} (HTTP ${status})`,
      stdout: '',
    });
  let made = 0;
  const api = (path, { method = 'GET', body } = {}) => {
    calls.push({ path, method, body });
    if (path.includes('/git/ref/heads/')) {
      if (!head) throw fail(404, 'Not Found');
      return { object: { sha: head } };
    }
    if (/\/git\/commits\/\w+$/.test(path)) return { tree: { sha: 'oldtree' } };
    if (/\/git\/refs/.test(path) && races > 0) {
      races -= 1;
      head = 'theirs';
      throw fail(422, 'Update is not a fast forward');
    }
    return { sha: `sha${(made += 1)}` };
  };
  return { api, calls };
};
const files = [{ name: 'home-375-after.png', content: Buffer.from('png') }];
const publishTo = api => publish({ repo: 'o/r', branch: 'fix/some-page', files, api });

test('the first images make a branch without history or code', () => {
  const { api, calls } = fakeGithub();
  const urlOf = publishTo(api);

  const commit = calls.find(call => call.path.endsWith('/git/commits'));
  assert.deepEqual(commit.body.parents, []);
  const tree = calls.find(call => call.path.endsWith('/git/trees'));
  assert.equal('base_tree' in tree.body, false);
  assert.equal(tree.body.tree[0].path, 'fix-some-page/home-375-after.png');
  const last = calls.at(-1);
  assert.equal(last.body.ref, `refs/heads/${IMAGES_BRANCH}`);
  assert.equal(
    urlOf('home-375-after.png'),
    `https://github.com/o/r/blob/${last.body.sha}/fix-some-page/home-375-after.png?raw=true`,
  );
});

test('later images keep the earlier ones and never force the branch', () => {
  const { api, calls } = fakeGithub({ head: 'old' });
  publishTo(api);

  const tree = calls.find(call => call.path.endsWith('/git/trees'));
  assert.equal(tree.body.base_tree, 'oldtree');
  const last = calls.at(-1);
  assert.equal(last.method, 'PATCH');
  assert.equal(last.body.force, false);
});

test('a branch moved by another agent is read again', () => {
  const { api, calls } = fakeGithub({ head: 'old', races: 1 });
  publishTo(api);

  const commits = calls.filter(call => call.path.endsWith('/git/commits'));
  assert.deepEqual(
    commits.map(call => call.body.parents),
    [['old'], ['theirs']],
  );
});

test('it gives up after four tries', () => {
  const { api, calls } = fakeGithub({ head: 'old', races: 9 });
  assert.throws(() => publishTo(api), /gh/);
  assert.equal(calls.filter(call => call.method === 'PATCH').length, 4);
});
