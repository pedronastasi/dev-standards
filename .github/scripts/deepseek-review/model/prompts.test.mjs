// specs/002-a-reply-starts-a-review.md § Verification

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { systemPrompt, userPrompt } from './prompts.ts';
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
