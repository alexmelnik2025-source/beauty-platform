import type { Locale } from './api';

/** How long until a visit: on the start screen's card. */
export const visitWhenWords = {
  pl: {
    nearest: 'Najbliższa wizyta',
    today: 'Dzisiaj',
    tomorrow: 'jutro',
    in: 'za {time}',
    days: { other: 'za {n} dni' },
  },
  en: {
    nearest: 'Next visit',
    today: 'Today',
    tomorrow: 'tomorrow',
    in: 'in {time}',
    days: { other: 'in {n} days' },
  },
  uk: {
    nearest: 'Найближчий візит',
    today: 'Сьогодні',
    tomorrow: 'завтра',
    in: 'через {time}',
    days: { one: 'через {n} день', few: 'через {n} дні', other: 'через {n} днів' },
  },
  ru: {
    nearest: 'Ближайший визит',
    today: 'Сегодня',
    tomorrow: 'завтра',
    in: 'через {time}',
    days: { one: 'через {n} день', few: 'через {n} дня', other: 'через {n} дней' },
  },
  tr: {
    nearest: 'Sıradaki randevu',
    today: 'Bugün',
    tomorrow: 'yarın',
    in: '{time} sonra',
    days: { other: '{n} gün sonra' },
  },
  sq: {
    nearest: 'Takimi i ardhshëm',
    today: 'Sot',
    tomorrow: 'nesër',
    in: 'pas {time}',
    days: { other: 'pas {n} ditësh' },
  },
  lt: {
    nearest: 'Artimiausias vizitas',
    today: 'Šiandien',
    tomorrow: 'rytoj',
    in: 'po {time}',
    days: { one: 'po {n} dienos', other: 'po {n} dienų' },
  },
  de: {
    nearest: 'Nächster Termin',
    today: 'Heute',
    tomorrow: 'morgen',
    in: 'in {time}',
    days: { other: 'in {n} Tagen' },
  },
  fr: {
    nearest: 'Prochain rendez-vous',
    today: 'Aujourd’hui',
    tomorrow: 'demain',
    in: 'dans {time}',
    days: { other: 'dans {n} jours' },
  },
  es: {
    nearest: 'Próxima cita',
    today: 'Hoy',
    tomorrow: 'mañana',
    in: 'en {time}',
    days: { other: 'en {n} días' },
  },
  it: {
    nearest: 'Prossimo appuntamento',
    today: 'Oggi',
    tomorrow: 'domani',
    in: 'tra {time}',
    days: { other: 'tra {n} giorni' },
  },
  pt: {
    nearest: 'Próxima marcação',
    today: 'Hoje',
    tomorrow: 'amanhã',
    in: 'daqui a {time}',
    days: { other: 'daqui a {n} dias' },
  },
  lv: {
    nearest: 'Tuvākā vizīte',
    today: 'Šodien',
    tomorrow: 'rīt',
    in: 'pēc {time}',
    days: { one: 'pēc {n} dienas', other: 'pēc {n} dienām' },
  },
  et: {
    nearest: 'Järgmine visiit',
    today: 'Täna',
    tomorrow: 'homme',
    in: '{time} pärast',
    days: { other: '{n} päeva pärast' },
  },
  cs: {
    nearest: 'Nejbližší návštěva',
    today: 'Dnes',
    tomorrow: 'zítra',
    in: 'za {time}',
    days: { few: 'za {n} dny', other: 'za {n} dní' },
  },
  sk: {
    nearest: 'Najbližšia návšteva',
    today: 'Dnes',
    tomorrow: 'zajtra',
    in: 'o {time}',
    days: { few: 'o {n} dni', other: 'o {n} dní' },
  },
  nl: {
    nearest: 'Volgende afspraak',
    today: 'Vandaag',
    tomorrow: 'morgen',
    in: 'over {time}',
    days: { other: 'over {n} dagen' },
  },
  ro: {
    nearest: 'Următoarea programare',
    today: 'Astăzi',
    tomorrow: 'mâine',
    in: 'peste {time}',
    days: { few: 'peste {n} zile', other: 'peste {n} de zile' },
  },
  bg: {
    nearest: 'Следващо посещение',
    today: 'Днес',
    tomorrow: 'утре',
    in: 'след {time}',
    days: { other: 'след {n} дни' },
  },
  hr: {
    nearest: 'Sljedeći termin',
    today: 'Danas',
    tomorrow: 'sutra',
    in: 'za {time}',
    days: { one: 'za {n} dan', other: 'za {n} dana' },
  },
  sl: {
    nearest: 'Naslednji termin',
    today: 'Danes',
    tomorrow: 'jutri',
    in: 'čez {time}',
    days: { one: 'čez {n} dan', other: 'čez {n} dni' },
  },
  da: {
    nearest: 'Næste tid',
    today: 'I dag',
    tomorrow: 'i morgen',
    in: 'om {time}',
    days: { other: 'om {n} dage' },
  },
  sv: {
    nearest: 'Nästa bokning',
    today: 'I dag',
    tomorrow: 'i morgon',
    in: 'om {time}',
    days: { other: 'om {n} dagar' },
  },
  fi: {
    nearest: 'Seuraava varaus',
    today: 'Tänään',
    tomorrow: 'huomenna',
    in: '{time} päästä',
    days: { other: '{n} päivän päästä' },
  },
  el: {
    nearest: 'Επόμενο ραντεβού',
    today: 'Σήμερα',
    tomorrow: 'αύριο',
    in: 'σε {time}',
    days: { other: 'σε {n} ημέρες' },
  },
  hu: {
    nearest: 'Következő időpont',
    today: 'Ma',
    tomorrow: 'holnap',
    in: '{time} múlva',
    days: { other: '{n} nap múlva' },
  },
} satisfies Record<
  Locale,
  {
    nearest: string;
    today: string;
    tomorrow: string;
    /** {time} = "1 h 20 min" */
    in: string;
    days: { one?: string; few?: string; other: string };
  }
>;
