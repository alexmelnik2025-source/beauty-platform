import { expect, it } from 'vitest';
import { pl } from '../src/locales/pl';
import { sq } from '../src/locales/sq';
import { tr } from '../src/locales/tr';

// Check the locale exports directly, before any application-level fallback.
function signature(dictionary: object, path: string): object {
  return Object.fromEntries(
    Object.entries(dictionary).map(([key, value]) => {
      const field = `${path}.${key}`;
      if (typeof value === 'object' && value !== null) {
        return [key, signature(value, field)];
      }

      expect(value, field).toMatch(/[^\s\p{Default_Ignorable_Code_Point}]/u);
      // Word order may change, but repeated parameters must survive.
      return [key, (value.match(/\{[^{}]*\}/g) ?? []).sort()];
    }),
  );
}

it.each(['tr', 'sq'] as const)(
  '%s exports nonblank texts with Polish keys and placeholders',
  (locale) => {
    expect(signature({ tr, sq }[locale], locale)).toStrictEqual(signature(pl, 'pl'));
  },
);
