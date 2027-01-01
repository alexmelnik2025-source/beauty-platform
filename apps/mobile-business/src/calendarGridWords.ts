import { DICTIONARIES, LOCALES, type Dictionary } from './i18n';

const cancelled = {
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

export function gridEditCancelled(t: Dictionary) {
  return cancelled[LOCALES.find((locale) => DICTIONARIES[locale] === t) ?? 'pl'];
}
