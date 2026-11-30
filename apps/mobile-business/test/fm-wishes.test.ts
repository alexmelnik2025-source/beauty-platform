import { expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { wishLines } from '../src/wishes';

it('omits a blank pasted note while preserving the explicit drink choice', () => {
  const v = DICTIONARIES.pl.visit;
  expect(wishLines({ mood: null, drink: 'none', note: ' \u200b\n\u200e\u2060' }, v)).toEqual([
    `🙅 ${v.drink.none}`,
  ]);
});

it('preserves joiners inside emoji, spacing and line breaks in a long client note', () => {
  const note = '👩‍🦱  Proszę zostawić długość.\n'.repeat(20);
  expect(wishLines({ mood: null, drink: null, note }, DICTIONARIES.pl.visit)).toEqual([
    `✍️ ${note}`,
  ]);
});
