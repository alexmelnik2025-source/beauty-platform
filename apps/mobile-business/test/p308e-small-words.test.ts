import { expect, it } from 'vitest';
import { staffLanguageCodes } from '../src/staffLanguageCodes';

it.each([undefined, null, {}, 'english', 'ukrainian'])(
  'omits a malformed or missing language list (%j)',
  (languages) => {
    // An incomplete response can violate the API type at runtime.
    expect(staffLanguageCodes(languages as unknown as string[], 'en')).toBeNull();
  },
);

it.each([
  ['pl', 'Mówi: ukraiński, białoruski'],
  ['en', 'Speaks: Ukrainian, Belarusian'],
  ['uk', 'Розмовляє: українською, білоруською'],
  ['ru', 'Говорит: по-украински, по-белорусски'],
] as const)('keeps recognized languages and their localized forms in %s', (locale, label) => {
  expect(staffLanguageCodes(['be', 'english', 'uk', 'be'], locale)).toEqual({
    text: 'UA BY',
    label,
  });
});
