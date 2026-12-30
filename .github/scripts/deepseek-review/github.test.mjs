import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodePath } from './github.ts';

test('encodePath escapes each segment, keeping the slashes', () => {
  assert.equal(encodePath('src/a#b?c d.ts'), 'src/a%23b%3Fc%20d.ts');
});
