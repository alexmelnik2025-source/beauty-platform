import { expect, it } from '@jest/globals';
import { forPeople } from '../src/commissions';
import { fill, LOCALES } from '../src/i18n';
import { rateStepWords } from '../src/screens/rateStepWords';

it('covers every business locale', () => {
  expect(Object.keys(rateStepWords).sort()).toEqual([...LOCALES].sort());
});

it.each([...LOCALES])('has matching keys and non-empty translations in %s', (locale) => {
  const words = rateStepWords[locale];
  expect(Object.keys(words).sort()).toEqual(Object.keys(rateStepWords.pl).sort());
  for (const value of Object.values(words)) {
    for (const text of [value].flat()) expect(text).toMatch(/\S/);
  }
});

it.each([...LOCALES])('fills the specialist name once in %s', (locale) => {
  const { title, productsTitle, change } = rateStepWords[locale];
  for (const template of [title, productsTitle, change]) {
    expect(template.match(/\{name\}/g)).toHaveLength(1);
    for (const name of ['', 'Łucja Ковальська-Новак $&']) {
      const result = fill(template, { name, before: '25%', after: '40%' });
      expect(result).not.toMatch(/[{}]/);
      expect(result).toBe(
        template
          .replace('{name}', () => name)
          .replace('{before}', '25%')
          .replace('{after}', '40%'),
      );
    }
  }
  expect(fill(change, { name: 'Anna' })).toMatch(/Anna.*\{before\}.*\{after\}/);
});

it.each([...LOCALES])('formats both specialist counts in %s', (locale) => {
  const { save, done } = rateStepWords[locale];
  for (const forms of [save, done]) {
    expect(forms).toHaveLength(2);
    // Estonian, Croatian, Finnish and Hungarian say it the same way for one and for many.
    if (!['et', 'hr', 'fi', 'hu'].includes(locale)) expect(forms[0]).not.toBe(forms[1]);
    for (const n of [0, 1, 2, 5, 21, 22]) {
      const singular =
        n === 1 ||
        (n === 21 && ['ru', 'uk', 'lt', 'lv', 'hr'].includes(locale)) ||
        (n === 0 && locale === 'fr');
      const template = forms[singular ? 0 : 1]!;
      expect(template.match(/\{n\}/g)).toHaveLength(1);
      expect(forPeople(forms, n, locale)).toBe(template.replace('{n}', String(n)));
    }
  }
});
