import type { Locale } from '../api';

export const preferenceWords = {
  pl: {
    language: 'Nie zapisano języka. Wybór działa do zamknięcia aplikacji.',
    calendar: 'Nie zapisano filtra. Wybór działa do zamknięcia aplikacji.',
  },
  en: {
    language: 'Language not saved. It applies only to this session.',
    calendar: 'Filter not saved. It applies only to this session.',
  },
  uk: {
    language: 'Мову не збережено. Вибір діє лише до закриття застосунку.',
    calendar: 'Фільтр не збережено. Вибір діє лише до закриття застосунку.',
  },
  ru: {
    language: 'Язык не сохранён. Выбор действует до закрытия приложения.',
    calendar: 'Фильтр не сохранён. Выбор действует до закрытия приложения.',
  },
} satisfies Record<Locale, { language: string; calendar: string }>;
