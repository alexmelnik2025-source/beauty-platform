import type { Locale } from '../api';

export const catalogFilters = {
  pl: { filters: 'Filtry', showResults: 'Pokaż wyniki' },
  en: { filters: 'Filters', showResults: 'Show results' },
  uk: { filters: 'Фільтри', showResults: 'Показати результати' },
  ru: { filters: 'Фильтры', showResults: 'Показать результаты' },
  sq: { filters: 'Filtrat', showResults: 'Shfaq rezultatet' },
  tr: { filters: 'Filtreler', showResults: 'Sonuçları göster' },
  lt: {
    filters: 'Filtrai',
    showResults: 'Rodyti rezultatus',
  },
  de: {
    filters: 'Filter',
    showResults: 'Ergebnisse anzeigen',
  },
  fr: {
    filters: 'Filtres',
    showResults: 'Voir les résultats',
  },
  es: {
    filters: 'Filtros',
    showResults: 'Ver resultados',
  },
  it: {
    filters: 'Filtri',
    showResults: 'Mostra risultati',
  },
  pt: {
    filters: 'Filtros',
    showResults: 'Ver resultados',
  },
} satisfies Record<Locale, { filters: string; showResults: string }>;
