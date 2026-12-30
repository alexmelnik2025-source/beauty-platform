import { describe, expect, it } from 'vitest';
import { reportCount } from '../src/screens/reportLabels';

const forms = {
  pl: [
    ['osoba', 'opłacona wizyta', 'wizyta'],
    ['osoby', 'opłacone wizyty', 'wizyty'],
    ['osób', 'opłaconych wizyt', 'wizyt'],
  ],
  en: [
    ['specialist', 'paid visit', 'visit'],
    ['specialists', 'paid visits', 'visits'],
    ['specialists', 'paid visits', 'visits'],
  ],
  uk: [
    ['майстер', 'оплачений візит', 'візит'],
    ['майстри', 'оплачені візити', 'візити'],
    ['майстрів', 'оплачених візитів', 'візитів'],
  ],
  ru: [
    ['мастер', 'оплаченный визит', 'визит'],
    ['мастера', 'оплаченных визита', 'визита'],
    ['мастеров', 'оплаченных визитов', 'визитов'],
  ],
} as const;

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  describe(`report counts in ${locale}`, () => {
    const [one, few, many] = forms[locale];
    it.each([
      [1, one],
      [2, few],
      [22, few],
      ...[0, 5, 11, 12, 13, 14].map((n) => [n, many] as const),
    ] as const)('labels staff, paid visits and visits for %i', (count, words) => {
      expect(reportCount(locale, 'staff', count)).toBe(`${count} ${words[0]}`);
      expect(reportCount(locale, 'paid', count)).toBe(`${count} ${words[1]}`);
      expect(reportCount(locale, 'visits', count)).toBe(`${count} ${words[2]}`);
    });

    it.each(['unknown', 'team', 'toString'])('rejects unsupported count type %s', (key) => {
      // @ts-expect-error Simulate an unexpected key at runtime.
      expect(reportCount(locale, key, 2)).toBe('—');
    });
  });
}
