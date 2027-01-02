import { describe, expect, it } from 'vitest';
import { en } from '../src/locales/en';
import { pl } from '../src/locales/pl';
import { ru } from '../src/locales/ru';
import { uk } from '../src/locales/uk';

type Messages = { [key: string]: string | Messages };

function entries(messages: Messages, prefix = ''): [string, string][] {
  return Object.entries(messages).flatMap(([key, value]): [string, string][] => {
    const path = prefix + key;
    return typeof value === 'string' ? [[path, value]] : entries(value, path + '/');
  });
}

const polish = new Map(entries(pl));
const placeholders = /\{\w+\}/g;
const allowedWords = new Set(
  'NIP KRS Base BLIK CSV EAN Excel GESTALT Google Instagram TikTok JPEG Maps PNG Pro QR RODO SMS VAT VIP WebP zł'.split(
    ' ',
  ),
);

describe('business app translations', () => {
  for (const [locale, dictionary] of Object.entries({ pl, en, uk, ru })) {
    it(`${locale} preserves Polish placeholders and has no empty messages`, () => {
      for (const [key, value] of entries(dictionary)) {
        const reference = polish.get(key)!;
        expect(value.trim(), key).not.toBe('');
        expect((value.match(placeholders) ?? []).sort(), key).toEqual(
          (reference.match(placeholders) ?? []).sort(),
        );
      }
    });
  }

  for (const [locale, dictionary] of Object.entries({ uk, ru })) {
    it(`${locale} only uses Latin text for names, units and technical terms`, () => {
      for (const [key, value] of entries(dictionary)) {
        const text = value.replace(placeholders, '').replaceAll('</body>', '');
        const words = text.match(/\p{Script=Latin}+/gu) ?? [];
        expect(
          words.filter((word) => !allowedWords.has(word)),
          key,
        ).toEqual([]);
      }
    });
  }
});
