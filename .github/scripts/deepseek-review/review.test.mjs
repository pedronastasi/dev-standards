// specs/001-the-reviewer-explores-code.md § Verification

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseReview } from './report/findings.ts';
import { MAX_OUTPUT_TOKENS } from './model/requests.ts';
import { askForReview, review } from './review.ts';
import { renderContext } from './report/summary.ts';
import { createTools } from './model/tools.ts';
import {
  OWN,
  SHOP,
  archive,
  asks,
  json,
  openOwn,
  says,
  withWorld,
} from './shared/test-helpers.mjs';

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

const call = (name, args, id = 'c1') => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

const CLEAN = { findings: [], verdict: 'Fine.' };

const REQUEST = {
  baseUrl: 'https://model.test',
  apiKey: 'model-key',
  model: 'deepseek-flash',
  reasoningEffort: 'high',
  system: 'SYSTEM',
  user: 'USER',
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
