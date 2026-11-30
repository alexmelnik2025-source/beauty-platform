import { expect, it } from 'vitest';
import { parseRecent, RECENT_MAX, rememberViewed } from '../src/recent';

it.each(['', '"legacy"', '{"items":[]}', 'null', '   '])('ignores foreign history %j', (raw) => {
  expect(parseRecent(raw)).toEqual([]);
});

it('deduplicates the whole history before applying the limit on restore and on a new visit', () => {
  const old = [' a ', 'b', 'b', ' ', 'c', 'd', 'e', 'f'].map((slug, index) => ({
    slug,
    name: String(index),
  }));
  const reopened = { slug: 'a', name: 'New name' };
  const expected = [reopened, old[1], old[4], old[5], old[6]];
  expect(expected).toHaveLength(RECENT_MAX);
  expect(rememberViewed(old, reopened)).toEqual(expected);
  expect(parseRecent(JSON.stringify([reopened, ...old]))).toEqual(expected);
});
