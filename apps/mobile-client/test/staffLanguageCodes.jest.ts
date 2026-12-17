import { expect, it } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { staffLanguageCodes } from '../src/staffLanguageCodes';

it('orders all codes and reads full names', () => {
  expect(staffLanguageCodes(['en', 'be', 'ru', 'uk', 'pl'], DICTIONARIES.pl)).toEqual({
    text: 'PL UA RU BY EN',
    label: 'Mówi: polski, ukraiński, rosyjski, białoruski, angielski',
  });
});
it.each(LOCALES)('reads one language in %s', (locale) => {
  const t = DICTIONARIES[locale];
  expect(staffLanguageCodes(['uk'], t)).toEqual({
    text: 'UA',
    label: t.salon.staffSpeaks + ': ' + t.spoken.uk,
  });
});
it('omits empty and missing lists', () => {
  expect(staffLanguageCodes([], DICTIONARIES.pl)).toBeNull();
  expect(staffLanguageCodes(undefined, DICTIONARIES.pl)).toBeNull();
});
