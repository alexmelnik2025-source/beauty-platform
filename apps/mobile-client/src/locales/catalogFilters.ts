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
  lv: { filters: 'Filtri', showResults: 'Rādīt rezultātus' },
  et: { filters: 'Filtrid', showResults: 'Näita tulemusi' },
  cs: { filters: 'Filtry', showResults: 'Zobrazit výsledky' },
  sk: { filters: 'Filtre', showResults: 'Zobraziť výsledky' },
  nl: { filters: 'Filters', showResults: 'Resultaten tonen' },
  ro: { filters: 'Filtre', showResults: 'Arată rezultatele' },
  bg: { filters: 'Филтри', showResults: 'Покажи резултатите' },
  hr: { filters: 'Filtri', showResults: 'Prikaži rezultate' },
  sl: { filters: 'Filtri', showResults: 'Pokaži rezultate' },
  da: { filters: 'Filtre', showResults: 'Vis resultater' },
  sv: { filters: 'Filter', showResults: 'Visa resultat' },
  fi: { filters: 'Suodattimet', showResults: 'Näytä tulokset' },
  el: { filters: 'Φίλτρα', showResults: 'Εμφάνιση' },
  hu: { filters: 'Szűrők', showResults: 'Találatok' },
} satisfies Record<Locale, { filters: string; showResults: string }>;
