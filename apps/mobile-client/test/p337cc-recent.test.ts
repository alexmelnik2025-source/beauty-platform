import { expect, it } from 'vitest';
import { parseRecent, rememberViewed } from '../src/recent';

const studio = { slug: 'studio', name: 'Studio ✂️' };

it.each(['\ufe0f', '\u3164', '\u2800'])(
  'rejects a blank label (%j) without masking a valid visit',
  (name) => {
    const blank = { slug: ' STUDIO ', name };
    expect(parseRecent(JSON.stringify([blank]))).toEqual([]);
    expect(parseRecent(JSON.stringify([blank, studio]))).toEqual([studio]);
    expect(rememberViewed([studio], blank)).toEqual([studio]);
  },
);

it('moves a renamed branch to the front and evicts only the oldest distinct visit', () => {
  const saved = ['a', 'b', 'studio', 'c', 'd'].map((slug) => ({ slug, name: 'Studio' }));
  const recent = rememberViewed(saved, studio);
  const next = { slug: 'new', name: 'New' };
  expect(parseRecent(JSON.stringify(rememberViewed(recent, next)))).toEqual([
    next,
    studio,
    saved[0],
    saved[1],
    saved[3],
  ]);
  expect(saved.map((s) => s.slug)).toEqual(['a', 'b', 'studio', 'c', 'd']);
});
