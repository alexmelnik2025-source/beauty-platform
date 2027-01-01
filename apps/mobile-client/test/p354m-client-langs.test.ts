import { assert, expect, it } from 'vitest';
import { visitSummaryLines } from '../src/format';
import { DICTIONARIES } from '../src/i18n';

function checkMessages(english: object, translated: object, path: string) {
  expect(Object.keys(translated).sort(), path).toEqual(Object.keys(english).sort());
  for (const [key, source] of Object.entries(english)) {
    const field = `${path}.${key}`;
    const value: unknown = Reflect.get(translated, key);
    if (typeof source !== 'string') {
      assert(typeof value === 'object' && value !== null, field);
      checkMessages(source, value, field);
      continue;
    }

    assert(typeof value === 'string', field);
    const slots = /\{\w+\}/g;
    expect((value.match(slots) ?? []).sort(), field).toEqual((source.match(slots) ?? []).sort());
    // A template can keep its parameters but lose all surrounding copy.
    const copy = value.replace(slots, '');
    expect(copy, field).not.toMatch(/[{}]/);
    if (source.replace(slots, '').trim()) {
      expect(copy, field).toMatch(/[^\s\p{Default_Ignorable_Code_Point}]/u);
    }
  }
}

it.each(['sq', 'tr'] as const)('%s keeps English keys, visible copy and parameters', (locale) => {
  checkMessages(DICTIONARIES.en, DICTIONARIES[locale], locale);
});

it.each([
  [
    'sq',
    'Europe/Tirane',
    'Takime të kryera: 2 · sallone: 2 · që nga 29 shkurt 2028',
    'Paguar gjithsej: 75,05 Lekë + 12,30 TRY',
  ],
  [
    'tr',
    'Europe/Istanbul',
    'Tamamlanan randevular: 2 · salon: 2 · 29 Şubat 2028 tarihinden beri',
    'Toplam ödenen: ALL 75,05 + ₺12,30',
  ],
] as const)(
  '%s shows the local leap day and both paid amounts in visit history',
  (locale, zone, visits, spent) => {
    const lines = visitSummaryLines(
      {
        completed: 2,
        salons: 2,
        firstVisitAt: '2028-02-28T23:30:00Z',
        spent: [
          { currency: 'ALL', amountGrosze: 7505, visits: 1 },
          { currency: 'TRY', amountGrosze: 1230, visits: 1 },
        ],
      },
      DICTIONARIES[locale].visits,
      locale,
      zone,
    );
    expect(lines.visits).toBe(visits);
    expect(lines.spent?.replace(/\s/g, ' ')).toBe(spent);
  },
);
