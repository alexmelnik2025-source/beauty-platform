import { expect, it } from '@jest/globals';
import { gridEditCancelled } from '../src/calendarGridWords';
import { DICTIONARIES } from '../src/i18n';

const messages = {
  pl: 'Anulowano zmianę. Poprzedni termin pozostaje bez zmian.',
  en: 'Change cancelled. The original time and specialist are unchanged.',
  ru: 'Изменение отменено. Время и мастер остались прежними.',
  uk: 'Зміну скасовано. Час і майстер залишилися без змін.',
  lt: 'Pakeitimas atšauktas. Ankstesnis laikas lieka.',
  de: 'Änderung abgebrochen. Der bisherige Termin bleibt unverändert.',
  fr: 'Modification annulée. Le rendez-vous reste inchangé.',
  es: 'Cambio anulado. La cita sigue como estaba.',
  it: 'Modifica annullata. L’appuntamento resta invariato.',
  pt: 'Alteração cancelada. A marcação mantém-se como estava.',
};

it.each(Object.keys(messages) as (keyof typeof messages)[])(
  'confirms the original appointment is unchanged in %s',
  (locale) => {
    expect(gridEditCancelled(DICTIONARIES[locale])).toBe(messages[locale]);
  },
);

it('defaults to Polish for an unregistered dictionary', () => {
  expect(gridEditCancelled({ ...DICTIONARIES.uk })).toBe(messages.pl);
});
