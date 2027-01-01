import type { Locale } from '../api';

export const calendarLoadWords = {
  pl: { title: 'Obłożenie', backToToday: 'Wróć do dzisiaj' },
  uk: { title: 'Зайнятість', backToToday: 'Повернутися до сьогодні' },
  ru: { title: 'Занятость', backToToday: 'Вернуться к сегодня' },
  en: { title: 'Occupancy', backToToday: 'Back to today' },
  lt: { title: 'Užimtumas', backToToday: 'Grįžti į šiandieną' },
  de: { title: 'Auslastung', backToToday: 'Zurück zu heute' },
  fr: { title: 'Occupation', backToToday: 'Revenir à aujourd’hui' },
  es: { title: 'Ocupación', backToToday: 'Volver a hoy' },
  it: { title: 'Occupazione', backToToday: 'Torna a oggi' },
  pt: { title: 'Ocupação', backToToday: 'Voltar a hoje' },
} satisfies Record<Locale, { title: string; backToToday: string }>;
