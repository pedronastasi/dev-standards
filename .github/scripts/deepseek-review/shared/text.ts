// Small helpers for text that more than one module needs.

export const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

export const squash = (text: unknown) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Lockfiles are long, generated, and say nothing a reviewer can check. */
export const LOCKFILE =
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock)$/;
