import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MARKER,
  CHECK_NAME,
  BLOCKING,
  ask,
  collectReplies,
  evidenceSources,
  extractCitations,
  findPrevious,
  gatherRepoContext,
  hasEvidence,
  hunkRanges,
  isBlocking,
  joinPatches,
  onChangedLine,
  parseReview,
  patchText,
  renderContext,
  renderInline,
  renderSummary,
  resolveCitation,
  systemPrompt,
  userPrompt,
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
    assert.equal(answer, '{"findings":[]}');
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].reasoning_effort, 'high');
  assert.equal(bodies[0].temperature, 0);
  assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
  assert.equal(bodies[1].reasoning_effort, 'high');
  assert.ok(!('temperature' in bodies[1]));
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

test('gatherRepoContext resolves citations, reports what it read, cut, left out and missed', async () => {
  const contents = {
    'CLAUDE.md': 'c'.repeat(30),
    'specs/012-signed-links.md': 's'.repeat(30),
    'docs/adr/0001-x.md': 'a'.repeat(30),
  };
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = decodeURIComponent(
      new URL(url).pathname.replace(/^\/repos\/o\/r\/contents\//, ''),
    );
    if (path === 'specs') {
      return new Response(JSON.stringify([{ type: 'file', path: 'specs/012-signed-links.md' }]));
    }
    if (path === 'docs/adr') return new Response('[]');
    if (!(path in contents)) return new Response('', { status: 404 });
    return new Response(
      JSON.stringify({ type: 'file', content: Buffer.from(contents[path]).toString('base64') }),
    );
  };
  let context;
  try {
    context = await gatherRepoContext(
      'o/r',
      'sha',
      { title: 'T', body: 'Implements specs/012 V1, per docs/adr/0001-x.md and specs/099.' },
      45,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(context.read, ['CLAUDE.md']);
  assert.deepEqual(context.cut, ['specs/012-signed-links.md']);
  assert.deepEqual(context.left, ['docs/adr/0001-x.md']);
  assert.deepEqual(context.notFound, ['specs/099']);
  assert.equal(context.sources.get('specs/012-signed-links.md'), 's'.repeat(15));
  assert.match(context.text, /<file path="CLAUDE\.md">/);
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

test('CHECK_NAME is the stable name branch protection requires', () => {
  assert.equal(CHECK_NAME, 'DeepSeek Review');
});
