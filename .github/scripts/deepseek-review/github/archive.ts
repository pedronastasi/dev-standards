// A repository's files at one commit, held in memory. It knows nothing of a pull
// request or of the model's API, and neither do repositories.ts and model/tools.ts, so
// another agent can use the three.

import { gunzipSync } from 'node:zlib';
import { apiHeaders, apiUrl } from './api.ts';
import type { Files, Repository } from '../shared/types.ts';

/** An error whose message is ours, so it is safe to show the model. */
export class ToolError extends Error {}

const ARCHIVE_BYTES = 200 * 1024 * 1024;

const UNPACKED_BYTES = 500 * 1024 * 1024;

/**
 * The regular files of a tar archive from GitHub, path → bytes, without the
 * folder GitHub wraps them in. Symlinks, submodules and paths with `.`, `..` or
 * `.git` in them are left out.
 */
export function readTar(tar: Buffer): Files {
  const files: Files = new Map();
  const field = (at: number, length: number) => {
    const bytes = tar.subarray(at, at + length);
    const end = bytes.indexOf(0);
    return bytes.toString('utf8', 0, end < 0 ? length : end);
  };
  let longPath = '';
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = parseInt(field(at + 124, 12), 8) || 0;
    const type = field(at + 156, 1);
    const prefix = field(at + 345, 155);
    const name = longPath || (prefix ? `${prefix}/` : '') + field(at, 100);
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      longPath = paxPath(body);
      continue;
    }
    if (type === 'g') continue;
    longPath = '';
    const path = name.split('/').slice(1).join('/');
    if ((type === '0' || type === '') && isPlainPath(path)) files.set(path, body);
  }
  return files;
}

/** The path in a pax header, whose records read `<length> <key>=<value>\n`. */
function paxPath(body: Buffer) {
  for (let at = 0; at < body.length;) {
    const space = body.indexOf(' ', at);
    const length = Number(body.toString('utf8', at, space));
    if (space < 0 || !(length > 0)) break;
    const record = body.toString('utf8', space + 1, at + length - 1);
    if (record.startsWith('path=')) return record.slice('path='.length);
    at += length;
  }
  return '';
}

export const isPlainPath = (path: string) =>
  path !== '' &&
  !/[\\\u0000-\u001f]/.test(path) &&
  path.split('/').every(part => part && part !== '.' && part !== '..' && !/^\.git$/i.test(part));

/** A repository's archive at a commit, unpacked in memory. */
async function readArchive(
  repo: string,
  sha: string,
  token: string | undefined,
  signal: AbortSignal | undefined,
) {
  const res = await fetch(apiUrl(`/repos/${repo}/tarball/${sha}`), {
    headers: apiHeaders(token),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok || !res.body) throw new ToolError('The repository could not be downloaded.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > ARCHIVE_BYTES) throw new ToolError('The repository is too large to read.');
    chunks.push(chunk);
  }
  return readTar(gunzipSync(Buffer.concat(chunks), { maxOutputLength: UNPACKED_BYTES }));
}

/**
 * A repository the tools may read. Its archive is fetched once, on first use,
 * and hidden files are dropped before any tool sees it.
 */
export function openRepository({
  name,
  sha,
  token,
  hidden,
  own = false,
  signal,
}: {
  name: string;
  sha: string;
  token?: string | undefined;
  hidden: (path: string) => boolean;
  own?: boolean;
  signal?: AbortSignal | undefined;
}): Repository {
  let files: Promise<Files> | undefined;
  return {
    name,
    own,
    files: () =>
      (files ??= readArchive(name, sha, token, signal).then(
        all => new Map([...all].filter(([path]) => !hidden(path))),
      )),
  };
}
