// The model's answer, checked. A finding blocks only with evidence: a quote that
// is found, word for word, in a file the model was given. One resting on what the
// model recalls of a library or a vendor's API is downgraded to non-blocking.

import { squash } from '../shared/text.ts';
import type { Review, Texts } from '../shared/types.ts';

/** A finding as the model wrote it, so any part may be missing or wrong. */
type RawFinding = {
  severity?: unknown;
  file?: unknown;
  line?: unknown;
  problem?: unknown;
  fix?: unknown;
  evidence?: Evidence | null;
};

type Evidence = { source?: unknown; quote?: unknown };

/** Severities that block the merge; anything else is advisory. */
export const BLOCKING = new Set(['critical', 'high', 'blocking', 'blocker']);

export function isBlocking(severity: unknown) {
  return BLOCKING.has(String(severity).toLowerCase());
}

/**
 * Whether a finding's evidence is in the material the model was given: its
 * source is one of `sources` (path → text) and its quote appears there, spaces
 * aside. This proves the quote exists, not that it proves the point.
 */
export function hasEvidence(evidence: Evidence | null | undefined, sources: Texts) {
  const source = typeof evidence?.source === 'string' ? evidence.source.trim() : '';
  const quote = squash(evidence?.quote);
  if (!source || source === 'outside' || quote.length < 8 || !sources.has(source)) return false;
  return squash(sources.get(source)).includes(quote);
}

/**
 * The model's answer as { findings, verdict }; throws when it is not the JSON
 * asked for. Given `sources`, a blocking finding without evidence in them is
 * downgraded to medium and marked `downgraded`.
 */
export function parseReview(text: string, maxFindings: number, sources?: Texts): Review {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('the model did not answer with JSON');
  const parsed: { findings?: unknown; verdict?: unknown } = JSON.parse(text.slice(start, end + 1));
  const findings = (Array.isArray(parsed.findings) ? (parsed.findings as RawFinding[]) : [])
    .filter((f): f is RawFinding & { problem: string } =>
      Boolean(f && typeof f.problem === 'string' && f.problem.trim()),
    )
    .map(f => {
      let severity = String(f.severity ?? 'medium').toLowerCase();
      const downgraded =
        sources !== undefined && isBlocking(severity) && !hasEvidence(f.evidence, sources);
      if (downgraded) severity = 'medium';
      const source = typeof f.evidence?.source === 'string' ? f.evidence.source.trim() : '';
      return {
        severity,
        blocking: isBlocking(severity),
        file: typeof f.file === 'string' ? f.file.trim() : '',
        line:
          typeof f.line === 'number' && Number.isInteger(f.line) && f.line > 0 ? f.line : undefined,
        problem: f.problem.trim(),
        fix: typeof f.fix === 'string' ? f.fix.trim() : '',
        ...(source ? { source } : {}),
        ...(downgraded ? { downgraded: true } : {}),
      };
    })
    .sort((a, b) => Number(b.blocking) - Number(a.blocking))
    .slice(0, maxFindings);
  const verdict = typeof parsed.verdict === 'string' ? parsed.verdict.trim() : '';
  return { findings, verdict };
}

/** The longest run of another repository's code a finding may carry, in characters. */
export const MAX_COPY = 120;

/** Whether a text holds a run of MAX_COPY characters of `theirs` that is not in `ours`. */
function copies(text: string, theirs: string, ours: string) {
  const flat = squash(text);
  for (let i = 0; i + MAX_COPY <= flat.length; i++) {
    const run = flat.slice(i, i + MAX_COPY);
    if (theirs.includes(run) && !ours.includes(run)) return true;
  }
  return false;
}

/**
 * The review without text copied from another repository: a comment may say what
 * that code does, not carry it. `foreign` is what the tools returned from other
 * repositories (`owner/name:path` → text); `ours` is every text of this one.
 */
export function withoutCopies(review: Review, foreign: Texts, ourTexts: string[]): Review {
  if (!foreign.size) return review;
  const ours = ourTexts.map(squash).join('\n');
  const flat = [...foreign].map(([label, text]) => [label.split(':')[0], squash(text)] as const);
  const clean = (text: string) => {
    const from = flat.find(([, theirs]) => copies(text, theirs, ours));
    return from ? `(Withheld: this text copied code from \`${from[0]}\`.)` : text;
  };
  return {
    ...review,
    findings: review.findings.map(f => ({
      ...f,
      file: clean(f.file),
      problem: clean(f.problem),
      fix: clean(f.fix),
    })),
    verdict: clean(review.verdict),
  };
}
