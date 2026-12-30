// specs/001-the-reviewer-explores-code.md § Verification

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTar } from './archive.ts';
import { tarEntry } from '../shared/test-helpers.mjs';

test('readTar reads a long path from its pax header (specs/001 V8)', () => {
  const long = `wrap/${'folder/'.repeat(20)}é.ts`;
  const body = `path=${long}\n`;
  const length = Buffer.byteLength(body) + 4;
  const tar = Buffer.concat([
    tarEntry('pax', `${length} ${body}`, 'x'),
    tarEntry('cut', 'long'),
    tarEntry('wrap/b.ts', 'short'),
    Buffer.alloc(1024),
  ]);
  const files = readTar(tar);
  assert.deepEqual([...files.keys()], [long.slice('wrap/'.length), 'b.ts']);
  assert.equal(files.get('b.ts').toString(), 'short');
});
