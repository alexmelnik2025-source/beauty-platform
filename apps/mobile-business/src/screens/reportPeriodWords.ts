import type { Locale } from '../api';

type Words = {
  choose: string;
  yearTitle: string;
  currentYear: string;
  wholeYear: string;
  /** "Выручка от услуг · 2026 год". */
  yearOf: string;
  previousYear: string;
  nextYear: string;
  yearsError: string;
  /** Monday to Sunday, short enough for a seventh of a small phone. */
  weekdays: readonly string[];
};

/** «Отчёты»: the calendar of the period and the choice of a year. */
export const reportPeriodWords: Record<Locale, Words> = {
  pl: {
    choose: 'Wybierz',
    yearTitle: 'Który rok?',
    currentYear: 'Bieżący rok: 1 stycznia – dziś',
    wholeYear: 'Cały rok: 1 stycznia – 31 grudnia',
    yearOf: '{year} rok',
    previousYear: 'Poprzedni rok',
    nextYear: 'Następny rok',
    yearsError: 'Nie udało się wczytać wcześniejszych lat.',
    weekdays: ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'],
  },
  en: {
    choose: 'Choose',
    yearTitle: 'Which year?',
    currentYear: 'This year: 1 January – today',
    wholeYear: 'Whole year: 1 January – 31 December',
    yearOf: '{year}',
    previousYear: 'Previous year',
    nextYear: 'Next year',
    yearsError: 'Could not load the earlier years.',
    weekdays: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
  },
  uk: {
    choose: 'Виберіть',
    yearTitle: 'Який рік?',
    currentYear: 'Поточний рік: 1 січня – сьогодні',
    wholeYear: 'Увесь рік: 1 січня – 31 грудня',
    yearOf: '{year} рік',
    previousYear: 'Попередній рік',
    nextYear: 'Наступний рік',
    yearsError: 'Не вдалося завантажити попередні роки.',
    weekdays: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'],
  },
  ru: {
    choose: 'Выберите',
    yearTitle: 'Какой год?',
    currentYear: 'Текущий год: 1 января – сегодня',
    wholeYear: 'Весь год: 1 января – 31 декабря',
    yearOf: '{year} год',
    previousYear: 'Предыдущий год',
    nextYear: 'Следующий год',
    yearsError: 'Не удалось загрузить прошлые годы.',
    weekdays: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
  },
  lt: {
    choose: 'Pasirinkti',
    yearTitle: 'Kurie metai?',
    currentYear: 'Šie metai: sausio 1 d. – šiandien',
    wholeYear: 'Visi metai: sausio 1 d. – gruodžio 31 d.',
    yearOf: '{year} m.',
    previousYear: 'Ankstesni metai',
    nextYear: 'Kiti metai',
    yearsError: 'Nepavyko įkelti ankstesnių metų.',
    weekdays: ['Pr', 'An', 'Tr', 'Kt', 'Pn', 'Št', 'Sk'],
  },
  de: {
    choose: 'Wählen',
    yearTitle: 'Welches Jahr?',
    currentYear: 'Dieses Jahr: 1. Januar – heute',
    wholeYear: 'Ganzes Jahr: 1. Januar – 31. Dezember',
    yearOf: '{year}',
    previousYear: 'Voriges Jahr',
    nextYear: 'Nächstes Jahr',
    yearsError: 'Frühere Jahre konnten nicht geladen werden.',
    weekdays: ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
  },
  fr: {
    choose: 'Choisir',
    yearTitle: 'Quelle année ?',
    currentYear: 'Cette année : 1er janvier – aujourd’hui',
    wholeYear: 'Année entière : 1er janvier – 31 décembre',
    yearOf: '{year}',
    previousYear: 'Année précédente',
    nextYear: 'Année suivante',
    yearsError: 'Impossible de charger les années précédentes.',
    weekdays: ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'],
  },
  es: {
    choose: 'Elegir',
    yearTitle: '¿Qué año?',
    currentYear: 'Este año: 1 de enero – hoy',
    wholeYear: 'Todo el año: 1 de enero – 31 de diciembre',
    yearOf: '{year}',
    previousYear: 'Año anterior',
    nextYear: 'Año siguiente',
    yearsError: 'No se pudieron cargar los años anteriores.',
    weekdays: ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'],
  },
  it: {
    choose: 'Scegli',
    yearTitle: 'Quale anno?',
    currentYear: 'Quest’anno: 1 gennaio – oggi',
    wholeYear: 'Tutto l’anno: 1 gennaio – 31 dicembre',
    yearOf: '{year}',
    previousYear: 'Anno precedente',
    nextYear: 'Anno successivo',
    yearsError: 'Impossibile caricare gli anni precedenti.',
    weekdays: ['Lu', 'Ma', 'Me', 'Gi', 'Ve', 'Sa', 'Do'],
  },
  pt: {
    choose: 'Escolher',
    yearTitle: 'Que ano?',
    currentYear: 'Este ano: 1 de janeiro – hoje',
    wholeYear: 'Ano inteiro: 1 de janeiro – 31 de dezembro',
    yearOf: '{year}',
    previousYear: 'Ano anterior',
    nextYear: 'Ano seguinte',
    yearsError: 'Não foi possível carregar os anos anteriores.',
    weekdays: ['Sg', 'Te', 'Qa', 'Qi', 'Sx', 'Sá', 'Do'],
  },
};
