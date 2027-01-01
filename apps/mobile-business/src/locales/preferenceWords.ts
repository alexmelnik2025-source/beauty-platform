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
  lv: {
    language: 'Valoda nav saglabāta. Izvēle darbosies, līdz aizvērsiet lietotni.',
    calendar: 'Filtrs nav saglabāts. Izvēle darbosies, līdz aizvērsiet lietotni.',
  },
  et: {
    language: 'Keelt ei salvestatud. Valik kehtib rakenduse sulgemiseni.',
    calendar: 'Filtrit ei salvestatud. Valik kehtib rakenduse sulgemiseni.',
  },
  cs: {
    language: 'Jazyk se neuložil. Volba platí do zavření aplikace.',
    calendar: 'Filtr se neuložil. Volba platí do zavření aplikace.',
  },
  sk: {
    language: 'Jazyk sa neuložil. Voľba platí, kým nezavriete aplikáciu.',
    calendar: 'Filter sa neuložil. Voľba platí, kým nezavriete aplikáciu.',
  },
  nl: {
    language: 'Taal niet opgeslagen. Je keuze geldt tot je de app sluit.',
    calendar: 'Filter niet opgeslagen. Je keuze geldt tot je de app sluit.',
  },
  ro: {
    language: 'Limba nu a fost salvată. Alegerea rămâne până închideți aplicația.',
    calendar: 'Filtrul nu a fost salvat. Alegerea rămâne până închideți aplicația.',
  },
  bg: {
    language: 'Езикът не е запазен. Изборът важи, докато не затворите приложението.',
    calendar: 'Филтърът не е запазен. Изборът важи, докато не затворите приложението.',
  },
  hr: {
    language: 'Jezik nije spremljen. Odabir vrijedi dok ne zatvorite aplikaciju.',
    calendar: 'Filtar nije spremljen. Odabir vrijedi dok ne zatvorite aplikaciju.',
  },
  sl: {
    language: 'Jezik ni shranjen. Izbira velja, dokler ne zaprete aplikacije.',
    calendar: 'Filter ni shranjen. Izbira velja, dokler ne zaprete aplikacije.',
  },
  da: {
    language: 'Sproget blev ikke gemt. Valget gælder, indtil du lukker appen.',
    calendar: 'Filteret blev ikke gemt. Valget gælder, indtil du lukker appen.',
  },
  sv: {
    language: 'Språket sparades inte. Valet gäller tills appen stängs.',
    calendar: 'Filtret sparades inte. Valet gäller tills appen stängs.',
  },
  fi: {
    language: 'Kieltä ei tallennettu. Valinta on voimassa, kunnes suljet sovelluksen.',
    calendar: 'Suodatinta ei tallennettu. Valinta on voimassa, kunnes suljet sovelluksen.',
  },
  el: {
    language: 'Η γλώσσα δεν αποθηκεύτηκε. Η επιλογή ισχύει μέχρι να κλείσετε την εφαρμογή.',
    calendar: 'Το φίλτρο δεν αποθηκεύτηκε. Η επιλογή ισχύει μέχρι να κλείσετε την εφαρμογή.',
  },
  hu: {
    language: 'A nyelvet nem sikerült menteni. A választás az alkalmazás bezárásáig érvényes.',
    calendar: 'A szűrőt nem sikerült menteni. A választás az alkalmazás bezárásáig érvényes.',
  },
} satisfies Record<Locale, { language: string; calendar: string }>;
