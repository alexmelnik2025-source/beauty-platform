import type { Locale } from '../api';

export const missingCalendarLink = {
  pl: 'Link do kalendarza jest niedostępny.',
  en: 'The calendar link is unavailable.',
  uk: 'Посилання на календар недоступне.',
  ru: 'Ссылка на календарь недоступна.',
  tr: 'Takvim bağlantısı kullanılamıyor.',
  sq: 'Lidhja e kalendarit nuk është e disponueshme.',
} satisfies Record<Locale, string>;
