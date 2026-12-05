import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MARKER,
  collectReplies,
  findPrevious,
  joinPatches,
  parseReview,
  renderComment,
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

test('parseReview reads JSON wrapped in a code fence', () => {
  const text =
    '```json\n{"findings":[{"severity":"blocking","file":"a.ts","line":3,"problem":"Breaks.","fix":"Fix."}],"verdict":"Fix first."}\n```';
  const { findings, verdict } = parseReview(text, 5);
  assert.deepEqual(findings, [
    { blocking: true, file: 'a.ts', line: 3, problem: 'Breaks.', fix: 'Fix.' },
  ]);
  assert.equal(verdict, 'Fix first.');
});

test('parseReview keeps at most the limit, blocking first', () => {
  const findings = [
    finding('non-blocking', 'n1'),
    finding('blocking', 'b1'),
    finding('non-blocking', 'n2'),
    finding('blocking', 'b2'),
  ];
  const parsed = parseReview(JSON.stringify({ findings, verdict: 'v' }), 3);
  assert.deepEqual(
    parsed.findings.map(f => f.problem),
    ['b1', 'b2', 'n1'],
  );
});

test('parseReview drops findings without a problem and bad line numbers', () => {
  const findings = [finding('blocking', ''), { severity: 'Blocking', problem: 'Real.', line: 'x' }];
  const parsed = parseReview(JSON.stringify({ findings }), 5);
  assert.deepEqual(parsed.findings, [
    { blocking: true, file: '', line: undefined, problem: 'Real.', fix: '' },
  ]);
});

test('parseReview fails loudly on an answer that is not JSON', () => {
  assert.throws(() => parseReview('Looks good to me!', 5), /JSON/);
});

test('renderComment says so in one line when nothing is found', () => {
  const body = renderComment({ findings: [], verdict: 'Fine.', sha: 'abcdef0123', model: 'm' });
  assert.ok(body.startsWith(MARKER));
  assert.match(body, /No issues found\./);
  assert.doesNotMatch(body, /Verdict/);
});

test('renderComment writes one line per finding with its place', () => {
  const body = renderComment({
    findings: [{ blocking: true, file: 'a.ts', line: 3, problem: 'Breaks.', fix: 'Guard it.' }],
    verdict: 'Fix first.',
    sha: 'abcdef0123',
    model: 'deepseek-v4-pro',
  });
  assert.match(body, /`abcdef0` · deepseek-v4-pro/);
  assert.match(body, /- \*\*Blocking\*\* `a\.ts:3`: Breaks\. Fix: Guard it\./);
  assert.match(body, /\*\*Verdict:\*\* Fix first\./);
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

test('collectReplies keeps the newest replies when over budget', () => {
  const items = ['a', 'b', 'c'].map((body, i) => ({
    user: { type: 'User', login: 'u' },
    body: body.repeat(10),
    created_at: `2026-01-0${i + 1}T00:00:00Z`,
  }));
  assert.deepEqual(
    collectReplies(items, undefined, 25).map(r => r.body[0]),
    ['b', 'c'],
  );
});

test('joinPatches cuts a large diff and says so', () => {
  const files = [{ filename: 'a.ts', patch: '@@ x' }, { filename: 'b.png' }];
  const whole = joinPatches(files, 1000);
  assert.equal(whole.truncated, false);
  assert.match(whole.diff, /\+\+\+ b\.png\n\(no textual diff/);
  assert.deepEqual(joinPatches(files, 10), { diff: whole.diff.slice(0, 10), truncated: true });
});

test('the prompts carry the limit, the earlier review and the replies, each in its own tag', () => {
  assert.match(systemPrompt(4), /At most 4 findings/);
  const user = userPrompt({
    title: 'T',
    body: '## Why\nBecause',
    diff: 'D',
    truncated: true,
    previous: 'old review',
    replies: [{ author: 'ann', body: 'answered' }],
  });
  assert.match(user, /<description>\n## Why\nBecause\n<\/description>/);
  assert.match(user, /<diff truncated="true">\nD\n<\/diff>/);
  assert.match(user, /<earlier_review>\nold review\n<\/earlier_review>/);
  assert.match(user, /<reply author="ann">\nanswered\n<\/reply>/);
  const first = userPrompt({ title: 'T', body: '', diff: 'D', truncated: false, replies: [] });
  assert.match(first, /<description>\n\(none\)/);
  assert.doesNotMatch(first, /earlier_review|<reply/);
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
