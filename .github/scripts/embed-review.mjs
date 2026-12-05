// Copies deepseek-review.mjs into deepseek-review.yml's Review step, between
// the REVIEWER heredoc lines. `--check` exits 1 instead when they differ.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const SCRIPT = `${root}.github/scripts/deepseek-review.mjs`;
export const WORKFLOW = `${root}.github/workflows/deepseek-review.yml`;
const OPEN = "node --input-type=module <<'REVIEWER'";
const INDENT = ' '.repeat(10);

/** The workflow text with the script embedded in its heredoc. */
export function embed(workflow, script) {
  const lines = workflow.split('\n');
  const start = lines.findIndex(line => line.trim() === OPEN);
  const end = lines.findIndex((line, i) => i > start && line.trim() === 'REVIEWER');
  if (start < 0 || end < 0) throw new Error(`no ${OPEN} … REVIEWER block in the workflow`);
  const body = script
    .replace(/\n$/, '')
    .split('\n')
    .map(line => (line ? INDENT + line : ''));
  return [...lines.slice(0, start + 1), ...body, ...lines.slice(end)].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const workflow = readFileSync(WORKFLOW, 'utf8');
  const wanted = embed(workflow, readFileSync(SCRIPT, 'utf8'));
  if (process.argv.includes('--check')) {
    if (wanted !== workflow) {
      console.error(
        'deepseek-review.yml does not embed deepseek-review.mjs; run node .github/scripts/embed-review.mjs',
      );
      process.exit(1);
    }
  } else {
    writeFileSync(WORKFLOW, wanted);
  }
}
