// What a repository keeps private, and so never reaches the model (C4).

import type { ChangedFile } from '../shared/types.ts';

/**
 * The caller's private paths, one per line or comma-separated: a folder
 * (`config/`), a file (`config/prompt.md`) or a glob (`*.secret.json`, where
 * `*` stays within a folder and `**` crosses folders).
 */
export function parsePrivatePaths(text: string | undefined) {
  return String(text ?? '')
    .split(/[\n,]/)
    .map(p => p.trim().replace(/^(?:\.?\/)+/, ''))
    .filter(p => p && !p.startsWith('#'));
}

/** Where a repository declares its own private paths, for whoever reviews with its code. */
export const PRIVATE_PATHS_FILE = '.github/deepseek-private-paths';

/**
 * The private paths a repository's own file declares; undefined when that
 * cannot be known: no text at all, or a pattern isPrivate does not match.
 */
export function declaredPrivatePaths(text: string | undefined) {
  if (!String(text ?? '').trim()) return undefined;
  const paths = parsePrivatePaths(text);
  return paths.some(p => /[!?[\]{}\\]/.test(p)) ? undefined : paths;
}

const globToRegExp = (glob: string) =>
  new RegExp(
    `^${glob
      .split(/(\*\*\/|\*\*|\*)/)
      .map(part =>
        part === '**/'
          ? '(?:.*/)?'
          : part === '**'
            ? '.*'
            : part === '*'
              ? '[^/]*'
              : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'),
      )
      .join('')}$`,
  );

/** Whether a path is under one of the private paths. */
export function isPrivate(path: string, privatePaths: string[]) {
  return privatePaths.some(p =>
    p.includes('*')
      ? globToRegExp(p).test(path)
      : p.endsWith('/')
        ? path.startsWith(p)
        : path === p || path.startsWith(`${p}/`),
  );
}

/**
 * The changed files with a private one's patch withheld: it is listed by name
 * only, and marked so nothing reads it later.
 */
export function withholdPrivate(files: ChangedFile[], privatePaths: string[]): ChangedFile[] {
  return files.map(f =>
    isPrivate(f.filename, privatePaths) ||
    (f.previous_filename && isPrivate(f.previous_filename, privatePaths))
      ? { ...f, patch: undefined, private: true }
      : f,
  );
}

/**
 * Whether a path is hidden from the model: under a private path, or either name
 * of a withheld file. One renamed out of a private path carries private content
 * to a path no pattern matches.
 */
export function hiddenPaths(files: ChangedFile[], privatePaths: string[]) {
  const withheld = new Set(
    files.filter(f => f.private).flatMap(f => [f.filename, f.previous_filename].filter(Boolean)),
  );
  return (path: string) => withheld.has(path) || isPrivate(path, privatePaths);
}
