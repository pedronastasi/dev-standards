import assert from 'node:assert/strict';
import { test } from 'node:test';
import { review } from '../review.ts';
import { CHECK_NAME, MARKER, renderContext, renderInline, renderSummary } from './summary.ts';
import { SPEC, finding, says } from '../shared/test-helpers.mjs';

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

test('renderSummary says when the review is a second, lighter one', () => {
  const base = { findings: [], verdict: '', sha: 'abcdef0123', model: 'm' };
  assert.match(renderSummary({ ...base, retriedAt: 'low' }), /second one, at `low` reasoning/);
  assert.doesNotMatch(renderSummary(base), /second one/);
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

test('renderContext counts whole changed files instead of listing them', () => {
  assert.equal(
    renderContext({ read: ['CLAUDE.md'], changed: 3 }),
    'Read: `CLAUDE.md`, and 3 changed files in full.',
  );
  assert.equal(renderContext({ changed: 1 }), 'Read: 1 changed file in full.');
});

test('renderContext names the files withheld as private', () => {
  assert.equal(
    renderContext({ changed: 1, withheld: ['config/prompt.md'] }),
    'Read: 1 changed file in full. Private, withheld: `config/prompt.md`.',
  );
});

test('CHECK_NAME is the stable name branch protection requires', () => {
  assert.equal(CHECK_NAME, 'DeepSeek Review');
});
