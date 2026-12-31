// specs/002-a-reply-starts-a-review.md § Verification
// specs/005-the-reviewer-holds-code-to-design-principles.md § Verification

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { systemPrompt, toolsPrompt, userPrompt } from './prompts.ts';
import { review } from '../review.ts';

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

test('the system prompt tells the model not to guess about third-party APIs', () => {
  const prompt = systemPrompt(8);
  assert.match(prompt, /third-party API/);
  assert.match(prompt, /training data is not a reliable source/);
});

test('the prompt tells the model it cannot see a private file', () => {
  assert.match(systemPrompt(8), /private: its content is withheld from review/);
});

test('the prompt names every design principle (specs/005 V1)', () => {
  const prompt = systemPrompt(8);
  for (const principle of [
    'DRY',
    'YAGNI',
    'KISS',
    'Clean code',
    'SOLID',
    'Object-oriented first',
    'Separation of concerns',
    'Least surprise',
    'Scalability',
    'Consistency',
  ])
    assert.match(prompt, new RegExp(`^- ${principle}[:,]`, 'm'));
});

test('a design breach that makes the code grow is high, and high blocks (specs/005 V2)', () => {
  const prompt = systemPrompt(8);
  assert.match(prompt, /"high"[^"]*design breach that makes the code grow/);
  assert.match(prompt, /A design breach is "high" when/);
  assert.match(prompt, /code whose last use this change removed/);
  assert.match(prompt, /"critical" and "high" block the merge/);
});

test('old code in a changed file counts, and the rules of the repository win (specs/005 V3)', () => {
  const prompt = systemPrompt(8);
  assert.match(prompt, /every changed file, old code\s+included/);
  assert.match(prompt, /block it edits, even if the breach was there before/);
  assert.match(prompt, /old one elsewhere in a\s+changed file: report it/);
  assert.match(prompt, /old code in a file this change does not touch/);
  assert.match(prompt, /own rules, specs or ADRs ask for\s+that design: they win/);
});

test('with tools, the model searches for copies and for uses (specs/005 V4)', () => {
  const limits = { calls: 40, callChars: 1000, totalChars: 2000, repositories: 3 };
  const prompt = toolsPrompt('acme/shop', false, limits);
  assert.match(prompt, /search for one that already does the same/);
  assert.match(prompt, /call code unused, search for its uses/);
});

test('classes are preferred, without blocking or converting old code (specs/005 V5)', () => {
  const prompt = systemPrompt(8);
  assert.match(prompt, /in new modules, prefer it to functional programming/);
  assert.match(prompt, /A pure transformation stays a function/);
  assert.match(prompt, /where a class would\s+fit is "medium" at most/);
  assert.match(prompt, /do not ask\s+for its conversion to classes/);
});
