import { expect, test } from 'vitest';
import { en } from '../src/locales/en';
import { it } from '../src/locales/it';
import { pl } from '../src/locales/pl';

function placeholders(text: string) {
  return (text.match(/\{[^{}]+\}/g) ?? []).sort();
}

function check(reference: unknown, translation: unknown, path = 'it') {
  if (typeof reference === 'string') {
    expect(translation, path).toBeTypeOf('string');
    const text = translation as string;
    expect(text.trim(), path).not.toBe('');
    expect(placeholders(text), path).toEqual(placeholders(reference));
    return;
  }
  const entries = reference as Record<string, unknown>;
  const translated = translation as Record<string, unknown>;
  expect(Object.keys(translated).sort(), path).toEqual(Object.keys(entries).sort());
  for (const [key, value] of Object.entries(entries)) {
    check(value, translated[key], `${path}.${key}`);
  }
}

test('Italian matches English and Polish keys and placeholders and has no blank text', () => {
  check(en, it);
  check(pl, it);
});
