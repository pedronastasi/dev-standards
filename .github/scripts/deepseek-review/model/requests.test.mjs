import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_OUTPUT_TOKENS, ask } from './requests.ts';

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
