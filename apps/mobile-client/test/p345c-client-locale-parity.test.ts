import { expect, it } from 'vitest';
import { de } from '../src/locales/de';
import { es } from '../src/locales/es';
import { fr } from '../src/locales/fr';
import { it as italian } from '../src/locales/it';
import { lt } from '../src/locales/lt';
import { pl } from '../src/locales/pl';
import { pt } from '../src/locales/pt';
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

const translations = { tr, sq, lt, de, fr, es, it: italian, pt };

it.each(Object.keys(translations) as (keyof typeof translations)[])(
  '%s exports nonblank texts with Polish keys and placeholders',
  (locale) => {
    expect(signature(translations[locale], locale)).toStrictEqual(signature(pl, 'pl'));
  },
);
