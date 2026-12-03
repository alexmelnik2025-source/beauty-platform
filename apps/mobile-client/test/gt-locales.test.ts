import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';

function entries(dictionary: object, prefix = ''): [string, string][] {
  return Object.entries(dictionary).flatMap(([key, value]) => {
    const path = prefix + key;
    return typeof value === 'string' ? [[path, value]] : entries(value, path + '.');
  });
}

const polish = new Map(entries(DICTIONARIES.pl));
const placeholders = (text: string) => (text.match(/\{[^{}]*\}/g) ?? []).sort();

describe('GT client dictionaries', () => {
  it.each(LOCALES)('%s has every Polish key, nonblank text and matching placeholders', (locale) => {
    const translated = new Map(entries(DICTIONARIES[locale]));
    expect([...translated.keys()].sort()).toEqual([...polish.keys()].sort());
    for (const [key, reference] of polish) {
      const value = translated.get(key)!;
      expect(value.trim(), key).not.toBe('');
      expect(placeholders(value), key).toEqual(placeholders(reference));
    }
  });
});
