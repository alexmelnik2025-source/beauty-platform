import type { Locale } from './api';
import { DICTIONARIES, LOCALES, type Dictionary } from './i18n';

const words = {
  pl: {
    allDay: 'cały dzień',
    offered: 'Termin {time} trzymany do {until}',
    booked: 'Zarezerwowano z listy',
  },
  en: {
    allDay: 'all day',
    offered: 'Slot {time} held until {until}',
    booked: 'Booked from the waitlist',
  },
  uk: {
    allDay: 'увесь день',
    offered: 'Час {time} утримується до {until}',
    booked: 'Заброньовано зі списку очікування',
  },
  ru: {
    allDay: 'весь день',
    offered: 'Время {time} удерживается до {until}',
    booked: 'Записан из листа ожидания',
  },
} satisfies Record<Locale, { allDay: string; offered: string; booked: string }>;

export function waitlistWords(t: Dictionary) {
  return words[LOCALES.find((locale) => DICTIONARIES[locale].waitlist === t.waitlist) ?? 'pl'];
}
