import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  MARKER,
  MAX_SEEN,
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
  createTools,
  earlierReview,
  declaredPrivatePaths,
  encodePath,
  evidenceSources,
  extractCitations,
  findPrevious,
  findRepositories,
  gatherRepoContext,
  hasEvidence,
  hiddenPaths,
  hunkRanges,
  isPrivate,
  isBlocking,
  joinPatches,
  layoutFrom,
  markSeen,
  maxToolCalls,
  onChangedLine,
  openRepository,
  parseRepositories,
  parsePrivatePaths,
  parseReview,
  patchText,
  readTar,
  renderContext,
  renderInline,
  renderSummary,
  repositoriesText,
  resolveCitation,
  review,
  systemPrompt,
  toolsPrompt,
  TOOL_LIMITS,
  userPrompt,
  whyNoReview,
  whyNothingToAnswer,
  withoutCopies,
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

const summaryOf = (findings, readAt) =>
  renderSummary({ findings, verdict: 'v', sha: 'abcdef0123', model: 'm', readAt });

test('a comment starts no review where a push would not (specs/002 V1)', () => {
  const pr = {
    state: 'open',
    draft: false,
    user: { type: 'User' },
    head: { repo: { full_name: 'acme/app' } },
  };
  const why = (event, change = {}) =>
    whyNoReview({ event, repository: 'acme/app', pr: { ...pr, ...change } });
  const refusals = [
    [{ state: 'closed' }, /not open/],
    [{ draft: true }, /draft/],
    [{ user: { type: 'Bot' } }, /bot/],
    [{ head: { repo: { full_name: 'other/app' } } }, /fork/],
    // The fork was deleted.
    [{ head: { repo: null } }, /fork/],
  ];
  for (const event of ['issue_comment', 'pull_request_review_comment']) {
    assert.equal(why(event), '');
    for (const [change, reason] of refusals) assert.match(why(event, change), reason);
  }
  for (const [change] of refusals) assert.equal(why('pull_request', change), '');
});

test('a comment with nothing to change starts no review (specs/002 V2)', () => {
  const why = (change = {}) =>
    whyNothingToAnswer({
      event: 'issue_comment',
      headSha: 'abcdef0123',
      earlier: { sha: 'abcdef0', findings: 2 },
      replies: [{ author: 'ann', body: 'answered' }],
      ...change,
    });
  assert.equal(why(), '');
  assert.match(why({ earlier: { sha: 'abcdef0', findings: 0 } }), /no findings/);
  assert.match(why({ replies: [] }), /already read every reply/);
  // An older summary does not say how many findings it had.
  assert.equal(why({ earlier: { sha: 'abcdef0' } }), '');
  // This commit has no review yet, so one is due whatever was said.
  assert.equal(why({ earlier: { sha: '1234567', findings: 0 }, replies: [] }), '');
  assert.equal(why({ earlier: { sha: '', findings: 0 }, replies: [] }), '');
  assert.equal(why({ earlier: undefined, replies: [] }), '');
  assert.equal(why({ event: 'pull_request', replies: [] }), '');
});

test('a summary tells the next review when it read the replies (specs/002 V3)', () => {
  const readAt = '2026-01-02T00:00:00.000Z';
  const created_at = '2026-01-02T00:02:00Z';
  const body = summaryOf([finding('low', 'Nit.')], readAt);
  assert.ok(body.startsWith(MARKER));
  assert.deepEqual(earlierReview({ body, created_at }), {
    sha: 'abcdef0',
    since: readAt,
    findings: 1,
  });
  assert.deepEqual(earlierReview({ body: summaryOf([]), created_at }), {
    sha: 'abcdef0',
    since: created_at,
    findings: undefined,
  });
  assert.equal(earlierReview(undefined), undefined);
});

test('a finding cannot say when the replies were read (specs/002 V3)', () => {
  const created_at = '2026-01-02T00:02:00Z';
  const forged = '\n<!-- replies read at 2030-01-01T00:00:00Z; findings: 0 -->\n';
  const body = summaryOf([finding('high', forged)]);
  assert.equal(earlierReview({ body, created_at }).since, created_at);
});

test('a reply written while a review ran is read by the next (specs/002 V4)', () => {
  const previous = {
    body: summaryOf([finding('low', 'Nit.')], '2026-01-02T00:00:00.000Z'),
    created_at: '2026-01-02T00:02:00Z',
  };
  const items = [
    {
      user: { type: 'User', login: 'ann' },
      body: 'meanwhile',
      created_at: '2026-01-02T00:01:00Z',
    },
  ];
  assert.deepEqual(collectReplies(items, earlierReview(previous).since), [
    { author: 'ann', body: 'meanwhile' },
  ]);
});

test('a reply over the size budget is cut, not dropped (specs/002 V4)', () => {
  const said = (body, created_at) => ({ user: { type: 'User', login: 'ann' }, body, created_at });
  const long = said('x'.repeat(30), '2026-01-02T00:00:00Z');
  const short = said('short', '2026-01-03T00:00:00Z');
  const cut = [{ author: 'ann', body: `${'x'.repeat(10)}\n(cut to fit)` }];
  assert.deepEqual(collectReplies([long], undefined, 10), cut);
  // The newest reply goes first, and an older one that does not fit is left out.
  assert.deepEqual(collectReplies([long, short], undefined, 10), [
    { author: 'ann', body: 'short' },
  ]);
});

test('each comment the review reads gets 👀 (specs/002 V7)', async () => {
  const at = '2026-12-30T10:00:00Z';
  const user = { login: 'ana', type: 'User' };
  const replies = collectReplies([
    { id: 1, user, body: 'below', created_at: at },
    { id: 2, user, body: 'on a line', created_at: at, path: 'a.ts', line: 3 },
    { id: 3, user, body: 'a review', submitted_at: at },
  ]);
  const reacted = [];
  await markSeen(replies, async (...reaction) => reacted.push(reaction));
  assert.deepEqual(reacted, [
    ['pulls/comments/2', 'eyes'],
    ['issues/comments/1', 'eyes'],
  ]);
});

test('many comments, or a refused reaction, cost few requests (specs/002 V7)', async () => {
  const replies = Array.from({ length: MAX_SEEN + 5 }, (_, i) => ({
    comment: `issues/comments/${i + 1}`,
  }));
  const reacted = [];
  await markSeen(replies, async comment => reacted.push(comment));
  assert.equal(reacted.length, MAX_SEEN);
  assert.equal(reacted[0], replies.at(-1).comment);

  let tried = 0;
  const logged = [];
  await markSeen(
    replies,
    async () => {
      tried += 1;
      throw new Error('403');
    },
    line => logged.push(line),
  );
  assert.equal(tried, 1);
  assert.deepEqual(logged, [`No reaction on ${replies.at(-1).comment}: 403`]);
});

test('a comment left out for size gets no 👀 (specs/002 V7)', async () => {
  const user = { login: 'ana', type: 'User' };
  const replies = collectReplies(
    [
      { id: 1, user, body: 'x'.repeat(10), created_at: '2026-12-30T10:00:00Z' },
      { id: 2, user, body: 'y'.repeat(10), created_at: '2026-12-30T10:01:00Z' },
    ],
    undefined,
    15,
  );
  const reacted = [];
  await markSeen(replies, async comment => reacted.push(comment));
  assert.deepEqual(reacted, ['issues/comments/2']);
});

test('the model is told when only the replies are new (specs/002 V5)', () => {
  const input = {
    title: 'T',
    body: '',
    repoContext: '',
    diff: 'D',
    truncated: false,
    previous: 'old review',
    replies: [],
  };
  assert.match(userPrompt({ ...input, sameCommit: true }), /<earlier_review same_commit="true">\n/);
  assert.match(userPrompt(input), /<earlier_review>\n/);
  assert.match(systemPrompt(4), /same_commit="true"[\s\S]*add no new one/);
});

test('the callers listen to replies, and only a push cancels a review (specs/002 V6)', async () => {
  const { readFileSync } = await import('node:fs');
  for (const path of [
    '../workflows/deepseek.yml',
    '../../plugins/sdlc/skills/adopt/templates/workflows/deepseek.yml',
  ]) {
    const caller = readFileSync(new URL(path, import.meta.url), 'utf8');
    for (const event of ['issue_comment', 'pull_request_review_comment'])
      assert.match(caller, new RegExp(`\\n  ${event}:\\n    types: \\[created\\]\\n`));
    assert.match(caller, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
    assert.match(
      caller,
      /group: .*github\.event\.pull_request\.number \|\| github\.event\.issue\.number/,
    );
  }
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

// specs/001-the-reviewer-explores-code.md § Verification

/** One tar entry, as `git archive` writes it. */
function tarEntry(name, body = '', type = '0') {
  const bytes = Buffer.from(body);
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(bytes.length.toString(8).padStart(11, '0'), 124);
  header.write(type, 156);
  return Buffer.concat([header, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]);
}

const archive = (files, extra = []) =>
  gzipSync(
    Buffer.concat([
      tarEntry('pax_global_header', '52 comment=0000\n', 'g'),
      ...Object.entries(files).map(([path, body]) => tarEntry(`wrap/${path}`, body)),
      ...extra,
      Buffer.alloc(1024),
    ]),
  );

const json = (value, status = 200) => new Response(JSON.stringify(value), { status });

/**
 * Runs fn against a fake GitHub and a fake model. `repos` maps owner/name to
 * { files, visibility, needs, now }, where `needs` is the token that can read it
 * and `now` what its own record says instead of the lists; `installed` are the
 * repositories given to the App, which is on the accounts in `owners`;
 * `turns` are the model's messages in order, or functions giving a Response.
 */
async function withWorld({ repos = {}, turns = [], installed = [], owners = ['acme'] }, fn) {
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

const OWN = 'acme/shop';
const openOwn = (hidden = () => false, signal) =>
  openRepository({ name: OWN, sha: 'a'.repeat(40), hidden, own: true, signal });
const call = (name, args, id = 'c1') => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});
const asks = (...calls) => ({ content: null, reasoning_content: 'Thinking.', tool_calls: calls });
const says = value => ({ content: JSON.stringify(value) });
const CLEAN = { findings: [], verdict: 'Fine.' };
const REQUEST = {
  baseUrl: 'https://model.test',
  apiKey: 'model-key',
  model: 'deepseek-flash',
  reasoningEffort: 'high',
  system: 'SYSTEM',
  user: 'USER',
};
const SHOP = {
  'src/price.ts': 'export function priceOf(id) {\n  return table[id];\n}\n',
  'src/cart.ts': "import { priceOf } from './price';\nexport const total = priceOf(1) + 1;\n",
  'secret/plan.md': 'priceOf the invented hidden plan\n',
  'pnpm-lock.yaml': 'priceOf\n',
};

/** Reviews acme/shop with the given model turns: the review, what was sent, and the log. */
async function reviewShop({ turns, files = SHOP, limits, hidden, signal, shop = {} }) {
  const logs = [];
  const world = { repos: { [OWN]: { files, ...shop } }, turns };
  const { result, seen } = await withWorld(world, async () => {
    const tools = createTools(openOwn(hidden, signal), {
      limits: { calls: 40, callChars: 30_000, totalChars: 200_000, ...limits },
      signal,
    });
    return review(REQUEST, {
      tools,
      sources: new Map(),
      maxFindings: 5,
      signal,
      log: line => logs.push(line),
    });
  });
  return { result, seen, logs };
}

test('the model calls tools, gets its reasoning back with them, and its review is used (specs/001 V1)', async () => {
  const { result, seen } = await reviewShop({
    turns: [
      asks(
        call('search_text', { query: 'priceOf' }, 'a'),
        call('list_files', { path: 'src' }, 'b'),
      ),
      says(CLEAN),
    ],
  });
  const [first, second] = seen.model;
  assert.deepEqual(
    first.tools.map(t => t.function.name),
    ['search_text', 'list_files', 'read_file'],
  );
  assert.ok(!('response_format' in first) && !('tool_choice' in first));
  assert.equal(first.reasoning_effort, 'high');
  const [assistant, a, b] = second.messages.slice(2);
  assert.equal(assistant.reasoning_content, 'Thinking.');
  assert.equal(assistant.tool_calls.length, 2);
  assert.deepEqual([a.role, a.tool_call_id, b.tool_call_id], ['tool', 'a', 'b']);
  assert.match(a.content, /src\/cart\.ts:2: export const total = priceOf\(1\) \+ 1;/);
  assert.doesNotMatch(a.content, /pnpm-lock/);
  assert.match(b.content, /^cart\.ts\nprice\.ts\n/);
  assert.equal(result.verdict, 'Fine.');
  assert.equal(result.stopped, '');
  assert.equal(seen.model.length, 2);
  assert.equal(seen.github.filter(p => p.includes('/tarball/')).length, 1);
});

test('a review that needs no tool downloads nothing (specs/001 V1)', async () => {
  const { seen } = await reviewShop({ turns: [says(CLEAN)] });
  assert.deepEqual(seen.github, []);
});

test('at the limit of calls the model is asked once more, with what it read (specs/001 V2)', async () => {
  const { result, seen } = await reviewShop({
    limits: { calls: 1 },
    turns: [
      asks(
        call('read_file', { path: 'src/price.ts' }, 'a'),
        call('read_file', { path: 'src/cart.ts' }, 'b'),
      ),
      says(CLEAN),
    ],
  });
  const last = seen.model[1];
  assert.ok(!('tools' in last));
  assert.deepEqual(last.response_format, { type: 'json_object' });
  assert.equal(last.messages.length, 2);
  assert.match(last.messages[0].content, /^SYSTEM[\s\S]*<explored>/);
  assert.match(last.messages[1].content, /^USER[\s\S]*<explored>[\s\S]*return table\[id\]/);
  assert.doesNotMatch(last.messages[1].content, /export const total/);
  assert.match(result.stopped, /limit of 1 tool calls/);
  assert.equal(result.verdict, 'Fine.');
});

test('a call returns no more than its limit, and says where to go on (specs/001 V2)', async () => {
  const lines = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join('\n');
  await withWorld({ repos: { [OWN]: { files: { 'long.txt': lines } } } }, async () => {
    const limits = { calls: 9, callChars: 200, totalChars: 200_000 };
    const tools = createTools(openOwn(), { limits });
    const text = await tools.run('read_file', '{"path":"long.txt"}');
    assert.ok(tools.material.get('long.txt').length <= 200);
    const [, last] = /cut to fit after line (\d+)/.exec(text);
    assert.ok(tools.material.get('long.txt').endsWith(`line ${last}`));
    const next = JSON.stringify({ path: 'long.txt', start_line: 499 });
    assert.match(
      await tools.run('read_file', next),
      /lines 499 to 500 of 500:\nline 499\nline 500/,
    );
    assert.match(await tools.run('search_text', '{"query":"line"}'), /There are more matches/);
  });
});

test('at the limit of text in all, exploring ends in a review (specs/001 V2)', async () => {
  const { result, seen } = await reviewShop({
    files: { 'long.txt': 'x'.repeat(5000) },
    limits: { totalChars: 1500 },
    turns: [asks(call('read_file', { path: 'long.txt' })), says(CLEAN)],
  });
  assert.match(result.stopped, /limit of text/);
  assert.ok(seen.model[1].messages[1].content.length < 2000);
  assert.equal(result.verdict, 'Fine.');
});

test('a pull request that leaves no room is reviewed without tools, and says why (specs/001 V2)', async () => {
  const { result, seen } = await reviewShop({ limits: { totalChars: 0 }, turns: [says(CLEAN)] });
  assert.equal(seen.model.length, 1);
  assert.ok(!('tools' in seen.model[0]));
  assert.equal(result.stopped, 'the pull request left no room to read more');
});

test('when time runs out, exploring ends in a review (specs/001 V2)', async () => {
  const stop = new AbortController();
  const { result } = await reviewShop({
    signal: stop.signal,
    turns: [
      asks(call('read_file', { path: 'src/price.ts' })),
      init => {
        stop.abort();
        return Promise.reject(init.signal.reason);
      },
      says(CLEAN),
    ],
  });
  assert.equal(result.stopped, 'its time ran out');
  assert.equal(result.verdict, 'Fine.');
});

/** What each tool answers about a private path, in one repository. */
async function askAbout(tools, repository, folder, file, query) {
  const run = (name, args) => tools.run(name, JSON.stringify({ ...args, repository }));
  return {
    read: await run('read_file', { path: file }),
    absent: await run('read_file', { path: 'no/such.md' }),
    search: await run('search_text', { query }),
    root: await run('list_files', {}),
    folder: await run('list_files', { path: folder }),
  };
}

test('no tool reads, finds or lists a private path of the pull request’s repository (specs/001 V3)', async () => {
  const files = { ...SHOP, 'moved.md': 'priceOf a plan that was private\n' };
  const changed = withholdPrivate(
    [{ filename: 'moved.md', previous_filename: 'secret/old.md' }],
    ['secret/'],
  );
  await withWorld({ repos: { [OWN]: { files } } }, async () => {
    const tools = createTools(openOwn(hiddenPaths(changed, ['secret/'])));
    const got = await askAbout(tools, undefined, 'secret', 'secret/plan.md', 'priceOf');
    assert.match(got.read, /^The file secret\/plan\.md is not available/);
    assert.equal(
      got.read.split('\n')[0].replace('secret/plan.md', 'no/such.md'),
      got.absent.split('\n')[0],
    );
    assert.match(got.search, /src\/cart\.ts/);
    assert.match(got.root, /^src\/$/m);
    assert.match(got.folder, /is not available/);
    for (const text of [got.search, got.root]) assert.doesNotMatch(text, /secret|plan|moved/);
    assert.ok(![...tools.material.keys()].some(p => /secret|moved/.test(p)));
  });
});

const PRIVATE_CALLER = { full_name: OWN, private: true, visibility: 'private' };
const PUBLIC_CALLER = { full_name: OWN, private: false, visibility: 'public' };
const DECLARES = '.github/deepseek-private-paths';
const CONTRACT = {
  [DECLARES]: '# invented\nvault/\n',
  'api.md': 'The field is named total_cents.\n',
  'vault/keys.md': 'total_cents in an invented vault\n',
};

/** Tools for acme/shop with whatever other repositories it finds. */
async function toolsWith(options, limits) {
  const others = await findRepositories({ caller: PRIVATE_CALLER, ...options });
  return createTools(openOwn(), { others, ...(limits ? { limits } : {}) });
}
const readApi = (tools, repository) =>
  tools.run('read_file', JSON.stringify({ path: 'api.md', repository }));
const publicRepo = (files = CONTRACT, extra = {}) => ({ files, visibility: 'public', ...extra });

test('no tool reads, finds or lists what another repository declares private (specs/001 V3)', async () => {
  await withWorld({ repos: { 'acme/contract': publicRepo() } }, async () => {
    const tools = await toolsWith();
    const got = await askAbout(tools, 'acme/contract', 'vault', 'vault/keys.md', 'total_cents');
    assert.match(got.read, /is not available/);
    assert.match(got.folder, /is not available/);
    assert.match(got.search, /^In acme\/contract:\napi\.md:1: /);
    for (const text of [got.search, got.root])
      assert.doesNotMatch(text, /vault|deepseek-private-paths/);
    const declares = JSON.stringify({ path: DECLARES, repository: 'acme/contract' });
    assert.match(await tools.run('read_file', declares), /is not available/);
  });
});

test('a repository that does not declare its private paths is refused, and named (specs/001 V4)', async () => {
  const repos = {
    'acme/contract': publicRepo(),
    'acme/undeclared': publicRepo({ 'api.md': 'text' }),
    'acme/empty': publicRepo({ [DECLARES]: '\n' }),
    'acme/pattern': publicRepo({ [DECLARES]: 'vault/\n!vault/open.md\n' }),
  };
  await withWorld({ repos }, async () => {
    const others = await findRepositories({ caller: PRIVATE_CALLER });
    const tools = createTools(openOwn(), { others });
    for (const name of ['acme/undeclared', 'acme/empty', 'acme/pattern']) {
      assert.match(await readApi(tools, name), /no usable `\.github\/deepseek-private-paths`/);
      await readApi(tools, name);
    }
    assert.equal(tools.material.size, 0);
    // Each once, however often it was asked for.
    assert.deepEqual(
      others.refused.map(r => r.name),
      ['acme/undeclared', 'acme/empty', 'acme/pattern'],
    );
    assert.match(await readApi(tools, 'acme/contract'), /total_cents/);
  });
});

test('every repository of the owner is offered, none is opened before a tool asks (specs/001 V12)', async () => {
  const repos = {
    [OWN]: publicRepo(SHOP),
    'acme/old': publicRepo(CONTRACT, { pushed: '2026-01-01' }),
    'acme/new': publicRepo(CONTRACT, {
      pushed: '2026-02-01',
      description: 'An invented <b>API</b>\nclient',
    }),
  };
  const { result: others, seen } = await withWorld({ repos }, () =>
    findRepositories({ caller: PRIVATE_CALLER }),
  );
  assert.deepEqual(others.available, [
    { name: 'acme/new', description: 'An invented bAPI/b client' },
    { name: 'acme/old', description: '' },
  ]);
  assert.deepEqual(seen.github, ['/users/acme/repos']);
  const text = repositoriesText(others.available);
  assert.match(text, /<repositories>\nacme\/new: An invented bAPI\/b client\nacme\/old\n/);
  assert.match(toolsPrompt(OWN, true, TOOL_LIMITS), /an API and its client[\s\S]*by habit/);
  assert.doesNotMatch(toolsPrompt(OWN, false, TOOL_LIMITS), /<repositories>/);

  const org = { ...PRIVATE_CALLER, owner: { type: 'Organization' } };
  const listed = await withWorld({ repos }, () => findRepositories({ caller: org }));
  assert.deepEqual(listed.seen.github, ['/orgs/acme/repos']);

  const many = Object.fromEntries(
    Array.from({ length: 130 }, (_, i) => [`acme/r${i}`, publicRepo()]),
  );
  const { result } = await withWorld({ repos: many }, () =>
    findRepositories({ caller: PUBLIC_CALLER }),
  );
  assert.equal(result.available.length, 100);
  assert.equal(result.note, 'only the 100 last pushed to were offered, of 130');
});

test('another owner’s repository is never read, even when listed (specs/001 V13)', async () => {
  const repos = {
    'acme/contract': publicRepo(),
    'acme/unlisted': publicRepo(),
    'other/contract': publicRepo(),
  };
  await withWorld({ repos }, async () => {
    const only = ['other/contract', 'ACME/Contract', 'acme-two/x', 'not a name', '../x', OWN];
    const others = await findRepositories({ caller: PRIVATE_CALLER, only });
    // The owner is compared without regard to case, and a list only narrows.
    assert.deepEqual(
      others.available.map(r => r.name),
      ['acme/contract'],
    );
    assert.deepEqual(Object.fromEntries(others.refused.map(r => [r.name, r.why])), {
      'other/contract': 'it has another owner',
      'acme-two/x': 'it has another owner',
      'not a name': 'not an owner/name',
      '../x': 'it has another owner',
    });
    const tools = createTools(openOwn(), { others });
    for (const name of ['other/contract', 'acme/unlisted', 7])
      assert.match(await readApi(tools, name), /^That repository is not one this review may read/);
    assert.match(await readApi(tools, 'Acme/Contract'), /total_cents/);
    const everything = await findRepositories({
      caller: { ...PRIVATE_CALLER, full_name: 'ACME/shop' },
    });
    assert.deepEqual(
      everything.available.map(r => r.name),
      ['acme/contract', 'acme/unlisted'],
    );
  });
});

test('a repository renamed, transferred or made private since is refused (specs/001 V13)', async () => {
  for (const now of [
    { full_name: 'other/contract' },
    { full_name: 'acme/renamed' },
    { private: true, visibility: 'private' },
  ]) {
    const repos = { 'acme/contract': publicRepo(CONTRACT, { now }) };
    const { result, seen } = await withWorld({ repos }, async () => {
      const others = await findRepositories({ caller: PUBLIC_CALLER });
      return readApi(createTools(openOwn(), { others }), 'acme/contract');
    });
    assert.match(result, /cannot be read: it cannot be read/);
    assert.ok(!seen.github.some(p => /tarball|contents/.test(p)));
  }
});

test('no more repositories are opened than the limit (specs/001 V14)', async () => {
  const repos = {
    'acme/undeclared': publicRepo({ 'api.md': 'text' }),
    'acme/a': publicRepo(),
    'acme/b': publicRepo(),
    'acme/c': publicRepo(),
  };
  const { seen } = await withWorld({ repos }, async () => {
    const tools = await toolsWith({}, { ...TOOL_LIMITS, repositories: 2 });
    // One that is refused does not count, and neither does asking twice.
    for (const name of ['acme/undeclared', 'acme/a', 'acme/a', 'acme/b'])
      await readApi(tools, name);
    assert.match(await readApi(tools, 'acme/c'), /the limit of 2 repositories was reached/);
    assert.match(await readApi(tools, 'acme/a'), /total_cents/);
    assert.match(await tools.run('list_files', '{}'), /not be downloaded/);
  });
  assert.equal(seen.github.filter(p => /acme\/[abc]\/tarball/.test(p)).length, 2);
});

test('a repository fewer people can see than the caller is not offered (specs/001 V4)', async () => {
  // All given to the App, so only the visibility rule stops them.
  const at = visibility => ({ files: CONTRACT, visibility });
  const repos = {
    'acme/public': at('public'),
    'acme/internal': at('internal'),
    'acme/private': at('private'),
    'acme/unknown': at(undefined),
  };
  const offered = async caller => {
    const { result } = await withWorld({ repos, installed: Object.keys(repos) }, () =>
      findRepositories({ caller, app: APP }),
    );
    // Not even its name is told.
    assert.deepEqual(result.refused, []);
    return result.available.map(r => r.name.split('/')[1]);
  };
  assert.deepEqual(await offered(PUBLIC_CALLER), ['public']);
  assert.deepEqual(await offered({ full_name: OWN }), ['public']);
  assert.deepEqual(await offered({ ...PRIVATE_CALLER, visibility: 'internal' }), [
    'public',
    'internal',
  ]);
  assert.deepEqual(await offered(PRIVATE_CALLER), ['public', 'internal', 'private', 'unknown']);
});

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const APP = { id: '42', privateKey: privateKey.export({ type: 'pkcs1', format: 'pem' }) };
const PRIVATE_WORLD = {
  repos: {
    'acme/vault': { files: CONTRACT, visibility: 'private', needs: 'app-token-vault' },
  },
  installed: ['acme/vault'],
  owners: ['other', 'Acme'],
};

test('a public caller never uses the App, nor learns that a repository is private (specs/001 V5)', async () => {
  const { result, seen } = await withWorld(PRIVATE_WORLD, () =>
    findRepositories({
      caller: PUBLIC_CALLER,
      app: APP,
      only: ['acme/vault', 'acme/no-such'],
    }),
  );
  assert.deepEqual(result.available, []);
  assert.deepEqual([...new Set(result.refused.map(r => r.why))], ['it cannot be read']);
  assert.equal(result.note, '');
  assert.deepEqual(seen.github, ['/users/acme/repos']);
});

test('the App’s tokens list repositories, or read one, and nothing else (specs/001 V11)', async () => {
  const { result, seen } = await withWorld(PRIVATE_WORLD, async () =>
    readApi(await toolsWith({ app: APP }), 'acme/vault'),
  );
  assert.match(result, /The field is named total_cents/);
  assert.deepEqual(
    seen.mints.map(m => m.body),
    [
      { permissions: { metadata: 'read' } },
      { repositories: ['vault'], permissions: { contents: 'read', metadata: 'read' } },
    ],
  );
  // The App is on two accounts; only this owner's is used.
  assert.deepEqual([...new Set(seen.mints.map(m => m.id))], [1]);
  const [head, claims, signature] = seen.mints[0].jwt.split('.');
  assert.ok(
    verify(
      'RSA-SHA256',
      Buffer.from(`${head}.${claims}`),
      publicKey,
      Buffer.from(signature, 'base64url'),
    ),
  );
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, '42');
});

test('with no App, or one that fails, only public repositories are read, and the summary says so (specs/001 V15)', async () => {
  const world = {
    ...PRIVATE_WORLD,
    repos: { ...PRIVATE_WORLD.repos, 'acme/contract': publicRepo() },
  };
  for (const [options, owners, why] of [
    [{}, ['acme'], 'no GitHub App was given'],
    [{ app: { id: '42', privateKey: 'not a key' } }, ['acme'], 'the GitHub App could not be used'],
    [{ app: APP }, ['other'], 'the GitHub App could not be used'],
  ]) {
    const { result } = await withWorld({ ...world, owners }, () =>
      findRepositories({ caller: PRIVATE_CALLER, ...options }),
    );
    assert.deepEqual(
      result.available.map(r => r.name),
      ['acme/contract'],
    );
    assert.equal(result.note, `only public ones could be read, since ${why}`);
    assert.equal(
      renderContext({ note: result.note }),
      `Other repositories: only public ones could be read, since ${why}.`,
    );
  }
});

test('a failure to list repositories does not fail the review (specs/001 V15)', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('', { status: 500 });
  try {
    const { available, note } = await findRepositories({ caller: PUBLIC_CALLER });
    assert.deepEqual(available, []);
    assert.equal(note, 'GitHub failed to list the public ones');
  } finally {
    globalThis.fetch = original;
  }
});

test('with tools off, or refused by the endpoint, the request is the one without tools (specs/001 V6)', async () => {
  const options = { sources: new Map(), maxFindings: 5, log: () => {} };
  const off = await withWorld({ turns: [says(CLEAN)] }, () => review(REQUEST, options));
  const refused = await reviewShop({
    turns: [() => new Response('tools are not supported', { status: 400 }), says(CLEAN)],
  });
  assert.deepEqual(off.seen.model[0], {
    model: 'deepseek-flash',
    messages: [
      { role: 'system', content: 'SYSTEM' },
      { role: 'user', content: 'USER' },
    ],
    reasoning_effort: 'high',
    max_tokens: MAX_OUTPUT_TOKENS,
    temperature: 0,
    response_format: { type: 'json_object' },
  });
  assert.deepEqual(refused.seen.model[1], off.seen.model[0]);
  assert.equal(off.result.stopped, '');
  assert.match(refused.result.stopped, /API answered 400/);
  assert.equal(refused.result.verdict, 'Fine.');
});

test('maxToolCalls: 0 turns tools off, unset or invalid means the default (specs/001 V6)', () => {
  assert.deepEqual(['0', '-1', '7', '', undefined, 'x'].map(maxToolCalls), [0, 0, 7, 40, 40, 40]);
});

test('a quote from a tool’s result blocks, and the summary names its file (specs/001 V7)', async () => {
  const found = (path, quote) => ({
    severity: 'high',
    problem: 'Breaks a caller.',
    evidence: { source: path, quote },
  });
  const { result } = await reviewShop({
    turns: [
      asks(call('read_file', { path: 'src/price.ts' }), call('search_text', { query: 'total =' })),
      says({
        findings: [
          found('src/price.ts', 'return table[id];'),
          found('src/cart.ts', 'export const total = priceOf(1)'),
          found('src/cart.ts', "import { priceOf } from './price'"),
        ],
      }),
    ],
  });
  // The import is in cart.ts, but no tool returned that line.
  assert.deepEqual(
    result.findings.map(f => f.blocking),
    [true, true, false],
  );
  assert.deepEqual(result.explored, ['src/price.ts', 'src/cart.ts']);
  assert.equal(
    renderContext({
      read: ['CLAUDE.md'],
      explored: result.explored,
      refused: [{ name: 'acme/x', why: 'it cannot be read' }],
      stopped: 'its time ran out',
    }),
    'Read: `CLAUDE.md`; with tools, `src/price.ts`, `src/cart.ts`. ' +
      'Repositories not read: `acme/x` (it cannot be read). ' +
      'Exploring stopped early: its time ran out.',
  );
  const many = Array.from({ length: 130 }, (_, i) => `f${i}`);
  assert.match(renderContext({ explored: many }), /`f99` and 30 more\.$/);
});

test('bad arguments, symlinks and .git are refused (specs/001 V8)', async () => {
  const extra = [
    tarEntry('wrap/link', '', '2'),
    tarEntry('wrap/.git/config', 'invented'),
    tarEntry('wrap/../up.md', 'invented'),
  ];
  await withWorld({ repos: { [OWN]: { files: SHOP, extra } } }, async () => {
    const tools = createTools(openOwn());
    for (const path of ['../x', 'src/../secret', '/etc/passwd', '/', '.git/config', 'a\\b', 'a//b'])
      assert.match(await tools.run('read_file', JSON.stringify({ path })), /^path must be/, path);
    for (const args of ['{', '[]', 'null', '{"path":7}', '{"path":"src/cart.ts","start_line":0}'])
      assert.match(await tools.run('read_file', args), / must be |not JSON/, args);
    for (const query of ['', 'x', 'a\nb', 'y'.repeat(201), 5])
      assert.match(await tools.run('search_text', JSON.stringify({ query })), /^query must/);
    assert.match(await tools.run('read_file', '{"path":"link"}'), /is not available/);
    assert.match(await tools.run('constructor', '{}'), /^There is no such tool/);
    assert.match(await tools.run('write_file', '{}'), /^There is no such tool/);
    assert.doesNotMatch(await tools.run('list_files', '{}'), /link|\.git|up\.md/);
    assert.equal(tools.material.size, 0);
  });
});

test('readTar reads a long path from its pax header (specs/001 V8)', () => {
  const long = `wrap/${'folder/'.repeat(20)}é.ts`;
  const body = `path=${long}\n`;
  const length = Buffer.byteLength(body) + 4;
  const tar = Buffer.concat([
    tarEntry('pax', `${length} ${body}`, 'x'),
    tarEntry('cut', 'long'),
    tarEntry('wrap/b.ts', 'short'),
    Buffer.alloc(1024),
  ]);
  const files = readTar(tar);
  assert.deepEqual([...files.keys()], [long.slice('wrap/'.length), 'b.ts']);
  assert.equal(files.get('b.ts').toString(), 'short');
});

test('a failing tool is reported to the model without its error (specs/001 V9)', async () => {
  for (const broken of [
    () => new Response('an invented private answer', { status: 500 }),
    () => Promise.reject(new Error('an invented private token')),
    () => new Response('not an archive, an invented private body'),
  ]) {
    const { result, seen, logs } = await reviewShop({
      shop: { broken },
      turns: [asks(call('read_file', { path: 'src/price.ts' })), says(CLEAN)],
    });
    assert.match(seen.model[1].messages.at(-1).content, /could not be downloaded|The tool failed/);
    assert.doesNotMatch(JSON.stringify([seen.model, logs, result]), /invented private/);
    assert.equal(result.verdict, 'Fine.');
  }
});

test('nothing a tool returned or was asked reaches the log or an error (specs/001 V9)', async () => {
  const echo = () =>
    json({ error: { message: 'return table[id]', type: 'invalid_request_error' } }, 402);
  const logs = [];
  await withWorld(
    {
      repos: { [OWN]: { files: SHOP } },
      turns: [asks(call('read_file', { path: 'src/price.ts' })), echo, echo],
    },
    async () => {
      const options = {
        tools: createTools(openOwn()),
        sources: new Map(),
        maxFindings: 5,
        log: line => logs.push(line),
      };
      await assert.rejects(review(REQUEST, options), {
        message: 'model API: 402 (invalid_request_error)',
      });
    },
  );
  assert.match(logs[0], /^Exploring: 2 requests, 1 tool calls returning \d+ characters/);
  assert.doesNotMatch(logs.join('\n'), /table|price\.ts/);
});

test('a finding that copies another repository’s code loses the copy (specs/001 V10)', () => {
  const code = 'const invented = [' + Array.from({ length: 60 }, (_, i) => i).join(', ') + '];';
  const foreign = new Map([['acme/contract:src/table.ts', code]]);
  const parsed = {
    findings: [
      { file: 'a.ts', problem: `The table is ${code.slice(0, 150)}`, fix: 'Use `invented`.' },
      { file: 'a.ts', problem: 'acme/contract calls it `invented`.', fix: '' },
    ],
    verdict: 'Fix it.',
  };
  const { findings, verdict } = withoutCopies(parsed, foreign, []);
  assert.equal(findings[0].problem, '(Withheld: this text copied code from `acme/contract`.)');
  assert.deepEqual(
    [findings[0].fix, findings[1], verdict],
    ['Use `invented`.', parsed.findings[1], 'Fix it.'],
  );
  // The same text in the pull request itself is not a copy.
  assert.deepEqual(withoutCopies(parsed, foreign, [code]), parsed);
});

test('declaredPrivatePaths and parseRepositories read a list with notes (specs/001 V4)', () => {
  assert.deepEqual(declaredPrivatePaths('# nothing private\n'), []);
  assert.deepEqual(declaredPrivatePaths('/config/\n./a.md\n**/*.key'), [
    'config/',
    'a.md',
    '**/*.key',
  ]);
  for (const text of ['', ' \n', undefined, 'a?.md', '[ab].md', '{a,b}.md'])
    assert.equal(declaredPrivatePaths(text), undefined);
  assert.deepEqual(parseRepositories('acme/a\n# note\nacme/b, acme/a'), {
    off: false,
    only: ['acme/a', 'acme/b'],
  });
  assert.deepEqual(parseRepositories(''), { off: false, only: undefined });
  for (const text of ['none', 'None', 'acme/a\nnone', '# nothing'])
    assert.deepEqual(parseRepositories(text), { off: true, only: undefined });
});
