// A DeepSeek review of one pull request that emulates the Claude reviewer: it
// reads the repository's own rules, reports only what a maintainer must act on,
// posts blocking findings as inline comments on the changed lines, and posts a
// check run that fails while any blocking finding remains open, so the review
// closes the loop instead of running forever.
//
// .github/workflows/deepseek-review.yml checks this folder out at its own commit
// and runs this file, so a caller's pin on the workflow pins the reviewer too:
// docs/adr/0008. No dependencies: Node runs TypeScript as it is, and its fetch
// talks to GitHub and to the model.

import { openRepository } from './github/archive.ts';
import { DIFF_CHARS, gatherRepoContext } from './material/context.ts';
import { evidenceSources, hunkRanges, joinPatches, onChangedLine } from './material/diff.ts';
import { all, github, readRepoFile } from './github/api.ts';
import { CONTEXT_CHARS, EXPLORE_MS, PROMPT_ROOM } from './model/requests.ts';
import {
  PRIVATE_PATHS_FILE,
  declaredPrivatePaths,
  hiddenPaths,
  parsePrivatePaths,
  withholdPrivate,
} from './material/private-paths.ts';
import { issueLabel, readLinkedIssues } from './material/issues.ts';
import { historyTexts, readLinkedPullRequests } from './material/pulls.ts';
import {
  ISSUES_PROMPT,
  PULL_REQUESTS_PROMPT,
  repositoriesText,
  systemPrompt,
  userPrompt,
} from './model/prompts.ts';
import {
  REPLY_EVENTS,
  collectReplies,
  earlierReview,
  findPrevious,
  markSeen,
  whyNoReview,
  whyNothingToAnswer,
} from './report/replies.ts';
import { findRepositories, parseRepositories } from './github/repositories.ts';
import { review } from './review.ts';
import { CHECK_NAME, MARKER, renderInline, renderSummary, summaryLine } from './report/summary.ts';
import { TOOL_LIMITS, createTools, maxToolCalls } from './model/tools.ts';
import type {
  ChangedFile,
  Comment,
  PullRequest,
  ReadContext,
  OtherRepositories,
  Tools,
  ModelRequest,
} from './shared/types.ts';

/** How far apart the runner's clock and GitHub's may be. */
const CLOCK_MS = 5_000;

async function main() {
  const env = process.env;
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  required('GITHUB_TOKEN');
  const repository = required('GITHUB_REPOSITORY');
  const n = required('PR_NUMBER');
  const apiKey = required('DEEPSEEK_API_KEY');
  const repo = `/repos/${repository}`;
  const model = env.MODEL || 'deepseek-flash';
  // DeepSeek reasons at `high` by default; passing it explicitly keeps the
  // review at that effort when a caller overrides the model or base-url.
  const reasoningEffort = env.REASONING_EFFORT ?? 'high';
  const maxFindings = Number(env.MAX_FINDINGS) || 8;

  const event = env.EVENT_NAME ?? '';
  const pr = await github<PullRequest>(`${repo}/pulls/${n}`);
  const refused = whyNoReview({ event, repository, pr });
  if (refused) {
    console.log(`No review: ${refused}.`);
    return;
  }
  // The event of a comment does not carry the head commit.
  const headSha = env.HEAD_SHA || pr.head.sha;

  // Taken before the replies are listed, so that one written while the model
  // thinks is left for the next review. The seconds allow for GitHub's clock.
  const readAt = new Date(Date.now() - CLOCK_MS).toISOString();
  const issueComments = await all<Comment>(`${repo}/issues/${n}/comments`);
  const lineComments = await all<Comment>(`${repo}/pulls/${n}/comments`);
  const reviews = await all<Comment>(`${repo}/pulls/${n}/reviews`);
  const previous = findPrevious(issueComments);
  const earlier = earlierReview(previous);
  const replies = collectReplies([...issueComments, ...lineComments, ...reviews], earlier?.since);
  const settled = whyNothingToAnswer({ event, headSha, earlier, replies });
  if (settled) {
    console.log(`No review: ${settled}.`);
    return;
  }
  if (!env.DRY_RUN) {
    await markSeen(replies, (comment, content) =>
      github(`${repo}/${comment}/reactions`, { method: 'POST', body: { content } }),
    );
  }

  // A private file is listed by name only: its patch is withheld here, before
  // anything that sends text to the model reads it.
  const declared = (await readRepoFile(repository, PRIVATE_PATHS_FILE, headSha)).trim();
  const declaredPaths = declaredPrivatePaths(declared);
  if (declared && !declaredPaths)
    throw new Error(`${PRIVATE_PATHS_FILE} uses a pattern the review cannot match`);
  const privatePaths = [
    ...parsePrivatePaths(env.PRIVATE_PATHS),
    ...(declaredPaths ? [PRIVATE_PATHS_FILE, ...declaredPaths] : []),
  ];
  const files = withholdPrivate(await all<ChangedFile>(`${repo}/pulls/${n}/files`), privatePaths);
  const maxDiffChars = Number(env.MAX_DIFF_CHARS) || DIFF_CHARS;
  const { diff, truncated } = joinPatches(files, maxDiffChars);
  const context = {
    ...(await gatherRepoContext(repository, headSha, pr, { files, privatePaths })),
    withheld: files.filter(f => f.private).map(f => f.filename),
  };
  const app =
    env.APP_ID && env.APP_PRIVATE_KEY
      ? { id: env.APP_ID.trim(), privateKey: env.APP_PRIVATE_KEY }
      : undefined;
  // Off unless the caller turned it on: nothing can tell whether an issue holds
  // private data.
  const issues =
    env.READ_ISSUES === 'true'
      ? await readLinkedIssues({ repository, pr, caller: pr.base?.repo })
      : undefined;
  const linked = issues?.read ?? [];
  if (issues) console.log(`Linked issues: ${linked.length} read, ${issues.left.length} left out.`);
  // Off unless the caller turned it on, for the same reason: a pull request's
  // text is outside `private-paths`. `read-repositories` narrows the other
  // repositories it may read, as it does for the code tools.
  const { off, only } = parseRepositories(env.READ_REPOSITORIES);
  const pulls =
    env.READ_PULL_REQUESTS === 'true'
      ? await readLinkedPullRequests({
          repository,
          texts: historyTexts(pr, [...issueComments, ...lineComments, ...reviews]),
          caller: pr.base?.repo,
          app,
          repositories: { off, only },
        })
      : undefined;
  const related = pulls?.read ?? [];
  if (pulls)
    console.log(`Linked pull requests: ${related.length} read, ${pulls.left.length} left out.`);
  const request: ModelRequest = {
    baseUrl: env.BASE_URL || 'https://api.deepseek.com',
    apiKey,
    model,
    reasoningEffort,
    system:
      systemPrompt(maxFindings) +
      (linked.length ? ISSUES_PROMPT : '') +
      (related.length ? PULL_REQUESTS_PROMPT : ''),
    user: userPrompt({
      title: pr.title,
      body: pr.body,
      repoContext: context.text,
      diff,
      truncated,
      previous: previous?.body,
      sameCommit: REPLY_EVENTS.has(event) && !!earlier?.sha && headSha.startsWith(earlier.sha),
      replies,
      issues: linked,
      pulls: related,
    }),
  };
  const sources = evidenceSources(context.sources, files, maxDiffChars);
  for (const i of linked) sources.set(issueLabel(i.number), `${i.title}\n${i.text}`);
  for (const p of related) sources.set(p.source, `${p.title}\n${p.text}`);
  const calls = maxToolCalls(env.MAX_TOOL_CALLS);
  let tools: Tools | undefined;
  let others: OtherRepositories | undefined;
  const signal = AbortSignal.timeout(EXPLORE_MS);
  if (calls) {
    const own = openRepository({
      name: repository,
      sha: headSha,
      hidden: hiddenPaths(files, privatePaths),
      own: true,
      signal,
    });
    // The owner is the one of the repository the event is about, from GitHub's
    // record of it: nothing the pull request says can change it.
    const caller = { ...pr.base?.repo, full_name: repository };
    if (!off) others = await findRepositories({ caller, only, app, signal });
    const sent = request.system + request.user + repositoriesText(others?.available ?? []);
    const room = CONTEXT_CHARS - sent.length - PROMPT_ROOM;
    tools = createTools(own, {
      others,
      limits: {
        ...TOOL_LIMITS,
        calls,
        totalChars: Math.max(0, Math.min(TOOL_LIMITS.totalChars, room)),
      },
      signal,
    });
  }
  const { findings, verdict, retriedAt, explored, stopped } = await review(request, {
    tools,
    sources,
    maxFindings,
    signal,
  });
  const read: ReadContext = {
    ...context,
    explored,
    stopped,
    refused: others?.refused,
    note: others?.note,
    issues,
    pulls,
  };
  const summary = renderSummary({
    findings,
    verdict,
    sha: headSha,
    model,
    truncated,
    ...(retriedAt ? { retriedAt } : {}),
    context: read,
    readAt,
  });
  const blocking = findings.filter(f => f.blocking);

  if (env.DRY_RUN) {
    console.log(`${summary}\n\n(dry run: ${replies.length} replies read; nothing posted)`);
    return;
  }

  // Inline comments for blocking findings, once each per (file, line).
  if (blocking.length) {
    const ranges = hunkRanges(files);
    const existing = (await all<Comment>(`${repo}/pulls/${n}/comments`)).filter(
      c => c.user?.type === 'Bot' && c.body?.includes(MARKER),
    );
    const posted = new Set(existing.map(c => `${c.path}:${c.line ?? c.original_line ?? ''}`));
    for (const f of blocking) {
      if (!onChangedLine(ranges, f.file, f.line)) continue;
      if (posted.has(`${f.file}:${f.line}`)) continue;
      try {
        await github(`${repo}/pulls/${n}/comments`, {
          method: 'POST',
          body: {
            body: renderInline(f),
            commit_id: headSha,
            path: f.file,
            line: f.line,
            side: 'RIGHT',
          },
        });
        posted.add(`${f.file}:${f.line}`);
      } catch (error) {
        // A line that slipped outside a hunk is dropped from the diff, not the
        // summary; the summary carries it regardless.
        if (!/422/.test(String((error as Error).message))) throw error;
      }
    }
  }

  // The summary, as a new comment on every review: never an edit of the earlier one,
  // since an agent watching the pull request is notified of new comments but not of
  // edits. The next review reads the last of them as its earlier review.
  await github(`${repo}/issues/${n}/comments`, { method: 'POST', body: { body: summary } });

  // The check run closes the loop: it is green when nothing blocks the merge.
  const conclusion = blocking.length ? 'failure' : 'success';
  const title = blocking.length
    ? `${blocking.length} blocking finding${blocking.length === 1 ? '' : 's'}`
    : 'No blocking findings';
  const lines = blocking.map(f => summaryLine(f)).join('\n');
  await github(`${repo}/check-runs`, {
    method: 'POST',
    body: {
      name: CHECK_NAME,
      head_sha: headSha,
      status: 'completed',
      conclusion,
      output: { title, summary: lines || 'Clean.' },
    },
  });

  console.log(
    `${findings.length} finding(s), ${blocking.length} blocking; check run ${conclusion}.`,
  );
}

main().catch((error: unknown) => {
  console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
