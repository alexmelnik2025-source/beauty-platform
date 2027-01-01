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
  lt: {
    language: 'Kalba neišsaugota. Pasirinkimas galios, kol uždarysite programėlę.',
    calendar: 'Filtras neišsaugotas. Pasirinkimas galios, kol uždarysite programėlę.',
  },
  de: {
    language: 'Sprache nicht gespeichert. Die Auswahl gilt, bis Sie die App schließen.',
    calendar: 'Filter nicht gespeichert. Die Auswahl gilt, bis Sie die App schließen.',
  },
  fr: {
    language: 'Langue non enregistrée. Ce choix vaut jusqu’à la fermeture de l’application.',
    calendar: 'Filtre non enregistré. Ce choix vaut jusqu’à la fermeture de l’application.',
  },
  es: {
    language: 'No se ha guardado el idioma. La elección vale hasta cerrar la aplicación.',
    calendar: 'No se ha guardado el filtro. La elección vale hasta cerrar la aplicación.',
  },
  it: {
    language: 'Lingua non salvata. La scelta vale fino alla chiusura dell’app.',
    calendar: 'Filtro non salvato. La scelta vale fino alla chiusura dell’app.',
  },
  pt: {
    language: 'O idioma não foi guardado. A escolha vale até fechar a aplicação.',
    calendar: 'O filtro não foi guardado. A escolha vale até fechar a aplicação.',
  },
} satisfies Record<Locale, { language: string; calendar: string }>;
