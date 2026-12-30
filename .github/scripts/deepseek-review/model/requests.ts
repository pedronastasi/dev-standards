// Requests to the model's API.

import type {
  Review,
  ParseReview,
  Log,
  Tools,
  ModelRequest,
  ModelMessage,
  ModelAnswer,
} from '../shared/types.ts';

/** What exploring gives: a review, or why there is none. */
type Explored = { review?: Review; stopped?: string };

/**
 * The output limit sent with a review: 384K, the most DeepSeek accepts. Unset,
 * it allows 64K when the model reasons, and a review of a large change may
 * need more than that. A higher value is refused with a 400.
 */
export const MAX_OUTPUT_TOKENS = 393_216;

const MINUTE = 60 * 1000;

/** The model's context, in characters: 1M tokens less the longest answer, at 2 a token. */
export const CONTEXT_CHARS = (1_000_000 - MAX_OUTPUT_TOKENS) * 2;

/** Characters kept for what tools add around their results: instructions, calls and notes. */
export const PROMPT_ROOM = 25_000;

/** The output limit of a request made while exploring; what it leaves holds earlier reasoning. */
const EXPLORE_OUTPUT_TOKENS = 65_536;

/** How long the model may explore, and how long a review may take in all. */
export const EXPLORE_MS = 15 * MINUTE;

export const REVIEW_MS = 45 * MINUTE;

const post = (
  { baseUrl, apiKey }: Pick<ModelRequest, 'baseUrl' | 'apiKey'>,
  body: object,
  signal: AbortSignal | undefined,
) =>
  fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });

/**
 * Lets the model call the tools until it answers with a review. Returns the
 * review, or why there is none: a limit, an endpoint that refuses tools, a
 * failed request, an answer that cannot be read. It never throws, since the
 * review can still be asked for without tools.
 *
 * DeepSeek refuses a request with tools that leaves out the reasoning of an
 * earlier answer, so each answer goes back whole. JSON mode is not asked for:
 * its documentation does not say that it works together with tools.
 */
export async function explore(
  request: ModelRequest,
  tools: Tools,
  parse: ParseReview,
  { signal, log = console.log }: { signal?: AbortSignal | undefined; log?: Log } = {},
): Promise<Explored> {
  const { model, reasoningEffort, system, user } = request;
  const messages: object[] = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  const tokens = { input: 0, cached: 0, output: 0 };
  let requests = 0;
  const run = async (): Promise<Explored> => {
    for (;;) {
      const reached = tools.limitReached();
      if (reached) return { stopped: reached };
      let message: ModelMessage | undefined;
      try {
        requests++;
        const res = await post(
          request,
          {
            model,
            messages,
            tools: tools.definitions,
            ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
            max_tokens: EXPLORE_OUTPUT_TOKENS,
          },
          signal,
        );
        if (!res.ok) return { stopped: `the model's API answered ${res.status} to a tool request` };
        const data = (await res.json()) as ModelAnswer;
        tokens.input += data.usage?.prompt_tokens ?? 0;
        tokens.cached += data.usage?.prompt_cache_hit_tokens ?? 0;
        tokens.output += data.usage?.completion_tokens ?? 0;
        message = data.choices?.[0]?.message;
      } catch {
        return { stopped: tools.limitReached() || 'a request to the model failed' };
      }
      const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
      if (!calls.length) {
        try {
          return { review: parse(message?.content ?? '') };
        } catch {
          return { stopped: 'the answer could not be read' };
        }
      }
      messages.push({ ...message, role: 'assistant' });
      for (const call of calls) {
        const content = await tools.run(call.function?.name, call.function?.arguments);
        messages.push({ role: 'tool', tool_call_id: call.id, content });
      }
    }
  };
  const outcome = await run();
  // Counts only: a path, a query or a result may name what a repository keeps private.
  log(
    `Exploring: ${requests} requests, ${tools.used.calls} tool calls returning ` +
      `${tools.used.chars} characters; ${tokens.input} input tokens (${tokens.cached} cached), ` +
      `${tokens.output} output.${outcome.stopped ? ` Stopped: ${outcome.stopped}.` : ''}`,
  );
  return outcome;
}

/** An API error's kind, without its message: that may repeat what was sent. */
async function errorKind(res: Response) {
  const { error } = (await res.json().catch(() => ({}))) as {
    error?: { type?: unknown; code?: unknown };
  };
  const kind = [error?.type, error?.code].find(k => /^[\w.-]{1,60}$/.test(String(k ?? '')));
  return kind ? ` (${kind})` : '';
}

/** One request: the answer's text, why the model stopped, and the tokens used. */
export async function ask({
  baseUrl,
  apiKey,
  model,
  reasoningEffort,
  system,
  user,
  jsonMode = true,
  timeoutMs = 30 * MINUTE,
}: ModelRequest & { jsonMode?: boolean; timeoutMs?: number }) {
  const signal = AbortSignal.timeout(timeoutMs);
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  const effort = reasoningEffort ? { reasoning_effort: reasoningEffort } : {};
  const limit = { max_tokens: MAX_OUTPUT_TOKENS };
  const json = jsonMode ? { temperature: 0, response_format: { type: 'json_object' } } : {};
  const send = (body: object) => post({ baseUrl, apiKey }, body, signal);
  let res = await send({ model, messages, ...effort, ...limit, ...json });
  // An endpoint may refuse temperature, JSON mode or this output limit; the
  // prompt still asks for JSON.
  if (res.status === 400) res = await send({ model, messages, ...effort });
  if (!res.ok) throw new Error(`model API: ${res.status}${await errorKind(res)}`);
  const data = (await res.json()) as ModelAnswer;
  const choice = data.choices?.[0];
  return {
    text: choice?.message?.content ?? '',
    finishReason: choice?.finish_reason ?? 'unknown',
    usage: data.usage ?? {},
  };
}
