// The changed files: their patches, what the model saw of them, and their lines.

import type { Texts, ChangedFile, LineRange } from '../shared/types.ts';

/** A patch as the new file's text around the change: no hunk headers, no +/- markers. */
export function patchText(patch: string | undefined) {
  return (patch ?? '')
    .split('\n')
    .filter(line => !line.startsWith('@@') && !line.startsWith('\\'))
    .map(line => line.slice(1))
    .join('\n');
}

const PRIVATE_PATCH = '(private: its content is withheld from review)';

/** What the diff shows for a file: its patch, or why there is none. */
const shownPatch = (f: ChangedFile) =>
  f.private ? PRIVATE_PATCH : (f.patch ?? '(no textual diff: binary or too large)');

/** The changed files' patches as one diff, cut at maxChars. */
export function joinPatches(files: ChangedFile[], maxChars: number) {
  let diff = '';
  for (const f of files) {
    const patch = shownPatch(f);
    diff += `--- ${f.previous_filename ?? f.filename}\n+++ ${f.filename}\n${patch}\n`;
  }
  return diff.length > maxChars
    ? { diff: diff.slice(0, maxChars), truncated: true }
    : { diff, truncated: false };
}

/**
 * What a finding may quote as evidence: the repo context files as sent, and of
 * each changed file only the part of its patch that fit in the diff joinPatches
 * sent. A file that is both keeps both texts.
 */
export function evidenceSources(
  contextSources: Texts,
  files: ChangedFile[],
  maxChars: number,
): Texts {
  const sources = new Map(contextSources);
  let left = maxChars;
  for (const f of files) {
    if (left <= 0) break;
    const header = `--- ${f.previous_filename ?? f.filename}\n+++ ${f.filename}\n`;
    const patch = shownPatch(f);
    const sent = f.patch ? f.patch.slice(0, Math.max(0, left - header.length)) : '';
    left -= header.length + patch.length + 1;
    if (!sent) continue;
    const text = patchText(sent);
    sources.set(f.filename, sources.has(f.filename) ? `${sources.get(f.filename)}\n${text}` : text);
  }
  return sources;
}

/** New-side line ranges of each file's hunks, so an inline comment lands on a changed line. */
export function hunkRanges(files: ChangedFile[]) {
  const map = new Map<string, LineRange[]>();
  for (const f of files) {
    const ranges: LineRange[] = [];
    for (const line of (f.patch ?? '').split('\n')) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (m) {
        const start = Number(m[1]);
        const count = m[2] ? Number(m[2]) : 1;
        ranges.push({ start, end: start + count - 1 });
      }
    }
    map.set(f.filename, ranges);
  }
  return map;
}

/** Whether a file:line lies inside a changed hunk, so it can carry an inline comment. */
export function onChangedLine(
  ranges: Map<string, LineRange[]>,
  file: string,
  line: number | undefined,
): line is number {
  if (!file || line === undefined || !Number.isInteger(line) || line < 1) return false;
  const list = ranges.get(file) ?? [];
  return list.some(({ start, end }) => line >= start && line <= end);
}
