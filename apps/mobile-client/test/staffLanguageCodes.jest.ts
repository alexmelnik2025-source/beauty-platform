import { expect, it } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { languageChip, SPOKEN_ORDER, staffLanguageCodes } from '../src/staffLanguageCodes';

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
it('keeps only the five best known languages short in a list to choose from', () => {
  const chips = SPOKEN_ORDER.map((code) => languageChip(code, DICTIONARIES.pl));
  expect(chips.slice(0, 5)).toEqual(['PL', 'UA', 'RU', 'BY', 'EN']);
  expect(languageChip('tr', DICTIONARIES.pl)).toBe(DICTIONARIES.pl.spoken.tr);
  expect(new Set(chips).size).toBe(SPOKEN_ORDER.length);
});
it.each(LOCALES)('lists every language once and names it in %s', (locale) => {
  const { spoken } = DICTIONARIES[locale];
  expect([...SPOKEN_ORDER].sort()).toEqual(Object.keys(spoken).sort());
  expect(Object.values(spoken).every((name) => name.trim())).toBe(true);
});
