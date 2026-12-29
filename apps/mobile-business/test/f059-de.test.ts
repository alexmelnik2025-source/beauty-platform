import { expect, it } from 'vitest';
import { de } from '../src/locales/de';
import { en } from '../src/locales/en';
import { pl } from '../src/locales/pl';

function placeholders(value: string) {
  return (value.match(/\{[^{}]+\}/g) ?? []).sort();
}

function check(reference: unknown, translation: unknown, path: string) {
  if (typeof reference === 'string') {
    expect(translation, path).toBeTypeOf('string');
    const text = translation as string;
    expect(text.trim(), path).not.toBe('');
    expect(placeholders(text), path).toEqual(placeholders(reference));
    return;
  }
  expect(translation, path).toBeTypeOf('object');
  const actual = translation as Record<string, unknown>;
  const source = reference as Record<string, unknown>;
  expect(Object.keys(actual).sort(), path).toEqual(Object.keys(source).sort());
  for (const [key, value] of Object.entries(source)) {
    check(value, actual[key], `${path}.${key}`);
  }
}

it('matches German keys and placeholders with both source dictionaries and has no blank text', () => {
  check(en, de, 'en');
  check(pl, de, 'pl');
});

it('uses the German plural for days even when the number ends in one', () => {
  expect(de.messages.dayForms).toEqual({
    one: 'Tag',
    endingOne: 'Tage',
    few: 'Tage',
    many: 'Tage',
  });
});
