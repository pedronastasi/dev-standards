import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MARKER,
  MAX_OUTPUT_TOKENS,
  BUDGETS,
  DIFF_CHARS,
  FILE_CHARS,
  CHECK_NAME,
  BLOCKING,
  DEFAULT_LAYOUT,
  adrsOf,
  ask,
  askForReview,
  collectReplies,
  encodePath,
  evidenceSources,
  extractCitations,
  findPrevious,
  gatherRepoContext,
  hasEvidence,
  hunkRanges,
  isPrivate,
  isBlocking,
  joinPatches,
  layoutFrom,
  onChangedLine,
  parsePrivatePaths,
  parseReview,
  patchText,
  renderContext,
  renderInline,
  renderSummary,
  resolveCitation,
  systemPrompt,
  userPrompt,
  withholdPrivate,
} from './deepseek-review.mjs';

const finding = (severity, problem, extra = {}) => ({
  severity,
  file: 'a.ts',
  line: 3,
  problem,
  fix: 'Do X.',
  ...extra,
});

test('isBlocking knows the blocking severities and nothing else', () => {
  for (const s of ['critical', 'high', 'blocking', 'blocker']) assert.ok(isBlocking(s));
  for (const s of ['medium', 'low', 'non-blocking', 'nit', '']) assert.ok(!isBlocking(s));
  assert.ok(BLOCKING.has('critical'));
});

test('parseReview reads JSON wrapped in a code fence and normalises severity', () => {
  const text =
    '```json\n{"findings":[{"severity":"critical","file":"a.ts","line":3,"problem":"Breaks.","fix":"Fix."}],"verdict":"Fix first."}\n```';
  const { findings, verdict } = parseReview(text, 5);
  assert.deepEqual(findings, [
    {
      severity: 'critical',
      blocking: true,
      file: 'a.ts',
      line: 3,
      problem: 'Breaks.',
      fix: 'Fix.',
    },
  ]);
  assert.equal(verdict, 'Fix first.');
});

test('parseReview keeps at most the limit, blocking first', () => {
  const findings = [
    finding('medium', 'n1'),
    finding('high', 'b1'),
    finding('low', 'n2'),
    finding('critical', 'b2'),
  ];
  const parsed = parseReview(JSON.stringify({ findings, verdict: 'v' }), 3);
  assert.deepEqual(
    parsed.findings.map(f => f.problem),
    ['b1', 'b2', 'n1'],
  );
});

test('parseReview defaults a missing severity to non-blocking', () => {
  const parsed = parseReview(JSON.stringify({ findings: [finding(undefined, 'Real.')] }), 5);
  assert.equal(parsed.findings[0].blocking, false);
  assert.equal(parsed.findings[0].severity, 'medium');
});

test('parseReview drops findings without a problem and bad line numbers', () => {
  const findings = [finding('high', ''), { severity: 'High', problem: 'Real.', line: 'x' }];
  const parsed = parseReview(JSON.stringify({ findings }), 5);
  assert.deepEqual(parsed.findings, [
    { severity: 'high', blocking: true, file: '', line: undefined, problem: 'Real.', fix: '' },
  ]);
});

test('parseReview fails loudly on an answer that is not JSON', () => {
  assert.throws(() => parseReview('Looks good to me!', 5), /JSON/);
});

test('renderSummary says so in one line when nothing is found', () => {
  const body = renderSummary({ findings: [], verdict: 'Fine.', sha: 'abcdef0123', model: 'm' });
  assert.ok(body.startsWith(MARKER));
  assert.match(body, /No issues found\./);
  assert.doesNotMatch(body, /Verdict/);
});

test('renderSummary separates blocking from non-blocking and names the severities', () => {
  const body = renderSummary({
    findings: [
      {
        severity: 'critical',
        blocking: true,
        file: 'a.ts',
        line: 3,
        problem: 'Leaks.',
        fix: 'Redact.',
      },
      { severity: 'low', blocking: false, file: 'b.ts', line: 9, problem: 'Nit.', fix: '' },
    ],
    verdict: 'Fix the leak.',
    sha: 'abcdef0123',
    model: 'deepseek-v4-pro',
  });
  assert.match(body, /`abcdef0` · deepseek-v4-pro/);
  assert.match(body, /### Blocking \(1\)/);
  assert.match(body, /- \*\*critical\*\* `a\.ts:3`: Leaks\. Fix: Redact\./);
  assert.match(body, /### Non-blocking/);
  assert.match(body, /- \*\*low\*\* `b\.ts:9`: Nit\./);
  assert.match(body, /\*\*Verdict:\*\* Fix the leak\./);
  assert.match(body, /fail the `DeepSeek Review` check/);
});

test('renderInline is a marker plus a one-line finding', () => {
  const body = renderInline({ severity: 'high', problem: 'Races.', fix: 'Lock it.' });
  assert.ok(body.startsWith(MARKER));
  assert.match(body, /\*\*high\*\* — Races\. Fix: Lock it\./);
});

test('findPrevious takes the last bot comment with the marker, not a person quoting it', () => {
  const comments = [
    { id: 1, user: { type: 'Bot' }, body: `${MARKER} old` },
    { id: 2, user: { type: 'User' }, body: `quoting ${MARKER}` },
    { id: 3, user: { type: 'Bot' }, body: `${MARKER} newer` },
    { id: 4, user: { type: 'Bot' }, body: 'another bot' },
  ];
  assert.equal(findPrevious(comments).id, 3);
  assert.equal(findPrevious([]), undefined);
});

test('collectReplies keeps people after the earlier review, oldest first', () => {
  const items = [
    { user: { type: 'User', login: 'ann' }, body: 'before', created_at: '2026-01-01T00:00:00Z' },
    {
      user: { type: 'User', login: 'bob' },
      body: 'second',
      created_at: '2026-01-03T00:00:00Z',
      path: 'a.ts',
      line: 3,
    },
    { user: { type: 'Bot', login: 'bot' }, body: 'noise', created_at: '2026-01-04T00:00:00Z' },
    { user: { type: 'User', login: 'ann' }, body: 'first', submitted_at: '2026-01-02T12:00:00Z' },
    { user: { type: 'User', login: 'ann' }, body: '  ', created_at: '2026-01-05T00:00:00Z' },
  ];
  assert.deepEqual(collectReplies(items, '2026-01-02T00:00:00Z'), [
    { author: 'ann', body: 'first' },
    { author: 'bob on a.ts:3', body: 'second' },
  ]);
});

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

test('the prompts carry the limit, the repo context and the replies, each in its own tag', () => {
  assert.match(systemPrompt(4), /At most 4 findings/);
  assert.match(systemPrompt(4), /"critical" and "high" block the merge/);
  const user = userPrompt({
    title: 'T',
    body: '## Why\nBecause',
    repoContext: 'CLAUDE.md text',
    diff: 'D',
    truncated: true,
    previous: 'old review',
    replies: [{ author: 'ann', body: 'answered' }],
  });
  assert.match(user, /<description>\n## Why\nBecause\n<\/description>/);
  assert.match(user, /<repo_context>\nCLAUDE\.md text\n<\/repo_context>/);
  assert.match(user, /<diff truncated="true">\nD\n<\/diff>/);
  assert.match(user, /<earlier_review>\nold review\n<\/earlier_review>/);
  assert.match(user, /<reply author="ann">\nanswered\n<\/reply>/);
  const first = userPrompt({
    title: 'T',
    body: '',
    repoContext: '',
    diff: 'D',
    truncated: false,
    replies: [],
  });
  assert.match(first, /<repo_context>\n\(no repository context found\)/);
  assert.doesNotMatch(first, /earlier_review|<reply/);
});

test('ask reviews at the reasoning effort, and keeps it when it retries without JSON mode', async () => {
  const bodies = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length === 1
      ? new Response('bad request', { status: 400 })
      : new Response(JSON.stringify({ choices: [{ message: { content: '{"findings":[]}' } }] }));
  };
  try {
    const answer = await ask({
      baseUrl: 'https://api.deepseek.com/',
      apiKey: 'key',
      model: 'deepseek-v4-pro',
      reasoningEffort: 'high',
      system: 'system',
      user: 'user',
    });
    assert.equal(answer.text, '{"findings":[]}');
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].reasoning_effort, 'high');
  assert.equal(bodies[0].temperature, 0);
  assert.equal(bodies[0].max_tokens, MAX_OUTPUT_TOKENS);
  assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
  assert.equal(bodies[1].reasoning_effort, 'high');
  assert.ok(!('temperature' in bodies[1]));
  assert.ok(!('max_tokens' in bodies[1]));
  assert.ok(!('response_format' in bodies[1]));
});

test('ask omits reasoning_effort when the caller leaves it empty', async () => {
  const bodies = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }));
  };
  try {
    await ask({
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'key',
      model: 'deepseek-v4-pro',
      reasoningEffort: '',
      system: 'system',
      user: 'user',
    });
  } finally {
    globalThis.fetch = original;
  }
  assert.ok(!('reasoning_effort' in bodies[0]));
});

/** Runs a review against a model giving these choices in turn: what it sent, logged and got. */
async function reviewWith(choices, reasoningEffort = 'high') {
  const bodies = [];
  const logs = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    const usage = {
      completion_tokens: 900,
      completion_tokens_details: { reasoning_tokens: 880 },
    };
    return new Response(JSON.stringify({ choices: [choices[bodies.length - 1]], usage }));
  };
  const request = {
    baseUrl: 'https://api.deepseek.com',
    apiKey: 'key',
    model: 'deepseek-flash',
    reasoningEffort,
    system: 'system',
    user: 'user',
  };
  try {
    const review = await askForReview(
      request,
      text => parseReview(text, 5),
      line => logs.push(line),
    );
    return { review, bodies, logs };
  } catch (error) {
    return { error, bodies, logs };
  } finally {
    globalThis.fetch = original;
  }
}
const choice = (content, finish_reason = 'stop') => ({ message: { content }, finish_reason });
const GOOD = '{"findings":[],"verdict":"Fine."}';

test('askForReview asks once when the answer is a review', async () => {
  const { review, bodies, logs } = await reviewWith([choice(GOOD)]);
  assert.deepEqual(review, { findings: [], verdict: 'Fine.' });
  assert.equal(bodies.length, 1);
  assert.deepEqual(logs, []);
});

test('askForReview asks again, at low effort and without JSON mode, after an unusable answer', async () => {
  for (const bad of [
    choice('     '),
    choice('', 'length'),
    choice(null, 'insufficient_system_resource'),
    choice('{"findings":[{"severity":"high"},{"sev', 'length'),
  ]) {
    const { review, bodies, logs } = await reviewWith([bad, choice(`Here it is:\n${GOOD}`)]);
    assert.deepEqual(review, { findings: [], verdict: 'Fine.', retriedAt: 'low' });
    assert.equal(bodies.length, 2);
    assert.ok('response_format' in bodies[0]);
    assert.ok(!('response_format' in bodies[1]));
    assert.equal(bodies[1].reasoning_effort, 'low');
    assert.equal(bodies[1].max_tokens, MAX_OUTPUT_TOKENS);
    assert.match(logs[0], new RegExp(`^Attempt 1 of 2 .*stop reason ${bad.finish_reason}`));
    assert.match(logs[0], /900 output tokens, 880 of them reasoning/);
  }
});

test('askForReview never raises the effort of a second request', async () => {
  const none = await reviewWith([choice(''), choice(GOOD)], 'none');
  assert.equal(none.bodies[1].reasoning_effort, 'none');
  const unset = await reviewWith([choice(''), choice(GOOD)], '');
  assert.ok(!('reasoning_effort' in unset.bodies[1]));
  assert.equal(unset.review.retriedAt, 'default');
});

test('askForReview fails after two unusable answers, saying why and quoting neither', async () => {
  const { error, bodies, logs } = await reviewWith([
    choice('  '),
    choice('An invented private line', 'length'),
  ]);
  assert.equal(bodies.length, 2);
  assert.match(error.message, /did not answer with JSON \(stop reason length, 24 characters/);
  assert.equal(logs.length, 2);
  assert.doesNotMatch([error.message, ...logs].join('\n'), /invented private/);
});

test('renderSummary says when the review is a second, lighter one', () => {
  const base = { findings: [], verdict: '', sha: 'abcdef0123', model: 'm' };
  assert.match(renderSummary({ ...base, retriedAt: 'low' }), /second one, at `low` reasoning/);
  assert.doesNotMatch(renderSummary(base), /second one/);
});

test('the workflow embeds this exact reviewer', async () => {
  const { readFileSync } = await import('node:fs');
  const { embed, SCRIPT, WORKFLOW } = await import('./embed-review.mjs');
  const workflow = readFileSync(WORKFLOW, 'utf8');
  assert.equal(
    embed(workflow, readFileSync(SCRIPT, 'utf8')),
    workflow,
    'run node .github/scripts/embed-review.mjs',
  );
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

test('the system prompt tells the model not to guess about third-party APIs', () => {
  const prompt = systemPrompt(8);
  assert.match(prompt, /third-party API/);
  assert.match(prompt, /training data is not a reliable source/);
});

// The material a finding may quote: an invented spec and one changed file.
const SPEC = 'specs/012-signed-links.md';
const sources = new Map([
  [SPEC, '## The signature\n\nThe token is sha256(key + id + expires),   in that order.'],
  [
    'src/sign.ts',
    patchText(
      '@@ -1,2 +1,3 @@\n const a = 1;\n+const token = hash(`${key}${id}${expires}`);\n-const old = 2;',
    ),
  ],
]);

test('patchText keeps the code of a patch without its markers', () => {
  assert.equal(
    patchText('@@ -1,2 +1,2 @@\n keep\n+added\n-removed\n\\ No newline at end of file'),
    'keep\nadded\nremoved',
  );
});

test('hasEvidence finds a quote in its source, spaces aside', () => {
  assert.ok(
    hasEvidence({ source: SPEC, quote: 'sha256(key + id + expires), in that order' }, sources),
  );
  assert.ok(
    hasEvidence({ source: 'src/sign.ts', quote: 'hash(`${key}${id}${expires}`)' }, sources),
  );
});

test('hasEvidence refuses outside knowledge, unknown sources, missing and tiny quotes', () => {
  assert.ok(!hasEvidence({ source: 'outside', quote: 'Vendor docs say otherwise.' }, sources));
  assert.ok(!hasEvidence({ source: 'specs/999-x.md', quote: 'sha256(key + id' }, sources));
  assert.ok(!hasEvidence({ source: SPEC, quote: 'sha256(id + key + expires)' }, sources));
  assert.ok(!hasEvidence({ source: SPEC, quote: 'token' }, sources));
  assert.ok(!hasEvidence(undefined, sources));
});

test('parseReview downgrades a blocking finding that rests on outside knowledge', () => {
  // The shape of the false positive on backend-Rossy-Project#126: a vendor's
  // formula recalled from training data, contradicting the cited spec.
  const answer = JSON.stringify({
    findings: [
      {
        severity: 'high',
        file: 'src/sign.ts',
        line: 2,
        problem: 'The vendor requires id + key + expires.',
        fix: 'Swap the order.',
        evidence: { source: 'outside', quote: 'The vendor requires id first.' },
      },
    ],
  });
  const [f] = parseReview(answer, 5, sources).findings;
  assert.equal(f.severity, 'medium');
  assert.equal(f.blocking, false);
  assert.equal(f.downgraded, true);
});

test('parseReview keeps a blocking finding whose quote is in the material', () => {
  const answer = JSON.stringify({
    findings: [
      {
        severity: 'critical',
        file: 'src/sign.ts',
        line: 2,
        problem: 'Breaks the spec.',
        evidence: { source: SPEC, quote: 'The token is sha256(key + id + expires)' },
      },
      { severity: 'low', problem: 'A nit with no evidence.' },
    ],
  });
  const [blocking, nit] = parseReview(answer, 5, sources).findings;
  assert.equal(blocking.blocking, true);
  assert.equal(blocking.source, SPEC);
  assert.ok(!('downgraded' in blocking));
  assert.equal(nit.severity, 'low');
  assert.ok(!('downgraded' in nit));
});

test('renderSummary marks a downgraded finding and names what the review read', () => {
  const body = renderSummary({
    findings: [
      {
        severity: 'medium',
        blocking: false,
        file: 'a.ts',
        problem: 'Guess.',
        fix: '',
        downgraded: true,
      },
    ],
    verdict: 'v',
    sha: 'abcdef0123',
    model: 'm',
    context: {
      read: ['CLAUDE.md'],
      cut: [SPEC],
      left: ['docs/adr/0001-x.md'],
      notFound: ['specs/099'],
    },
  });
  assert.doesNotMatch(body, /### Blocking/);
  assert.match(
    body,
    /Guess\. _\(Downgraded from blocking: its evidence is not in the material reviewed\.\)_/,
  );
  assert.match(
    body,
    /<sub>Read: `CLAUDE\.md`\. Cut to fit: `specs\/012-signed-links\.md`\. Left out to fit: `docs\/adr\/0001-x\.md`\. Cited but not found: `specs\/099`\.<\/sub>/,
  );
  assert.equal(renderContext({}), '');
});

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

const CLAUDE_MD = [
  '## Conventions',
  '| Key          | Value                          |',
  '| ------------ | ------------------------------ |',
  '| Specs        | `docs/specs/`                  |',
  '| Constitution | `docs/specs/000-constitution.md` |',
  '| ADRs         | `docs/decisions`               |',
  '| Example spec | none                           |',
].join('\n');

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

test('encodePath escapes each segment, keeping the slashes', () => {
  assert.equal(encodePath('src/a#b?c d.ts'), 'src/a%23b%3Fc%20d.ts');
});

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

test('adrsOf reads the adr list in a spec frontmatter', () => {
  assert.deepEqual(adrsOf('---\nstatus: implemented\nadr: [0001, 0007]\n---\n# 012'), [
    '0001',
    '0007',
  ]);
  assert.deepEqual(adrsOf('---\nadr: []\n---\n'), []);
  assert.deepEqual(adrsOf('# No frontmatter\nadr: [0001]'), []);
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

test('renderContext counts whole changed files instead of listing them', () => {
  assert.equal(
    renderContext({ read: ['CLAUDE.md'], changed: 3 }),
    'Read: `CLAUDE.md`, and 3 changed files in full.',
  );
  assert.equal(renderContext({ changed: 1 }), 'Read: 1 changed file in full.');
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

const PRIVATE = parsePrivatePaths('config/\nevals/ , docs/x.md\n# a note\n**/*.secret.json');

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

test('renderContext names the files withheld as private', () => {
  assert.equal(
    renderContext({ changed: 1, withheld: ['config/prompt.md'] }),
    'Read: 1 changed file in full. Private, withheld: `config/prompt.md`.',
  );
});

test('the prompt tells the model it cannot see a private file', () => {
  assert.match(systemPrompt(8), /private: its content is withheld from review/);
});

test('CHECK_NAME is the stable name branch protection requires', () => {
  assert.equal(CHECK_NAME, 'DeepSeek Review');
});
