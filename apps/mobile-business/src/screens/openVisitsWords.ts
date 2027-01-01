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
  lt: {
    staff: {
      one: 'specialistas',
      few: 'specialistai',
      many: 'specialistų',
      other: 'specialistų',
    },
    left: {
      one: 'Liko užbaigti {n} vizitą.',
      few: 'Liko užbaigti {n} vizitus.',
      many: 'Liko užbaigti {n} vizitų.',
      other: 'Liko užbaigti {n} vizitų.',
    },
    all: 'Visi',
    filter: 'Specialistas',
    queue: 'Užbaigti iš eilės',
    step: 'Vizitas {n} iš {total}',
    capped: 'Įkelta {n} iš {total}. Likę vizitai atsiras, kai užbaigsite naujesnius.',
  },
  de: {
    staff: {
      one: 'Fachkraft',
      few: 'Fachkräfte',
      many: 'Fachkräfte',
      other: 'Fachkräfte',
    },
    left: {
      one: 'Noch {n} Termin abzurechnen.',
      few: 'Noch {n} Termine abzurechnen.',
      many: 'Noch {n} Termine abzurechnen.',
      other: 'Noch {n} Termine abzurechnen.',
    },
    all: 'Alle',
    filter: 'Fachkraft',
    queue: 'Nacheinander abrechnen',
    step: 'Termin {n} von {total}',
    capped:
      '{n} von {total} geladen. Die übrigen erscheinen, sobald Sie neuere Termine abschließen.',
  },
  fr: {
    staff: {
      one: 'spécialiste',
      few: 'spécialistes',
      many: 'spécialistes',
      other: 'spécialistes',
    },
    left: {
      one: 'Reste {n} rendez-vous à encaisser.',
      few: 'Restent {n} rendez-vous à encaisser.',
      many: 'Restent {n} rendez-vous à encaisser.',
      other: 'Restent {n} rendez-vous à encaisser.',
    },
    all: 'Tous',
    filter: 'Spécialiste',
    queue: 'Encaisser un par un',
    step: 'Rendez-vous {n} sur {total}',
    capped:
      '{n} sur {total} chargés. Les autres apparaîtront quand vous aurez clôturé les plus récents.',
  },
  es: {
    staff: {
      one: 'especialista',
      few: 'especialistas',
      many: 'especialistas',
      other: 'especialistas',
    },
    left: {
      one: 'Queda {n} cita por cobrar.',
      few: 'Quedan {n} citas por cobrar.',
      many: 'Quedan {n} citas por cobrar.',
      other: 'Quedan {n} citas por cobrar.',
    },
    all: 'Todas',
    filter: 'Especialista',
    queue: 'Cobrar una a una',
    step: 'Cita {n} de {total}',
    capped: 'Cargadas {n} de {total}. Las demás aparecerán cuando cierre las citas más recientes.',
  },
  it: {
    staff: {
      one: 'specialista',
      few: 'specialisti',
      many: 'specialisti',
      other: 'specialisti',
    },
    left: {
      one: 'Resta {n} appuntamento da incassare.',
      few: 'Restano {n} appuntamenti da incassare.',
      many: 'Restano {n} appuntamenti da incassare.',
      other: 'Restano {n} appuntamenti da incassare.',
    },
    all: 'Tutti',
    filter: 'Specialista',
    queue: 'Incassa uno alla volta',
    step: 'Appuntamento {n} di {total}',
    capped: 'Caricati {n} di {total}. Gli altri compariranno quando chiuderà quelli più recenti.',
  },
  pt: {
    staff: {
      one: 'especialista',
      few: 'especialistas',
      many: 'especialistas',
      other: 'especialistas',
    },
    left: {
      one: 'Falta cobrar {n} marcação.',
      few: 'Falta cobrar {n} marcações.',
      many: 'Falta cobrar {n} marcações.',
      other: 'Falta cobrar {n} marcações.',
    },
    all: 'Todas',
    filter: 'Especialista',
    queue: 'Cobrar uma a uma',
    step: 'Marcação {n} de {total}',
    capped: 'Carregadas {n} de {total}. As restantes aparecem quando fechar as mais recentes.',
  },
};
