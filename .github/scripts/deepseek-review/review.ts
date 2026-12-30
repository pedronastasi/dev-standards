// One review: explored with tools when there are any, asked for again when needed.

import { parseReview, withoutCopies } from './report/findings.ts';
import { REVIEW_MS, ask, explore } from './model/requests.ts';
import { EXPLORED_PROMPT, exploredText, repositoriesText, toolsPrompt } from './model/prompts.ts';
import type { Review, ParseReview, Texts, Log, Tools, ModelRequest } from './shared/types.ts';

/**
 * Asks for a review and parses it, once more when the answer cannot be used.
 * DeepSeek's JSON mode answers blank spaces when the model wrote something
 * that is not JSON, and an answer cut at the output limit does not parse. The
 * second request therefore drops JSON mode, and reasons at `low` so that more
 * of the limit is left for the answer. Returns the review, and `retriedAt`
 * with the second request's effort when it was needed.
 *
 * What went wrong is logged as counts and the stop reason, never as the
 * answer's text: that may quote a private repository. The two requests share
 * `budgetMs`, two parts to one: 30 and 15 minutes when nothing was explored.
 */
export async function askForReview(
  request: ModelRequest,
  parse: ParseReview,
  log: Log = console.log,
  budgetMs = REVIEW_MS,
): Promise<Review> {
  const { reasoningEffort } = request;
  const lower = !reasoningEffort || reasoningEffort === 'none' ? reasoningEffort : 'low';
  const attempts = [
    { reasoningEffort, jsonMode: true, timeoutMs: Math.round((budgetMs * 2) / 3) },
    { reasoningEffort: lower, jsonMode: false, timeoutMs: Math.round(budgetMs / 3) },
  ];
  let why = '';
  for (const [i, attempt] of attempts.entries()) {
    const answer = await ask({ ...request, ...attempt });
    const { text, finishReason, usage } = answer;
    try {
      const review = parse(text);
      return i === 0 ? review : { ...review, retriedAt: lower || 'default' };
    } catch {
      why =
        `stop reason ${finishReason}, ${text.trim().length} characters, ` +
        `${usage.completion_tokens ?? '?'} output tokens, ` +
        `${usage.completion_tokens_details?.reasoning_tokens ?? '?'} of them reasoning`;
      log(`Attempt ${i + 1} of ${attempts.length} gave no usable review: ${why}.`);
    }
  }
  throw new Error(`the model did not answer with JSON (${why})`);
}

/**
 * The review: explored with tools when there are any, else, or when that ends
 * without one, asked for in a single request that carries what they returned.
 * `sources` is what the model was given besides. Returns the review and, for
 * the summary, what was read with tools and why exploring stopped early.
 */
export async function review(
  request: ModelRequest,
  {
    tools,
    sources,
    maxFindings,
    signal,
    log = console.log,
  }: {
    tools?: Tools | undefined;
    sources: Texts;
    maxFindings: number;
    signal?: AbortSignal;
    log?: Log;
  },
): Promise<Review & { explored: string[]; stopped: string }> {
  const started = Date.now();
  const parse = (text: string) => {
    const all = new Map(sources);
    for (const [path, body] of tools?.material ?? [])
      all.set(path, all.has(path) ? `${all.get(path)}\n${body}` : body);
    const parsed = parseReview(text, maxFindings, all);
    if (!tools) return parsed;
    const foreign = new Map([...tools.material].filter(([label]) => tools.foreign.has(label)));
    const ours = [...all].filter(([label]) => !foreign.has(label)).map(([, body]) => body);
    return withoutCopies(parsed, foreign, ours);
  };
  if (!tools) return { ...(await askForReview(request, parse, log)), explored: [], stopped: '' };

  const asked = {
    ...request,
    system: request.system + toolsPrompt(tools.own.name, tools.available.length > 0, tools.limits),
    user: request.user + repositoriesText(tools.available),
  };
  const outcome = await explore(asked, tools, parse, { signal, log });
  const plain = tools.results.length
    ? {
        ...request,
        system: request.system + EXPLORED_PROMPT,
        user: request.user + exploredText(tools.results),
      }
    : request;
  const answer =
    outcome.review ?? (await askForReview(plain, parse, log, REVIEW_MS - (Date.now() - started)));
  return { ...answer, explored: [...tools.material.keys()], stopped: outcome.stopped ?? '' };
}
