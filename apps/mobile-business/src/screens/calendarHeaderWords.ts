export const calendarHeaderWords = {
  pl: {
    missingServiceName: 'Brak nazwy usługi',
    byStaff: 'Według specjalistów',
    title: 'Podsumowanie dnia',
    open: 'Otwórz',
    back: 'Kalendarz',
    all: 'Wszyscy',
    tillOpen: 'kasa otwarta',
    tillClosed: 'kasa zamknięta',
    visits: { one: 'wizyta', few: 'wizyty', other: 'wizyt' },
  },
  en: {
    missingServiceName: 'Service name missing',
    byStaff: 'By specialist',
    title: 'Day summary',
    open: 'Open',
    back: 'Calendar',
    all: 'All',
    tillOpen: 'till open',
    tillClosed: 'till closed',
    visits: { one: 'visit', few: 'visits', other: 'visits' },
  },
  uk: {
    missingServiceName: 'Немає назви послуги',
    byStaff: 'За майстрами',
    title: 'Підсумок дня',
    open: 'Відкрити',
    back: 'Календар',
    all: 'Усі',
    tillOpen: 'каса відкрита',
    tillClosed: 'каса закрита',
    visits: { one: 'візит', few: 'візити', other: 'візитів' },
  },
  ru: {
    missingServiceName: 'Нет названия услуги',
    byStaff: 'По мастерам',
    title: 'Итог дня',
    open: 'Открыть',
    back: 'Календарь',
    all: 'Все',
    tillOpen: 'касса открыта',
    tillClosed: 'касса закрыта',
    visits: { one: 'визит', few: 'визита', other: 'визитов' },
  },
  sq: {
    missingServiceName: 'Mungon emri i shërbimit',
    byStaff: 'Sipas specialistit',
    title: 'Përmbledhja e ditës',
    open: 'Hap',
    back: 'Kalendari',
    all: 'Të gjithë',
    tillOpen: 'arka e hapur',
    tillClosed: 'arka e mbyllur',
    visits: { one: 'vizitë', few: 'vizita', other: 'vizita' },
  },
  tr: {
    missingServiceName: 'Hizmet adı eksik',
    byStaff: 'Uzmana göre',
    title: 'Gün özeti',
    open: 'Aç',
    back: 'Takvim',
    all: 'Tümü',
    tillOpen: 'kasa açık',
    tillClosed: 'kasa kapalı',
    visits: { one: 'randevu', few: 'randevu', other: 'randevu' },
  },
};

export function visitCount(count: number, locale: keyof typeof calendarHeaderWords) {
  // Hermes versions without Intl.PluralRules still need the integer forms.
  const last = count % 10;
  const lastTwo = count % 100;
  const eastSlavic = locale === 'ru' || locale === 'uk';
  const one = eastSlavic ? last === 1 && lastTwo !== 11 : count === 1;
  const few =
    (eastSlavic || locale === 'pl') && last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14);
  const words = calendarHeaderWords[locale].visits;
  return count + ' ' + (one ? words.one : few ? words.few : words.other);
}
