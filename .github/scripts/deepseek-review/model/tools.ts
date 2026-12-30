// The three read-only tools the model may call: specs/001-the-reviewer-explores-code.md.

import { ToolError, isPlainPath } from '../github/archive.ts';
import { sameName } from '../github/repositories.ts';
import { LOCKFILE } from '../shared/text.ts';
import type {
  Texts,
  Files,
  Repository,
  OtherRepositories,
  ToolLimits,
  ToolResult,
  Tools,
} from '../shared/types.ts';

type Argument = Record<string, unknown>;

type Tool = {
  description: string;
  properties: Record<string, object>;
  required: string[];
  run: (
    files: Files,
    args: Argument,
    room: number,
  ) => { text: string; material: [string, string][] };
};

/** How much one review may explore: calls, characters per call and in all, other repositories. */
export const TOOL_LIMITS: Required<ToolLimits> = {
  calls: 40,
  callChars: 30_000,
  totalChars: 200_000,
  repositories: 5,
};

const MAX_MATCHES = 100;

const MATCH_CHARS = 300;

/** With less room than this a result is not worth a call. */
const MIN_ROOM = 1000;

const NOT_AVAILABLE = 'is not available: it does not exist, or is withheld from review.';

/** A path argument, checked; '' is the repository's root. */
function pathArgument(value: unknown) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ToolError('path must be text.');
  const path = value.replace(/^\.\//, '').replace(/\/$/, '');
  if (path === '' || path === '.') {
    if (value.startsWith('/')) throw new ToolError('path must be relative to the repository.');
    return '';
  }
  if (!isPlainPath(path))
    throw new ToolError('path must be a plain path relative to the repository, without `..`.');
  return path;
}

function lineArgument(value: unknown, name: string) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    throw new ToolError(`${name} must be a whole number from 1.`);
  return value;
}

const isText = (bytes: Buffer) => !bytes.subarray(0, 8000).includes(0);

const isUnder = (path: string, folder: string) =>
  !folder || path === folder || path.startsWith(`${folder}/`);

/**
 * Each tool takes the visible files, the arguments and the room left, and
 * returns its text with the file text in it, as [path, text] pairs.
 */
const TOOLS: Record<string, Tool> = {
  search_text: {
    description:
      'Find lines holding a literal text, case-sensitive, in the text files of a repository.',
    properties: {
      query: { type: 'string', description: 'The text to find, on one line. Not a pattern.' },
      path: { type: 'string', description: 'A folder or file to search in; default everything.' },
    },
    required: ['query'],
    run(files, args, room) {
      const { query } = args;
      if (typeof query !== 'string' || query.trim().length < 2 || query.length > 200)
        throw new ToolError('query must be 2 to 200 characters of text.');
      if (/[\r\n]/.test(query)) throw new ToolError('query must be on one line.');
      const folder = pathArgument(args.path);
      const lines: string[] = [];
      const material: [string, string][] = [];
      let used = 0;
      const done = (more: boolean) => ({
        text: lines.length
          ? `${lines.join('\n')}${more ? '\n(There are more matches; narrow the search.)' : ''}`
          : 'No matches.',
        material,
      });
      for (const [path, bytes] of files) {
        if (!isUnder(path, folder) || LOCKFILE.test(path)) continue;
        if (!bytes.includes(query) || !isText(bytes)) continue;
        const found: string[] = [];
        for (const [i, line] of bytes.toString('utf8').split('\n').entries()) {
          const at = line.indexOf(query);
          if (at < 0) continue;
          const from = line.length > MATCH_CHARS ? Math.max(0, at - 50) : 0;
          const shown = line.slice(from, from + MATCH_CHARS);
          const entry = `${path}:${i + 1}: ${shown}`;
          if (lines.length >= MAX_MATCHES || used + entry.length > room) {
            if (found.length) material.push([path, found.join('\n')]);
            return done(true);
          }
          lines.push(entry);
          found.push(shown);
          used += entry.length + 1;
        }
        if (found.length) material.push([path, found.join('\n')]);
      }
      return done(false);
    },
  },
  list_files: {
    description: 'List the files and folders directly in a folder. A folder ends in "/".',
    properties: {
      path: { type: 'string', description: 'The folder; default the root of the repository.' },
    },
    required: [],
    run(files, args, room) {
      const folder = pathArgument(args.path);
      const start = folder ? folder.length + 1 : 0;
      const entries = new Set<string>();
      for (const path of files.keys()) {
        if (folder && !path.startsWith(`${folder}/`)) continue;
        const [name, ...rest] = path.slice(start).split('/');
        entries.add(rest.length ? `${name}/` : name);
      }
      if (!entries.size) throw new ToolError(`The folder ${folder || '/'} ${NOT_AVAILABLE}`);
      const text = [...entries].sort().join('\n');
      return {
        text: text.length > room ? `${text.slice(0, room)}\n(Cut to fit.)` : text,
        material: [],
      };
    },
  },
  read_file: {
    description: 'Read a text file, whole or a range of its lines.',
    properties: {
      path: { type: 'string', description: 'The file.' },
      start_line: { type: 'integer', description: 'The first line to read; default 1.' },
      end_line: { type: 'integer', description: 'The last line to read; default the last one.' },
    },
    required: ['path'],
    run(files, args, room) {
      const path = pathArgument(args.path);
      const bytes = files.get(path);
      if (!bytes) throw new ToolError(`The file ${path || '/'} ${NOT_AVAILABLE}`);
      if (!isText(bytes)) throw new ToolError(`The file ${path} is not text.`);
      const lines = bytes.toString('utf8').split('\n');
      const start = lineArgument(args.start_line, 'start_line') ?? 1;
      const end = Math.min(lineArgument(args.end_line, 'end_line') ?? lines.length, lines.length);
      if (start > end) throw new ToolError(`No such lines: ${path} has ${lines.length}.`);
      const wanted = lines.slice(start - 1, end).join('\n');
      let body = wanted;
      if (wanted.length > room) {
        // Cut at a line's end, unless the first line alone is too long.
        const cut = wanted.lastIndexOf('\n', room);
        body = wanted.slice(0, cut > 0 ? cut : room);
      }
      const last = start + body.split('\n').length - 1;
      const note = body.length < wanted.length ? `, cut to fit after line ${last}` : '';
      return {
        text: `${path}, lines ${start} to ${last} of ${lines.length}${note}:\n${body}`,
        material: [[path, body]],
      };
    },
  },
};

/**
 * The tools over one repository, the default, and over `others`, as
 * findRepositories gives them: each is opened when a call first names it, up to
 * the limit. `run` answers one call and never throws; `material` is every file text returned so
 * far, by path, or by `owner/name:path` for a repository that is not `own`.
 */
export function createTools(
  own: Repository,
  {
    others,
    limits = TOOL_LIMITS,
    signal,
  }: {
    others?: OtherRepositories | undefined;
    limits?: ToolLimits;
    signal?: AbortSignal | undefined;
  } = {},
): Tools {
  const material: Texts = new Map();
  /** The labels in `material` that come from a repository that is not `own`. */
  const foreign = new Set<string>();
  const results: ToolResult[] = [];
  const used = { calls: 0, chars: 0 };
  const available = others?.available ?? [];
  /** Each other repository a call named, by name: the promise of opening it. */
  const opening = new Map<string, Promise<Repository>>();
  let opened = 0;

  async function open(name: string) {
    if (!others) throw new ToolError('That repository is not one this review may read.');
    const max = limits.repositories ?? TOOL_LIMITS.repositories;
    if (opened >= max) throw others.refuse(name, `the limit of ${max} repositories was reached`);
    const repo = await others.open(name);
    opened++;
    return repo;
  }

  function repositoryNamed(name: unknown) {
    if (name === undefined || name === null || sameName(name, own.name)) return own;
    const known = available.find(r => sameName(r.name, name))?.name;
    if (!known) throw new ToolError('That repository is not one this review may read.');
    if (!opening.has(known)) opening.set(known, open(known));
    return opening.get(known) as Promise<Repository>;
  }

  /** Which limit was reached, or '' while there is room. */
  const limitReached = () => {
    if (limits.totalChars < MIN_ROOM) return 'the pull request left no room to read more';
    if (used.calls >= limits.calls) return `its limit of ${limits.calls} tool calls was reached`;
    if (limits.totalChars - used.chars < MIN_ROOM) return 'its limit of text to read was reached';
    return signal?.aborted ? 'its time ran out' : '';
  };

  async function answer(name: string | undefined, json: string | undefined, room: number) {
    const tool = Object.hasOwn(TOOLS, String(name)) ? TOOLS[String(name)] : undefined;
    if (!tool) throw new ToolError('There is no such tool.');
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(json || '{}');
    } catch {
      throw new ToolError('The arguments are not JSON.');
    }
    if (!args || typeof args !== 'object' || Array.isArray(args))
      throw new ToolError('The arguments must be an object.');
    const repo = await repositoryNamed(args.repository);
    const result = tool.run(await repo.files(), args, room);
    for (const [path, text] of result.material) {
      const label = repo.own ? path : `${repo.name}:${path}`;
      if (!repo.own) foreign.add(label);
      material.set(label, material.has(label) ? `${material.get(label)}\n${text}` : text);
    }
    return repo.own ? result.text : `In ${repo.name}:\n${result.text}`;
  }

  return {
    definitions: Object.entries(TOOLS).map(([name, tool]) => ({
      type: 'function',
      function: {
        name,
        description: tool.description,
        parameters: {
          type: 'object',
          properties: {
            ...tool.properties,
            ...(available.length
              ? {
                  repository: {
                    type: 'string',
                    description: `One of <repositories>, as owner/name; default ${own.name}.`,
                  },
                }
              : {}),
          },
          required: tool.required,
        },
      },
    })),
    own,
    available,
    material,
    foreign,
    results,
    used,
    limits,
    limitReached,
    async run(name, json) {
      const reached = limitReached();
      if (reached) return `Not run: ${reached}. Answer with what you have.`;
      used.calls++;
      const room = Math.min(limits.callChars, limits.totalChars - used.chars);
      let text: string;
      try {
        text = await answer(name, json, room);
      } catch (error) {
        // Any other error may quote GitHub, the network or a file.
        text = error instanceof ToolError ? error.message : 'The tool failed.';
      }
      used.chars += text.length;
      results.push({ call: `${name} ${String(json ?? '').slice(0, 300)}`, text });
      const left = Math.max(0, limits.totalChars - used.chars);
      return `${text}\n\n(Left: ${limits.calls - used.calls} calls, ${left} characters.)`;
    },
  };
}

/** The caller's limit of tool calls: 0 turns the tools off, unset means the default. */
export function maxToolCalls(value: string | undefined) {
  const calls = Number(value);
  return String(value ?? '').trim() === '' || !Number.isFinite(calls)
    ? TOOL_LIMITS.calls
    : Math.max(0, Math.floor(calls));
}
