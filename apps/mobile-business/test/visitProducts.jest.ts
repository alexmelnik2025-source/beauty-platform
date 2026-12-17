import { expect, it } from '@jest/globals';
import { visitProductsWords } from '../src/visitProductsWords';

it.each(['pl', 'en', 'uk', 'ru', 'tr', 'sq'] as const)(
  'labels pending purchases in %s',
  (locale) => {
    expect(visitProductsWords[locale]).toMatch(/\S+:$/);
    if (locale === 'pl') expect(visitProductsWords[locale]).toBe('Klient chce kupić:');
  },
);
