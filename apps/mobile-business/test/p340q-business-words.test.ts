import { expect, it } from 'vitest';
import { LOCALES } from '../src/i18n';
import { counterSaleWords, productCount } from '../src/screens/counterSaleWords';
import { dayNetWords } from '../src/screens/dayNetWords';
import { formWords } from '../src/screens/productFormWords';
import { rateStepWords } from '../src/screens/rateStepWords';
import { shopPolicyWords } from '../src/screens/shopPolicyWords';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';

type Words = Record<string, string | readonly string[]>;

function placeholders(words: Words, path: string) {
  function tokens(text: string, key: string) {
    expect(text.trim(), path + '.' + key).not.toBe('');
    return (text.match(/\{\w+\}/g) ?? []).sort();
  }

  return Object.fromEntries(
    Object.entries(words).map(([key, value]) => [
      key,
      typeof value === 'string'
        ? tokens(value, key)
        : value.map((form, index) => tokens(form, key + '.' + index)),
    ]),
  );
}

const dictionaries = {
  counterSaleWords,
  productCount,
  dayNetWords,
  formWords,
  rateStepWords,
  shopPolicyWords,
  alertSettingsWords,
};

for (const [name, words] of Object.entries(dictionaries)) {
  it(name + ' covers all salon languages with matching keys, forms and placeholders', () => {
    expect(Object.keys(words).sort()).toEqual([...LOCALES].sort());
    const reference = placeholders(words.pl, name + '.pl');
    for (const locale of LOCALES) {
      const path = name + '.' + locale;
      expect(placeholders(words[locale], path), path).toStrictEqual(reference);
    }
  });
}
