import { expect, it } from 'vitest';
import { fill } from '../src/i18n';
import { buyWords } from '../src/screens/voucher/buyWords';

it.each([
  ['pl', 'mies.'],
  ['en', 'mo.'],
  ['uk', 'міс.'],
  ['ru', 'мес.'],
] as const)('uses an invariant month abbreviation for voucher validity in %s', (locale, unit) => {
  for (const count of [0, 1, 2, 5, 11, 12, 13, 14, 21, 22]) {
    expect(fill(buyWords[locale].months, { count: String(count) })).toBe(`${count} ${unit}`);
  }
});
