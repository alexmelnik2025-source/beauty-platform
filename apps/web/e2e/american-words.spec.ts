import { expect, test } from '@playwright/test';
import { americanWords } from '../lib/i18n/american';
import { en } from '../lib/i18n/en';
import { enUS } from '../lib/i18n/enUS';

/** The cabinet of a salon in the USA. Reads the dictionaries only and needs no server. */
function flat(value: unknown, path = '', out: Record<string, string> = {}) {
  for (const [key, inner] of Object.entries(value as object)) {
    const at = path ? `${path}/${key}` : key;
    if (typeof inner === 'string') out[at] = inner;
    else flat(inner, at, out);
  }
  return out;
}
const placeholders = (text = '') => (text.match(/\{\w+\}/g) ?? []).sort();

test('American words replace known ones and keep their placeholders', () => {
  const usual = flat(en);
  for (const [key, word] of Object.entries(flat(enUS))) {
    expect(usual[key], key).toBeDefined();
    expect(word, key).not.toBe(usual[key]);
    expect(placeholders(word), key).toEqual(placeholders(usual[key]));
  }
});

test('the usual English stays as it was', () => {
  const before = JSON.stringify(en);
  const words = americanWords(en, enUS);
  expect(JSON.stringify(en)).toBe(before);
  expect(Object.keys(flat(words))).toEqual(Object.keys(flat(en)));
  expect([en.settings.postalCode, words.settings.postalCode]).toEqual(['Postal code', 'ZIP code']);
  expect([en.vouchers.title, words.vouchers.title]).toEqual(['Gift vouchers', 'Gift cards']);
});
