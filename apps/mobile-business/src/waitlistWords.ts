import type { Locale } from './api';
import { DICTIONARIES, LOCALES, type Dictionary } from './i18n';

const words = {
  pl: {
    invalidDate: 'Nieprawidłowa data wizyty',
    invalidWindow: 'Nieprawidłowy przedział godzin',
    allDay: 'cały dzień',
    offered: 'Termin {time} trzymany do {until}',
    booked: 'Zarezerwowano z listy',
  },
  en: {
    invalidDate: 'Invalid appointment date',
    invalidWindow: 'Invalid time range',
    allDay: 'all day',
    offered: 'Slot {time} held until {until}',
    booked: 'Booked from the waitlist',
  },
  uk: {
    invalidDate: 'Неправильна дата запису',
    invalidWindow: 'Неправильний проміжок часу',
    allDay: 'увесь день',
    offered: 'Час {time} утримується до {until}',
    booked: 'Заброньовано зі списку очікування',
  },
  ru: {
    invalidDate: 'Неверная дата записи',
    invalidWindow: 'Неверный интервал времени',
    allDay: 'весь день',
    offered: 'Время {time} удерживается до {until}',
    booked: 'Записан из листа ожидания',
  },
} satisfies Record<
  Locale,
  { invalidDate: string; invalidWindow: string; allDay: string; offered: string; booked: string }
>;

export function waitlistWords(t: Dictionary) {
  return words[LOCALES.find((locale) => DICTIONARIES[locale].waitlist === t.waitlist) ?? 'pl'];
}
