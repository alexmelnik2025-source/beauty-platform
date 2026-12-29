import { expect, it } from 'vitest';
import { en } from '../src/locales/en';
import { pl } from '../src/locales/pl';
import { pt } from '../src/locales/pt';

function checkTranslation(source: unknown, translation: unknown, path: string) {
  if (typeof source === 'string') {
    expect(translation, path).toEqual(expect.stringMatching(/\S/));
    const placeholders = (value: string) => (value.match(/\{[^{}]+\}/g) ?? []).sort();
    expect(placeholders(translation as string), path).toEqual(placeholders(source));
    return;
  }
  const original = source as Record<string, unknown>;
  const translated = translation as Record<string, unknown>;
  expect(Object.keys(translated).sort(), path).toEqual(Object.keys(original).sort());
  for (const [key, value] of Object.entries(original)) {
    checkTranslation(value, translated[key], `${path}.${key}`);
  }
}

it.each([
  ['en', en],
  ['pl', pl],
] as const)(
  'matches %s keys and placeholders with nonempty Portuguese text',
  (_language, source) => {
    checkTranslation(source, pt, 'pt');
  },
);

it('agrees in number with services, products and promotion rules', () => {
  const { selected, products, active } = pt.loyalty.counts;
  for (const forms of [selected, products]) {
    expect(forms).toEqual({ one: 'selecionado', few: 'selecionados', other: 'selecionados' });
  }
  expect(active).toEqual({ one: 'ativa', few: 'ativas', other: 'ativas' });
});
