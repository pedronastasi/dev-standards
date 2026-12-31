// The whole reviewer, run as the workflow runs it, against a GitHub and a model on
// this machine. DRY_RUN prints the summary instead of posting it.
// specs/001-the-reviewer-explores-code.md § Verification
// specs/003-the-reviewer-reads-issues.md § Verification
// specs/004-the-reviewer-reads-linked-pull-requests.md § Verification

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ISSUES_PROMPT, PULL_REQUESTS_PROMPT, systemPrompt, userPrompt } from './model/prompts.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

const PR = {
  state: 'open',
  title: 'Sum the cart',
  body: 'Closes #59.',
  user: { login: 'ana', type: 'User' },
  head: { sha: 'a'.repeat(40), repo: { full_name: 'acme/shop' } },
  base: { repo: { full_name: 'acme/shop', private: false, visibility: 'public' } },
};

const ISSUE = {
  title: 'Totals are wrong',
  state: 'open',
  body: 'The total must include the shipping.',
  author_association: 'OWNER',
};

const finding = (source, quote) => ({
  severity: 'high',
  problem: `Rests on ${source}.`,
  evidence: { source, quote },
});

/** Runs a review: the requests GitHub and the model got, and what the job printed. */
async function run({
  env = {},
  issue = ISSUE,
  status = 200,
  findings = [],
  pr = PR,
  routes = {},
} = {}) {
  const github = [];
  const model = [];
  const answers = {
    '/repos/acme/shop/pulls/7': pr,
    '/repos/acme/shop/issues/7/comments': [],
    '/repos/acme/shop/pulls/7/comments': [],
    '/repos/acme/shop/pulls/7/reviews': [],
    '/repos/acme/shop/pulls/7/files': [
      { filename: 'cart.ts', patch: '@@ -1 +1 @@\n+const a = 1;' },
    ],
    ...routes,
  };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const path = req.url.split('?')[0];
    const send = (code, value) => res.writeHead(code).end(JSON.stringify(value));
    if (path === '/model/chat/completions') {
      model.push(JSON.parse(body));
      const content = JSON.stringify({ findings, verdict: 'Fine.' });
      return send(200, { choices: [{ message: { content } }] });
    }
    github.push(`${req.method} ${path}`);
    if (path === '/repos/acme/shop/issues/59') return send(status, issue);
    if (!(path in answers)) return send(404, {});
    const answer = answers[path];
    if (typeof answer === 'function') return answer({ send });
    return send(200, answer);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [MAIN], {
      timeout: 30_000,
      env: {
        PATH: process.env.PATH,
        GITHUB_API_URL: url,
        GITHUB_TOKEN: 'invented-token',
        GITHUB_REPOSITORY: 'acme/shop',
        PR_NUMBER: '7',
        EVENT_NAME: 'pull_request',
        DEEPSEEK_API_KEY: 'invented-key',
        BASE_URL: `${url}/model`,
        READ_REPOSITORIES: 'none',
        DRY_RUN: '1',
        ...env,
      },
    });
    return { github, model, printed: stdout + stderr };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const asksIssue = github => github.some(request => request.includes('/issues/59'));

const PLAIN_USER = userPrompt({
  title: PR.title,
  body: PR.body,
  repoContext: '',
  diff: '--- cart.ts\n+++ cart.ts\n@@ -1 +1 @@\n+const a = 1;\n',
  truncated: false,
  replies: [],
});

const TOOLS = ['search_text', 'list_files', 'read_file'];

test('with read-issues off no issue is asked for, and the request is unchanged (specs/003 V1)', async () => {
  const [unset, off] = await Promise.all([run(), run({ env: { READ_ISSUES: 'false' } })]);
  for (const { github, model, printed } of [unset, off]) {
    assert.ok(!asksIssue(github));
    assert.equal(model.length, 1);
    const [system, user] = model[0].messages;
    assert.ok(system.content.startsWith(systemPrompt(8)));
    assert.equal(user.content, PLAIN_USER);
    assert.doesNotMatch(JSON.stringify(model[0]), /linked_issues|issue #/);
    assert.deepEqual(
      model[0].tools.map(t => t.function.name),
      TOOLS,
    );
    assert.doesNotMatch(printed, /Linked issues/);
  }
});

test('with tools off the request has the linked issues, and nothing else new (specs/001 V6) (specs/003 V10)', async () => {
  const [off, on] = await Promise.all([
    run({ env: { MAX_TOOL_CALLS: '0' } }),
    run({ env: { MAX_TOOL_CALLS: '0', READ_ISSUES: 'true' } }),
  ]);
  assert.deepEqual(
    off.model[0].messages.map(m => m.content),
    [systemPrompt(8), PLAIN_USER],
  );
  assert.ok(on.github.includes('GET /repos/acme/shop/issues/59'));
  assert.ok(!('tools' in on.model[0]));
  const [system, user] = on.model[0].messages.map(m => m.content);
  assert.equal(system, systemPrompt(8) + ISSUES_PROMPT);
  const sent =
    '<linked_issues>\n<issue source="issue #59" state="open">\n' +
    '<issue_title>Totals are wrong</issue_title>\nThe total must include the shipping.\n' +
    '</issue>\n</linked_issues>\n\n';
  assert.ok(user.includes(sent));
  assert.equal(user.replace(sent, ''), PLAIN_USER);
  assert.match(on.printed, /Linked issues read: `#59`\./);
});

test('a quote from a linked issue blocks, and one that is not in it does not (specs/003 V8)', async () => {
  const { printed } = await run({
    env: { READ_ISSUES: 'true' },
    findings: [
      finding('issue #59', 'must include the shipping'),
      finding('issue #60', 'must include the shipping'),
      finding('issue #59', 'must include the invented tax'),
    ],
  });
  assert.match(printed, /### Blocking \(1\)\n- \*\*high\*\*: Rests on issue #59\./);
  assert.equal(printed.match(/Downgraded from blocking/g).length, 2);
});

test('an outsider’s issue reaches neither the model nor the log (specs/003 V7)', async () => {
  const { model, printed } = await run({
    env: { READ_ISSUES: 'true' },
    issue: { ...ISSUE, title: 'Invented decoy', author_association: 'NONE' },
  });
  assert.doesNotMatch(JSON.stringify(model) + printed, /decoy|shipping/);
  assert.equal(model[0].messages[1].content, PLAIN_USER);
  assert.match(printed, /Linked issues not read: `#59` \(its author is not of this repository\)/);
});

test('an issue GitHub refuses leaves the review running, without its error (specs/003 V9)', async () => {
  const { model, printed } = await run({
    env: { READ_ISSUES: 'true' },
    issue: { message: 'an invented private error' },
    status: 403,
  });
  assert.equal(model[0].messages[1].content, PLAIN_USER);
  assert.match(printed, /No issues found\./);
  assert.match(printed, /^Linked issues: 0 read, 1 left out\.$/m);
  assert.doesNotMatch(JSON.stringify(model) + printed, /invented private/);
});

const PR_REF = { ...PR, body: 'Closes #59. Supersedes #12.' };

const PULL = {
  title: 'Earlier attempt',
  state: 'closed',
  body: 'It did it this way.',
  author_association: 'MEMBER',
};

const asksPull = (github, n) => github.some(request => request.includes(`/pulls/${n}`));

const PLAIN_REF = userPrompt({
  title: PR_REF.title,
  body: PR_REF.body,
  repoContext: '',
  diff: '--- cart.ts\n+++ cart.ts\n@@ -1 +1 @@\n+const a = 1;\n',
  truncated: false,
  replies: [],
});

test('with read-pull-requests off no pull request is asked for, and the request is unchanged (specs/004 V1)', async () => {
  const [unset, off] = await Promise.all([
    run({ pr: PR_REF, routes: { '/repos/acme/shop/pulls/12': PULL } }),
    run({
      pr: PR_REF,
      routes: { '/repos/acme/shop/pulls/12': PULL },
      env: { READ_PULL_REQUESTS: 'false' },
    }),
  ]);
  for (const { github, model, printed } of [unset, off]) {
    assert.ok(!asksPull(github, 12));
    assert.ok(!asksPull(github, 59));
    const [system, user] = model[0].messages;
    assert.ok(system.content.startsWith(systemPrompt(8)));
    assert.equal(user.content, PLAIN_REF);
    assert.doesNotMatch(JSON.stringify(model[0]), /linked_pull_requests|pull request #/);
    assert.doesNotMatch(printed, /Linked pull requests/);
  }
});

test('with tools off the request has the linked pull requests, and nothing else new (specs/004 V1)', async () => {
  const { github, model, printed } = await run({
    pr: PR_REF,
    routes: { '/repos/acme/shop/pulls/12': PULL },
    env: { MAX_TOOL_CALLS: '0', READ_PULL_REQUESTS: 'true' },
  });
  assert.ok(asksPull(github, 12));
  assert.ok(asksPull(github, 59));
  assert.ok(!('tools' in model[0]));
  const [system, user] = model[0].messages.map(m => m.content);
  assert.equal(system, systemPrompt(8) + PULL_REQUESTS_PROMPT);
  const sent =
    '<linked_pull_requests>\n<pull_request source="pull request #12" state="closed">\n' +
    '<pull_request_title>Earlier attempt</pull_request_title>\nIt did it this way.\n' +
    '</pull_request>\n</linked_pull_requests>\n\n';
  assert.ok(user.includes(sent));
  assert.equal(user.replace(sent, ''), PLAIN_REF);
  assert.match(printed, /Linked pull requests read: `#12`\./);
});

test('a quote from a linked pull request blocks, and one that is not in it does not (specs/004 V8)', async () => {
  const { printed } = await run({
    pr: PR_REF,
    routes: { '/repos/acme/shop/pulls/12': PULL },
    env: { READ_PULL_REQUESTS: 'true' },
    findings: [
      finding('pull request #12', 'It did it this way.'),
      finding('pull request #12', 'an invented other sentence'),
    ],
  });
  assert.match(printed, /### Blocking \(1\)\n- \*\*high\*\*: Rests on pull request #12\./);
  assert.equal(printed.match(/Downgraded from blocking/g).length, 1);
});

test('read-repositories narrows the other repositories whose pull requests are read (specs/004 V3)', async () => {
  const pr = { ...PR, body: 'See acme/other#5.' };
  const routes = {
    '/repos/acme/other': {
      full_name: 'acme/other',
      default_branch: 'main',
      private: false,
      visibility: 'public',
    },
    '/repos/acme/other/contents/.github/deepseek-private-paths': {
      type: 'file',
      content: Buffer.from('# nothing private\n').toString('base64'),
    },
    '/repos/acme/other/pulls/5': {
      title: 'Elsewhere',
      state: 'open',
      body: 'Text.',
      author_association: 'MEMBER',
    },
  };
  const { github, model, printed } = await run({
    pr,
    routes,
    env: { READ_PULL_REQUESTS: 'true' },
  });
  assert.ok(!github.some(request => request.includes('/repos/acme/other')));
  assert.doesNotMatch(JSON.stringify(model), /Elsewhere/);
  assert.match(
    printed,
    /Linked pull requests not read: `acme\/other#5` \(the review reads no other repository\)/,
  );
});

test('a pull request GitHub refuses leaves the review running, without its error (specs/004 V9)', async () => {
  const { model, printed } = await run({
    pr: PR_REF,
    routes: {
      '/repos/acme/shop/pulls/12': ({ send }) =>
        send(500, { message: 'an invented private error' }),
    },
    env: { READ_PULL_REQUESTS: 'true' },
  });
  assert.equal(model[0].messages[1].content, PLAIN_REF);
  assert.match(printed, /No issues found\./);
  assert.match(printed, /^Linked pull requests: 0 read, 1 left out\.$/m);
  assert.doesNotMatch(JSON.stringify(model) + printed, /invented private/);
});
