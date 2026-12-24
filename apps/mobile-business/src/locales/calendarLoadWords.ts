import type { Locale } from '../api';

export const calendarLoadWords = {
  pl: { title: 'Obłożenie', backToToday: 'Wróć do dzisiaj' },
  uk: { title: 'Зайнятість', backToToday: 'Повернутися до сьогодні' },
  ru: { title: 'Занятость', backToToday: 'Вернуться к сегодня' },
  en: { title: 'Occupancy', backToToday: 'Back to today' },
} satisfies Record<Locale, { title: string; backToToday: string }>;
