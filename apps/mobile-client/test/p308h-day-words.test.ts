import { expect, it } from 'vitest';
import { DICTIONARIES, fill } from '../src/i18n';
import { staffLanguageCodes } from '../src/staffLanguageCodes';

it.each([{}, 'french'])(
  'omits malformed staff languages from a salon response: %j',
  (languages) => {
    // The client receives JSON without validating the staff language list.
    expect(
      staffLanguageCodes(languages as Parameters<typeof staffLanguageCodes>[0], DICTIONARIES.en),
    ).toBeNull();
  },
);

it.each([
  ['pl', 'Mówi: ukraiński, białoruski'],
  ['en', 'Speaks: Ukrainian, Belarusian'],
  ['uk', 'Говорить: українська, білоруська'],
  ['ru', 'Говорит: украинский, белорусский'],
] as const)('keeps unique staff codes and localized names in %s', (locale, label) => {
  expect(staffLanguageCodes(['be', 'uk', 'be'], DICTIONARIES[locale])).toEqual({
    text: 'UA BY',
    label,
  });
});

it.each([
  ['pl', 'dni'],
  ['en', 'days'],
  ['uk', 'днів'],
  ['ru', 'дней'],
] as const)('uses plural days for teens in both %s bonus messages', (locale, unit) => {
  const { extraWithin, validity } = DICTIONARIES[locale].bonuses;
  for (const days of ['11', '12', '13', '14', '111', '112', '113', '114']) {
    for (const message of [extraWithin, validity]) {
      expect(fill(message, { days }).endsWith(` ${days} ${unit}`)).toBe(true);
    }
  }
});
