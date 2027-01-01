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
};
