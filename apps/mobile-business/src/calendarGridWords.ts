import { DICTIONARIES, LOCALES, type Dictionary } from './i18n';

const cancelled = {
  pl: 'Anulowano zmianę. Poprzedni termin pozostaje bez zmian.',
  en: 'Change cancelled. The original time and specialist are unchanged.',
  ru: 'Изменение отменено. Время и мастер остались прежними.',
  uk: 'Зміну скасовано. Час і майстер залишилися без змін.',
};

export function gridEditCancelled(t: Dictionary) {
  return cancelled[LOCALES.find((locale) => DICTIONARIES[locale] === t) ?? 'pl'];
}
