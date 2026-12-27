import { expect, it } from '@jest/globals';
import { gridEditCancelled } from '../src/calendarGridWords';
import { DICTIONARIES, LOCALES } from '../src/i18n';

const messages = {
  pl: 'Anulowano zmianę. Poprzedni termin pozostaje bez zmian.',
  en: 'Change cancelled. The original time and specialist are unchanged.',
  ru: 'Изменение отменено. Время и мастер остались прежними.',
  uk: 'Зміну скасовано. Час і майстер залишилися без змін.',
};

it.each(LOCALES)('confirms the original appointment is unchanged in %s', (locale) => {
  expect(gridEditCancelled(DICTIONARIES[locale])).toBe(messages[locale]);
});

it('defaults to Polish for an unregistered dictionary', () => {
  expect(gridEditCancelled({ ...DICTIONARIES.uk })).toBe(messages.pl);
});
