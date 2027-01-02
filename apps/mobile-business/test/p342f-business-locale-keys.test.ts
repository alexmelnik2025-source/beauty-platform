import { describe, expect, it } from 'vitest';
import { de } from '../src/locales/de';
import { en } from '../src/locales/en';
import { es } from '../src/locales/es';
import { fr } from '../src/locales/fr';
import { it as italian } from '../src/locales/it';
import { lt } from '../src/locales/lt';
import { pl } from '../src/locales/pl';
import { pt } from '../src/locales/pt';
import { ru } from '../src/locales/ru';
import { uk } from '../src/locales/uk';

const dictionaries = { pl, de, en, es, fr, it: italian, lt, pt, ru, uk };

// Brands, units and words intentionally spelled the same in these languages.
const shared: Record<keyof typeof dictionaries, string[]> = {
  pl: [],
  de: [
    'Barbershop',
    'Salon',
    'Marketing',
    'Online',
    'A–Z',
    'Kontakt',
    'Profil',
    'Telefon',
    'online: {n}',
    'Last Minute',
    'System',
  ],
  en: [
    'Barbershop',
    'Salon',
    'Marketing',
    'Online',
    'min',
    'A–Z',
    'h',
    'Barber',
    'online: {n}',
    '{n} min',
    'Last Minute',
    'System',
  ],
  es: ['Marketing', 'Lista', 'min', 'A–Z', 'h', '{n} min', 'Gratis: {service}', 'saldo: {count}'],
  fr: ['Salon', 'Marketing', 'E-mail', 'min', 'A–Z', 'h', 'Profil', '{n} min'],
  it: [
    'Marketing',
    'Online',
    'min',
    'A–Z',
    'h',
    'online: {n}',
    '{n} min',
    'Gratis: {service}',
    'saldo: {count}',
  ],
  lt: ['Barbershop', 'Kasa', 'A–Z', 'Last Minute', 'po {days}'],
  pt: [
    'Marketing',
    'Lista',
    'Online',
    'min',
    'A–Z',
    'h',
    'online: {n}',
    '{n} min',
    'saldo: {count}',
  ],
  ru: [],
  uk: [],
};

function entries(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value.trim()]];
  if (!value || typeof value !== 'object') throw new Error('Expected text at ' + path);
  // Some individual keys contain dots.
  return Object.entries(value).flatMap(([key, child]) =>
    entries(child, path ? path + '›' + key : key),
  );
}

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
const base = new Map(entries(pl));

for (const locale of Object.keys(dictionaries) as (keyof typeof dictionaries)[]) {
  describe('salon dictionary ' + locale, () => {
    const strings = new Map(entries(dictionaries[locale]));
    it('matches the Polish key paths', () => {
      expect([...strings.keys()].sort()).toEqual([...base.keys()].sort());
    });
    it('has no empty or whitespace-only translations', () => {
      expect([...strings].filter(([, text]) => !text)).toEqual([]);
    });
    it('preserves placeholder names and counts in any order', () => {
      const mismatches = [];
      for (const [key, text] of strings) {
        const expected = placeholders(base.get(key) ?? '');
        const actual = placeholders(text);
        if (expected.join() !== actual.join()) mismatches.push({ key, expected, actual });
      }
      expect(mismatches).toEqual([]);
    });
    if (locale !== 'pl') {
      it('does not copy Polish text or leave Polish words inside translations', () => {
        const allowed = new Set(['BLIK', 'NIP', 'SMS', 'Base', ...shared[locale]]);
        const untranslated = [...strings].filter(([key, text]) => {
          const words = text.replace(/\{\w+\}|zł/g, '');
          // Lithuanian has ą and ę of its own.
          const polish = locale === 'lt' ? /[ćłńóśźż]/iu : /[ąćęłńśźż]/iu;
          return (
            polish.test(words) ||
            (text === base.get(key) && /\p{L}/u.test(words) && !allowed.has(text))
          );
        });
        expect(untranslated).toEqual([]);
      });
    }
  });
}
