#!/usr/bin/env node
// Before-and-after screenshots of a frontend change, for its pull request.
// `capture` serves the base commit and the working tree side by side and takes
// the same shots of both; `publish` puts the images on a branch of their own
// and prints the Markdown for the PR body. See skills/screenshots/SKILL.md.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const IMAGES_BRANCH = 'pr-screenshots';
const PLAYWRIGHT = 'playwright-core@1.66.0';
const SERVER_MS = 60_000;
const SHOT_MS = 30_000;

const USAGE = `Usage:
  screenshots.mjs capture --shots <file> --out <dir> --serve "<command with {port}>"
                          [--bootstrap "<command>"] [--base origin/main] [--root .]
  screenshots.mjs publish --out <dir> --repo <owner/repo> --branch <PR branch>`;

export class UsageError extends Error {}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const needs = {
    capture: ['shots', 'out', 'serve'],
    publish: ['out', 'repo', 'branch'],
  }[command];
  if (!needs) throw new UsageError(USAGE);
  const options = { command, root: '.', base: 'origin/main' };
  const known = [...needs, 'bootstrap', 'base', 'root'];
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i].replace(/^--/, '');
    if (!rest[i].startsWith('--') || !known.includes(name))
      throw new UsageError(`Unknown argument ${rest[i]}\n${USAGE}`);
    if (rest[i + 1] === undefined) throw new UsageError(`--${name} needs a value\n${USAGE}`);
    options[name] = rest[i + 1];
  }
  for (const name of needs)
    if (!options[name]) throw new UsageError(`--${name} is missing\n${USAGE}`);
  if (command === 'capture' && !options.serve.includes('{port}'))
    throw new UsageError('--serve must hold {port}: two servers run at once');
  return options;
}

const STEPS = ['click', 'fill', 'press', 'waitFor'];

// A list of shots, checked before anything is started. `viewport` is
// "375x667"; `only: "after"` is for a state the base cannot show.
export function readShots(list) {
  if (!Array.isArray(list) || list.length === 0)
    throw new UsageError('The shots file must hold a list of shots');
  const names = new Set();
  return list.map((shot, index) => {
    const at = `Shot ${index + 1}`;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(shot.name ?? ''))
      throw new UsageError(`${at}: "name" must be lower-case-with-dashes`);
    if (names.has(shot.name)) throw new UsageError(`${at}: "${shot.name}" is used twice`);
    names.add(shot.name);
    if (!shot.title) throw new UsageError(`${at}: "title" is missing`);
    if (!shot.path?.startsWith('/') || shot.path.startsWith('//'))
      throw new UsageError(`${at}: "path" must start with one /`);
    const size = /^(\d+)x(\d+)$/.exec(shot.viewport ?? '');
    if (!size) throw new UsageError(`${at}: "viewport" must be like 375x667`);
    if (shot.only !== undefined && shot.only !== 'after')
      throw new UsageError(`${at}: "only" can be "after" and nothing else`);
    const steps = shot.steps ?? [];
    for (const step of steps) {
      const keys = Object.keys(step);
      if (keys.length !== 1 || !STEPS.includes(keys[0]))
        throw new UsageError(
          `${at}: a step is one of ${STEPS.join(', ')}, got ${JSON.stringify(step)}`,
        );
    }
    return {
      ...shot,
      steps,
      fullPage: shot.fullPage ?? true,
      width: Number(size[1]),
      height: Number(size[2]),
    };
  });
}

export const imageName = (shot, side) => `${shot.name}-${side}.png`;

// The same picture on both sides says nothing about the change, so it is
// reported and left out of the table.
export const isUnchanged = (before, after) => before != null && Buffer.compare(before, after) === 0;

const escape = text =>
  text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/\|/g, '&#124;');

// Wide pages share the PR's width; a phone keeps about its own size.
const shownWidth = width => Math.min(width, 440);

export function renderMarkdown(shots, urlOf) {
  return shots
    .map(shot => {
      const image = side =>
        `<img src="${urlOf(imageName(shot, side))}" width="${shownWidth(shot.width)}" alt="${escape(`${shot.title}, ${side}`)}">`;
      const before = shot.only === 'after' ? '_Not there before_' : image('before');
      return [
        `**${shot.title}** (${shot.width} px)`,
        '',
        '| Before | After |',
        '| ------ | ----- |',
        `| ${before} | ${image('after')} |`,
      ].join('\n');
    })
    .join('\n\n');
}

// --- capture ----------------------------------------------------------------

// Ports free on IPv4 and IPv6 alike (`localhost` may be either), all held
// until every one is chosen, so the two servers never get the same one.
export async function freePorts(count, open = createServer) {
  const held = [];
  try {
    while (held.length < count)
      held.push(
        await new Promise((done, fail) => {
          const server = open();
          server.once('error', fail);
          // No host: every address, both families where the system has both.
          server.listen(0, () => done(server));
        }),
      );
    return held.map(server => server.address().port);
  } finally {
    await Promise.all(held.map(server => new Promise(done => server.close(done))));
  }
}

const wait = ms => new Promise(done => setTimeout(done, ms));

// The command runs in its own process group, so stopping it stops what it
// started (pnpm starts vite) and nothing else.
async function serve(command, cwd, port) {
  const child = spawn(command.replaceAll('{port}', String(port)), {
    cwd,
    shell: true,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const keep = data => (output = (output + data).slice(-2000));
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // It had already stopped.
    }
  };
  const url = `http://localhost:${port}`;
  const end = Date.now() + SERVER_MS;
  while (Date.now() < end) {
    if (child.exitCode !== null) break;
    try {
      // Answered, and still running: a server that died on a taken port
      // leaves the answer to whatever else listens there.
      if ((await fetch(url)).ok) {
        await wait(500);
        if (child.exitCode === null) return { url, stop };
      }
    } catch {
      // Not listening yet.
    }
    await wait(250);
  }
  stop();
  throw new Error(`The server in ${cwd} did not answer at ${url}:\n${output}`);
}

// The repository's own Playwright, or the one npx put on PATH; without either
// this script runs itself again under npx, so no repository has to depend on it.
function findPlaywright(root) {
  const places = [
    resolve(root, 'package.json'),
    ...(process.env.PATH ?? '')
      .split(delimiter)
      .filter(place => place.endsWith(join('node_modules', '.bin')))
      .map(place => join(dirname(place), 'package.json')),
  ];
  for (const place of places)
    for (const name of ['playwright-core', 'playwright'])
      try {
        return createRequire(place)(name);
      } catch {
        // Not there: the next place.
      }
  return null;
}

async function launch(chromium) {
  const failures = [];
  for (const options of [{}, { channel: 'chrome' }, { channel: 'chromium' }])
    try {
      return await chromium.launch(options);
    } catch (error) {
      failures.push(error.message.split('\n')[0]);
    }
  throw new Error(
    `No browser to take the shots with. Install one with "npx ${PLAYWRIGHT} install chromium".\n${failures.join('\n')}`,
  );
}

// An error page is no picture of the change: the shot fails, as a missing
// selector does. A page only the branch has is marked `only: "after"`.
export function checkAnswer(response, path) {
  const status = response?.status() ?? 0;
  if (status >= 400)
    throw new Error(
      `${path} answered ${status}; if only the branch has it, mark the shot only: "after"`,
    );
}

async function runStep(page, step) {
  const [[action, value]] = Object.entries(step);
  if (action === 'click') await page.locator(value).click();
  if (action === 'fill') await page.locator(value[0]).fill(value[1]);
  if (action === 'press') await page.keyboard.press(value);
  if (action === 'waitFor') await page.locator(value).first().waitFor();
}

async function shoot(browser, url, shot, file) {
  // A context of its own: no storage or login left from the shot before.
  const context = await browser.newContext({
    viewport: { width: shot.width, height: shot.height },
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(SHOT_MS);
    const settle = async () => {
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      await page.waitForTimeout(300);
    };
    checkAnswer(await page.goto(url + shot.path), shot.path);
    await settle();
    for (const step of shot.steps) await runStep(page, step);
    if (shot.steps.length > 0) await settle();
    await page.screenshot({
      path: file,
      fullPage: shot.fullPage,
      animations: 'disabled',
    });
  } finally {
    await context.close();
  }
}

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

async function capture(options) {
  const root = git(options.root, 'rev-parse', '--show-toplevel');
  const shots = readShots(JSON.parse(readFileSync(options.shots, 'utf8')));
  const playwright = findPlaywright(root);
  if (!playwright) return runUnderNpx();

  const out = resolve(options.out);
  mkdirSync(out, { recursive: true });
  // Where the branch left the base, so that work merged since does not show
  // up as a change of this one.
  const base = git(root, 'merge-base', options.base, 'HEAD');
  const holder = mkdtempSync(join(tmpdir(), 'screenshots-'));
  const before = join(holder, 'before');
  const servers = [];
  let browser;
  let cleaned = false;
  const cleanUp = () => {
    if (cleaned) return;
    cleaned = true;
    for (const server of servers) server.stop();
    spawnSync('git', ['-C', root, 'worktree', 'remove', '--force', before]);
    rmSync(holder, { recursive: true, force: true });
  };
  const interrupted = () => {
    cleanUp();
    process.exit(130);
  };
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);

  try {
    git(root, 'worktree', 'add', '--detach', before, base);
    if (options.bootstrap)
      execFileSync(options.bootstrap, {
        cwd: before,
        shell: true,
        stdio: ['ignore', 'ignore', 'inherit'],
      });
    const ports = await freePorts(2);
    servers.push(await serve(options.serve, before, ports[0]));
    servers.push(await serve(options.serve, root, ports[1]));
    browser = await launch(playwright.chromium);

    const failed = [];
    const changed = [];
    const take = async (shot, side, url) => {
      const file = join(out, imageName(shot, side));
      rmSync(file, { force: true });
      try {
        await shoot(browser, url, shot, file);
      } catch (error) {
        failed.push(`${shot.name} (${side}): ${error.message.split('\n')[0]}`);
      }
      return existsSync(file) ? readFileSync(file) : null;
    };
    for (const shot of shots) {
      const [was, is] = await Promise.all([
        shot.only === 'after' ? null : take(shot, 'before', servers[0].url),
        take(shot, 'after', servers[1].url),
      ]);
      if (!is || (!was && shot.only !== 'after')) continue;
      if (isUnchanged(was, is)) console.log(`= ${shot.name}: the same before and after, left out`);
      else {
        changed.push(shot);
        console.log(`✓ ${shot.name}`);
      }
    }
    writeFileSync(join(out, 'shots.json'), JSON.stringify(changed, null, 2));
    for (const failure of failed) console.error(`✗ ${failure}`);
    console.log(`${changed.length} of ${shots.length} shots in ${out}`);
    return failed.length > 0 ? 1 : 0;
  } finally {
    await browser?.close();
    cleanUp();
  }
}

function runUnderNpx() {
  if (process.env.SCREENSHOTS_UNDER_NPX) throw new Error(`npx did not provide ${PLAYWRIGHT}`);
  const { status } = spawnSync(
    'npx',
    [
      '--yes',
      '--package',
      PLAYWRIGHT,
      '--',
      process.execPath,
      fileURLToPath(import.meta.url),
      ...process.argv.slice(2),
    ],
    {
      stdio: 'inherit',
      env: { ...process.env, SCREENSHOTS_UNDER_NPX: '1' },
    },
  );
  return status ?? 1;
}

// --- publish ----------------------------------------------------------------

const ghApi = (path, { method = 'GET', body } = {}) =>
  JSON.parse(
    execFileSync('gh', ['api', path, '--method', method, ...(body ? ['--input', '-'] : [])], {
      encoding: 'utf8',
      input: body && JSON.stringify(body),
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
    }),
  );

const isNotFound = error => /HTTP 404/.test(String(error.stderr));
// Another agent published between reading the branch and moving it.
const isRace = error =>
  /HTTP 422/.test(String(error.stderr)) &&
  /fast forward|already exists/i.test(`${error.stderr}${error.stdout}`);

// One commit with the images, on a branch that shares no history with the code
// and is never merged. The links name that commit, so a later set of shots
// does not change the ones a reviewer already saw.
export function publish({ repo, branch, files, api = ghApi }) {
  const folder = branch.replace(/[^\w.-]+/g, '-');
  const tree = files.map(({ name, content }) => ({
    path: `${folder}/${name}`,
    mode: '100644',
    type: 'blob',
    sha: api(`repos/${repo}/git/blobs`, {
      method: 'POST',
      body: { content: content.toString('base64'), encoding: 'base64' },
    }).sha,
  }));
  for (let attempt = 1; ; attempt += 1) {
    let head = null;
    try {
      head = api(`repos/${repo}/git/ref/heads/${IMAGES_BRANCH}`).object.sha;
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    const base = head && api(`repos/${repo}/git/commits/${head}`).tree.sha;
    const { sha: treeSha } = api(`repos/${repo}/git/trees`, {
      method: 'POST',
      body: { tree, ...(base ? { base_tree: base } : {}) },
    });
    const { sha } = api(`repos/${repo}/git/commits`, {
      method: 'POST',
      body: {
        message: `docs: screenshots of ${branch}`,
        tree: treeSha,
        parents: head ? [head] : [],
      },
    });
    try {
      if (head)
        api(`repos/${repo}/git/refs/heads/${IMAGES_BRANCH}`, {
          method: 'PATCH',
          body: { sha, force: false },
        });
      else
        api(`repos/${repo}/git/refs`, {
          method: 'POST',
          body: { ref: `refs/heads/${IMAGES_BRANCH}`, sha },
        });
    } catch (error) {
      if (attempt < 4 && isRace(error)) continue;
      throw error;
    }
    return name => `https://github.com/${repo}/blob/${sha}/${folder}/${name}?raw=true`;
  }
}

function runPublish({ out, repo, branch }) {
  const shots = JSON.parse(readFileSync(join(out, 'shots.json'), 'utf8'));
  if (shots.length === 0) throw new Error('No shot changed: there is nothing to publish');
  const files = shots.flatMap(shot =>
    (shot.only === 'after' ? ['after'] : ['before', 'after']).map(side => {
      const name = imageName(shot, side);
      return { name, content: readFileSync(join(out, name)) };
    }),
  );
  const urlOf = publish({ repo, branch, files });
  const file = join(out, 'screenshots.md');
  writeFileSync(file, `${renderMarkdown(shots, urlOf)}\n`);
  console.log(`${files.length} images published; the Markdown is in ${file}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  try {
    const options = parseArgs(process.argv.slice(2));
    process.exitCode = options.command === 'capture' ? await capture(options) : runPublish(options);
  } catch (error) {
    console.error(error.stderr ? String(error.stderr) : error.message);
    process.exitCode = error instanceof UsageError ? 2 : 1;
  }
