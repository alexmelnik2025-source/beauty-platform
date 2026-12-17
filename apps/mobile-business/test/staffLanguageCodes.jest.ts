import { expect, test } from '@jest/globals';
import { staffLanguageCodes } from '../src/staffLanguageCodes';

test('uses picker order, even with repeated or unknown values', () => {
  expect(staffLanguageCodes(['en', 'be', 'ru', 'xx', 'pl', 'uk', 'pl'], 'pl')).toEqual({
    text: 'PL UA RU BY EN',
    label: 'Mówi: polski, ukraiński, rosyjski, białoruski, angielski',
  });
});
test('localizes a single spoken language without changing its code', () => {
  for (const [locale, label] of [
    ['uk', 'Розмовляє: білоруською'],
    ['ru', 'Говорит: по-белорусски'],
    ['en', 'Speaks: Belarusian'],
  ] as const)
    expect(staffLanguageCodes(['be'], locale)).toEqual({ text: 'BY', label });
});
test('omits empty selections', () => expect(staffLanguageCodes([], 'pl')).toBeNull());
test('omits unknown codes', () => expect(staffLanguageCodes(['xx'], 'pl')).toBeNull());
