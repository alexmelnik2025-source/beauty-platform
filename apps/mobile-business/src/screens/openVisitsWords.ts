import type { Locale } from '../api';
import type { PluralForm } from '../plural';

type Forms = Record<PluralForm, string>;
type Words = {
  /** After a number: the specialists of a day. */
  staff: Forms;
  left: Forms;
  all: string;
  filter: string;
  queue: string;
  step: string;
  capped: string;
};

/** «Закрыть визиты»: a day and its visits one after another. */
export const openVisitsWords: Record<Locale, Words> = {
  pl: {
    staff: {
      one: 'specjalista',
      few: 'specjalistów',
      many: 'specjalistów',
      other: 'specjalistów',
    },
    left: {
      one: 'Do rozliczenia została {n} wizyta.',
      few: 'Do rozliczenia zostały {n} wizyty.',
      many: 'Do rozliczenia zostało {n} wizyt.',
      other: 'Do rozliczenia zostało {n} wizyt.',
    },
    all: 'Wszystkie',
    filter: 'Specjalista',
    queue: 'Rozlicz po kolei',
    step: 'Wizyta {n} z {total}',
    capped: 'Wczytano {n} z {total}. Pozostałe pojawią się, gdy zamkniesz nowsze wizyty.',
  },
  en: {
    staff: {
      one: 'specialist',
      few: 'specialists',
      many: 'specialists',
      other: 'specialists',
    },
    left: {
      one: '{n} visit left to check out.',
      few: '{n} visits left to check out.',
      many: '{n} visits left to check out.',
      other: '{n} visits left to check out.',
    },
    all: 'All',
    filter: 'Specialist',
    queue: 'Check out one by one',
    step: 'Visit {n} of {total}',
    capped: 'Loaded {n} of {total}. The rest will appear once you close newer visits.',
  },
  uk: {
    staff: { one: 'майстер', few: 'майстри', many: 'майстрів', other: 'майстрів' },
    left: {
      one: 'Залишилося розрахувати {n} візит.',
      few: 'Залишилося розрахувати {n} візити.',
      many: 'Залишилося розрахувати {n} візитів.',
      other: 'Залишилося розрахувати {n} візитів.',
    },
    all: 'Усі',
    filter: 'Майстер',
    queue: 'Розрахувати по черзі',
    step: 'Візит {n} з {total}',
    capped: 'Завантажено {n} з {total}. Решта з’явиться, коли закриєте новіші візити.',
  },
  ru: {
    staff: { one: 'мастер', few: 'мастера', many: 'мастеров', other: 'мастеров' },
    left: {
      one: 'Осталось рассчитать {n} визит.',
      few: 'Осталось рассчитать {n} визита.',
      many: 'Осталось рассчитать {n} визитов.',
      other: 'Осталось рассчитать {n} визитов.',
    },
    all: 'Все',
    filter: 'Мастер',
    queue: 'Рассчитать по очереди',
    step: 'Визит {n} из {total}',
    capped: 'Загружено {n} из {total}. Остальные появятся, когда закроете более новые визиты.',
  },
};
