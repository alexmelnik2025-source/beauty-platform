import type { Locale } from '../api';
import { dayCount, type DayCount } from './dayCount';

type Words = {
  today: string;
  tomorrow: string;
  /** "in 1 h 20 min". */
  soon: string;
  /** From the day after tomorrow on. */
  days: DayCount;
};

/** How long until a visit. Lower case: a sentence or a label may start with it. */
export const timeLeftWords = {
  pl: {
    today: 'dziś',
    tomorrow: 'jutro',
    soon: 'za {time}',
    days: dayCount('pl', 'za {days}', { one: 'dzień', few: 'dni', other: 'dni' }),
  },
  en: {
    today: 'today',
    tomorrow: 'tomorrow',
    soon: 'in {time}',
    days: dayCount('en', 'in {days}', { one: 'day', other: 'days' }),
  },
  uk: {
    today: 'сьогодні',
    tomorrow: 'завтра',
    soon: 'через {time}',
    days: dayCount('uk', 'через {days}', { one: 'день', few: 'дні', other: 'днів' }),
  },
  ru: {
    today: 'сегодня',
    tomorrow: 'завтра',
    soon: 'через {time}',
    days: dayCount('ru', 'через {days}', { one: 'день', few: 'дня', other: 'дней' }),
  },
  tr: {
    today: 'bugün',
    tomorrow: 'yarın',
    soon: '{time} sonra',
    days: dayCount('tr', '{days} sonra', { other: 'gün' }),
  },
  sq: {
    today: 'sot',
    tomorrow: 'nesër',
    soon: 'pas {time}',
    days: dayCount('sq', 'pas {days}', { one: 'dite', other: 'ditësh' }),
  },
  lt: {
    today: 'šiandien',
    tomorrow: 'rytoj',
    soon: 'po {time}',
    days: dayCount('lt', 'po {days}', { one: 'dienos', other: 'dienų' }),
  },
  de: {
    today: 'heute',
    tomorrow: 'morgen',
    soon: 'in {time}',
    days: dayCount('de', 'in {days}', { one: 'Tag', other: 'Tagen' }),
  },
  fr: {
    today: 'aujourd’hui',
    tomorrow: 'demain',
    soon: 'dans {time}',
    days: dayCount('fr', 'dans {days}', { one: 'jour', other: 'jours' }),
  },
  es: {
    today: 'hoy',
    tomorrow: 'mañana',
    soon: 'en {time}',
    days: dayCount('es', 'en {days}', { one: 'día', other: 'días' }),
  },
  it: {
    today: 'oggi',
    tomorrow: 'domani',
    soon: 'tra {time}',
    days: dayCount('it', 'tra {days}', { one: 'giorno', other: 'giorni' }),
  },
  pt: {
    today: 'hoje',
    tomorrow: 'amanhã',
    soon: 'daqui a {time}',
    days: dayCount('pt', 'daqui a {days}', { one: 'dia', other: 'dias' }),
  },
  lv: {
    today: 'šodien',
    tomorrow: 'rīt',
    soon: 'pēc {time}',
    days: dayCount('lv', 'pēc {days}', { one: 'dienas', other: 'dienām' }),
  },
  et: {
    today: 'täna',
    tomorrow: 'homme',
    soon: '{time} pärast',
    days: dayCount('et', '{days} pärast', { other: 'päeva' }),
  },
  cs: {
    today: 'dnes',
    tomorrow: 'zítra',
    soon: 'za {time}',
    days: dayCount('cs', 'za {days}', { one: 'den', few: 'dny', other: 'dní' }),
  },
  sk: {
    today: 'dnes',
    tomorrow: 'zajtra',
    soon: 'o {time}',
    days: dayCount('sk', 'o {days}', { one: 'deň', few: 'dni', other: 'dní' }),
  },
  nl: {
    today: 'vandaag',
    tomorrow: 'morgen',
    soon: 'over {time}',
    days: dayCount('nl', 'over {days}', { one: 'dag', other: 'dagen' }),
  },
  ro: {
    today: 'astăzi',
    tomorrow: 'mâine',
    soon: 'peste {time}',
    days: dayCount('ro', 'peste {days}', { one: 'zi', few: 'zile', other: 'de zile' }),
  },
  bg: {
    today: 'днес',
    tomorrow: 'утре',
    soon: 'след {time}',
    days: dayCount('bg', 'след {days}', { one: 'ден', other: 'дни' }),
  },
  hr: {
    today: 'danas',
    tomorrow: 'sutra',
    soon: 'za {time}',
    days: dayCount('hr', 'za {days}', { one: 'dan', few: 'dana', other: 'dana' }),
  },
  sl: {
    today: 'danes',
    tomorrow: 'jutri',
    soon: 'čez {time}',
    days: dayCount('sl', 'čez {days}', { one: 'dan', few: 'dni', other: 'dni' }),
  },
  da: {
    today: 'i dag',
    tomorrow: 'i morgen',
    soon: 'om {time}',
    days: dayCount('da', 'om {days}', { one: 'dag', other: 'dage' }),
  },
  sv: {
    today: 'i dag',
    tomorrow: 'i morgon',
    soon: 'om {time}',
    days: dayCount('sv', 'om {days}', { one: 'dag', other: 'dagar' }),
  },
  fi: {
    today: 'tänään',
    tomorrow: 'huomenna',
    soon: '{time} kuluttua',
    days: dayCount('fi', '{days} kuluttua', { other: 'päivän' }),
  },
  el: {
    today: 'σήμερα',
    tomorrow: 'αύριο',
    soon: 'σε {time}',
    days: dayCount('el', 'σε {days}', { one: 'ημέρα', other: 'ημέρες' }),
  },
  hu: {
    today: 'ma',
    tomorrow: 'holnap',
    soon: '{time} múlva',
    days: dayCount('hu', '{days} múlva', { other: 'nap' }),
  },
} satisfies Record<Locale, Words>;
