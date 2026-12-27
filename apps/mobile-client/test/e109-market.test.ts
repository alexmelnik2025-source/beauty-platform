import { expect, it } from 'vitest';
import { acceptedText } from '../src/locales/basketParts';

it.each([
  ['ru', 'салоне', 'салонах'],
  ['uk', 'салоні', 'салонах'],
] as const)('uses the correct case for pickup locations in %s', (locale, singular, plural) => {
  for (const count of [21, 31, 41]) {
    expect(acceptedText(locale, count)).toContain(`в ${count} ${singular}.`);
  }
  for (const count of [3, 11, 22, 25]) {
    expect(acceptedText(locale, count)).toContain(`в ${count} ${plural}.`);
  }
});
