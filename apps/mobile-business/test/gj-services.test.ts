import { expect, it } from 'vitest';
import { parseDuration } from '../src/services';

it.each(['5e1', '0x1e', '+30'])('rejects non-decimal minute notation %s', (duration) => {
  expect(parseDuration(duration)).toBeNull();
});
