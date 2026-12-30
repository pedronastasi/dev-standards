// What the tests of several modules share: an invented GitHub and model, and invented data.

import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { openRepository } from './archive.ts';
import { patchText } from './diff.ts';
import { parsePrivatePaths } from './private-paths.ts';
import { findRepositories } from './repositories.ts';
import { renderSummary } from './summary.ts';
import { createTools } from './tools.ts';

export const finding = (severity, problem, extra = {}) => ({
  severity,
  file: 'a.ts',
  line: 3,
  problem,
  fix: 'Do X.',
  ...extra,
});

export const summaryOf = (findings, readAt) =>
  renderSummary({ findings, verdict: 'v', sha: 'abcdef0123', model: 'm', readAt });

// The material a finding may quote: an invented spec and one changed file.
export const SPEC = 'specs/012-signed-links.md';

export const sources = new Map([
  [SPEC, '## The signature\n\nThe token is sha256(key + id + expires),   in that order.'],
  [
    'src/sign.ts',
    patchText(
      '@@ -1,2 +1,3 @@\n const a = 1;\n+const token = hash(`${key}${id}${expires}`);\n-const old = 2;',
    ),
  ],
]);

export const CLAUDE_MD = [
  '## Conventions',
  '| Key          | Value                          |',
  '| ------------ | ------------------------------ |',
  '| Specs        | `docs/specs/`                  |',
  '| Constitution | `docs/specs/000-constitution.md` |',
  '| ADRs         | `docs/decisions`               |',
  '| Example spec | none                           |',
].join('\n');

export const PRIVATE = parsePrivatePaths('config/\nevals/ , docs/x.md\n# a note\n**/*.secret.json');

// specs/001-the-reviewer-explores-code.md § Verification
/** One tar entry, as `git archive` writes it. */
export function tarEntry(name, body = '', type = '0') {
  const bytes = Buffer.from(body);
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(bytes.length.toString(8).padStart(11, '0'), 124);
  header.write(type, 156);
  return Buffer.concat([header, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]);
}

export const archive = (files, extra = []) =>
  gzipSync(
    Buffer.concat([
      tarEntry('pax_global_header', '52 comment=0000\n', 'g'),
      ...Object.entries(files).map(([path, body]) => tarEntry(`wrap/${path}`, body)),
      ...extra,
      Buffer.alloc(1024),
    ]),
  );

export const json = (value, status = 200) => new Response(JSON.stringify(value), { status });

/**
 * Runs fn against a fake GitHub and a fake model. `repos` maps owner/name to
 * { files, visibility, needs, now }, where `needs` is the token that can read it
 * and `now` what its own record says instead of the lists; `installed` are the
 * repositories given to the App, which is on the accounts in `owners`;
 * `turns` are the model's messages in order, or functions giving a Response.
 */
export async function withWorld({ repos = {}, turns = [], installed = [], owners = ['acme'] }, fn) {
  const record = (name, now) => ({
    full_name: name,
    default_branch: 'main',
    description: repos[name].description ?? null,
    pushed_at: repos[name].pushed,
    ...(repos[name].visibility
      ? { private: repos[name].visibility !== 'public', visibility: repos[name].visibility }
      : {}),
    ...now,
  });
  const seen = { github: [], model: [], mints: [] };
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const { hostname, pathname, searchParams } = new URL(url);
    const page = (Number(searchParams.get('page')) || 1) - 1;
    const auth = init.headers?.Authorization?.replace('Bearer ', '');
    if (hostname === 'model.test') {
      seen.model.push(JSON.parse(init.body));
      const turn = turns[seen.model.length - 1];
      if (!turn) throw new Error('the model was asked too often');
      return typeof turn === 'function' ? turn(init) : json({ choices: [{ message: turn }] });
    }
    assert.equal(hostname, 'api.github.com');
    seen.github.push(pathname);
    const records = names => names.slice(page * 100, (page + 1) * 100).map(n => record(n));
    if (pathname === '/app/installations')
      return json(owners.map((login, id) => ({ id, account: { login } })));
    const mint = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(pathname);
    if (mint) {
      const body = JSON.parse(init.body);
      seen.mints.push({ jwt: auth, id: Number(mint[1]), body });
      return json({ token: `app-token-${body.repositories?.join() ?? 'list'}` });
    }
    if (pathname === '/installation/repositories') {
      assert.equal(auth, 'app-token-list');
      return json({ repositories: records(installed) });
    }
    if (/^\/(users|orgs)\/[^/]+\/repos$/.test(pathname))
      return json(records(Object.keys(repos).filter(n => repos[n].visibility === 'public')));
    const [, name, rest] = /^\/repos\/([^/]+\/[^/]+)(.*)$/.exec(pathname);
    const repo = repos[name];
    if (!repo || (repo.needs && repo.needs !== auth)) return new Response('', { status: 404 });
    if (rest === '') return json(record(name, repo.now));
    if (rest === '/git/ref/heads/main') return json({ object: { sha: 'b'.repeat(40) } });
    if (rest.startsWith('/tarball/'))
      return repo.broken ? repo.broken() : new Response(archive(repo.files, repo.extra));
    const path = decodeURIComponent(rest.replace('/contents/', ''));
    return path in repo.files
      ? json({ type: 'file', content: Buffer.from(repo.files[path]).toString('base64') })
      : new Response('', { status: 404 });
  };
  try {
    return { result: await fn(seen), seen };
  } finally {
    globalThis.fetch = original;
  }
}

export const OWN = 'acme/shop';

export const openOwn = (hidden = () => false, signal) =>
  openRepository({ name: OWN, sha: 'a'.repeat(40), hidden, own: true, signal });

export const asks = (...calls) => ({
  content: null,
  reasoning_content: 'Thinking.',
  tool_calls: calls,
});

export const says = value => ({ content: JSON.stringify(value) });

export const SHOP = {
  'src/price.ts': 'export function priceOf(id) {\n  return table[id];\n}\n',
  'src/cart.ts': "import { priceOf } from './price';\nexport const total = priceOf(1) + 1;\n",
  'secret/plan.md': 'priceOf the invented hidden plan\n',
  'pnpm-lock.yaml': 'priceOf\n',
};

export const PRIVATE_CALLER = { full_name: OWN, private: true, visibility: 'private' };

export const DECLARES = '.github/deepseek-private-paths';

export const CONTRACT = {
  [DECLARES]: '# invented\nvault/\n',
  'api.md': 'The field is named total_cents.\n',
  'vault/keys.md': 'total_cents in an invented vault\n',
};

/** Tools for acme/shop with whatever other repositories it finds. */
export async function toolsWith(options, limits) {
  const others = await findRepositories({ caller: PRIVATE_CALLER, ...options });
  return createTools(openOwn(), { others, ...(limits ? { limits } : {}) });
}

export const publicRepo = (files = CONTRACT, extra = {}) => ({
  files,
  visibility: 'public',
  ...extra,
});
