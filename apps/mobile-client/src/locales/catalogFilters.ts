import type { Locale } from '../api';

export const catalogFilters = {
  pl: { filters: 'Filtry', showResults: 'Pokaż wyniki' },
  en: { filters: 'Filters', showResults: 'Show results' },
  uk: { filters: 'Фільтри', showResults: 'Показати результати' },
  ru: { filters: 'Фильтры', showResults: 'Показать результаты' },
  sq: { filters: 'Filtrat', showResults: 'Shfaq rezultatet' },
  tr: { filters: 'Filtreler', showResults: 'Sonuçları göster' },
} satisfies Record<Locale, { filters: string; showResults: string }>;
