import { describe, expect, it } from 'vitest';
import { en } from '../src/locales/en';
import { fr } from '../src/locales/fr';
import { pl } from '../src/locales/pl';

type Messages = { [key: string]: string | Messages };

function placeholders(messages: Messages, prefix = ''): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => {
      const path = prefix + key;
      if (typeof value !== 'string') return [key, placeholders(value, path + '.')];
      expect(value.trim(), path).not.toBe('');
      return [key, (value.match(/\{[^{}]+\}/g) ?? []).sort()];
    }),
  );
}

describe('French salon dictionary', () => {
  for (const [locale, reference] of Object.entries({ en, pl })) {
    it(`matches all ${locale} keys and placeholders with nonempty translations`, () => {
      expect(placeholders(fr)).toStrictEqual(placeholders(reference));
    });
  }
});
