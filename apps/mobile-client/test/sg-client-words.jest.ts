import { describe, expect, it } from '@jest/globals';
import { LOCALES } from '../src/i18n';
import { visitProductsWords } from '../src/screens/visitProductsWords';
import { waitlistOfferWords } from '../src/screens/waitlistOfferWords';
import { waitlistWords } from '../src/screens/waitlistWords';

function placeholders(value: string) {
  return (value.match(/\{[^{}]+\}/g) ?? []).sort();
}

for (const [name, dictionary] of Object.entries({
  waitlistOfferWords,
  waitlistWords,
  visitProductsWords,
})) {
  describe(name, () => {
    describe.each(LOCALES)('%s', (locale) => {
      const words: Record<string, string> = dictionary[locale];

      it('has the same keys as Polish', () => {
        expect(Object.keys(words).sort()).toEqual(Object.keys(dictionary.pl).sort());
      });

      it.each(Object.entries(dictionary.pl))(
        '%s has text and matching placeholders',
        (key, polish) => {
          const value = words[key] ?? '';
          expect(value).toMatch(/\S/);
          expect(placeholders(value)).toEqual(placeholders(polish));
        },
      );
    });
  });
}
