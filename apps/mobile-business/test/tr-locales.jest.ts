import { expect, it } from '@jest/globals';
import { DICTIONARIES } from '../src/i18n';

type Messages = { [key: string]: string | Messages };

function missingTexts(source: Messages, target: Messages, prefix = ''): string[] {
  return Object.entries(source).flatMap(([key, reference]) => {
    const value = target[key];
    const path = prefix + key;
    if (typeof reference === 'string') {
      return typeof value === 'string' && value.trim() ? [] : [path];
    }
    return value && typeof value === 'object' ? missingTexts(reference, value, path + '.') : [path];
  });
}

it.each(['en', 'uk', 'ru'] as const)('has nonempty %s text for every Polish key', (locale) => {
  expect(missingTexts(DICTIONARIES.pl, DICTIONARIES[locale])).toEqual([]);
});
