import { dateFormatter } from '../dateFormatter';
import type { Locale } from '../api';
import { isScheduleDate } from '../day';
import { pluralForm } from '../plural';

export const reportLabels = {
  pl: {
    period: 'Okres',
    openDay: 'Otwórz dzień',
    revenue: 'Przychód z usług',
    team: 'Zespół',
    stock: 'Magazyn',
    clients: 'nowi, nieobecności',
    payments: 'Płatności i kasa',
    files: 'Pliki dla księgowości',
    staff: ['osoba', 'osoby', 'osób'],
    paid: ['opłacona wizyta', 'opłacone wizyty', 'opłaconych wizyt'],
    visits: ['wizyta', 'wizyty', 'wizyt'],
    showAll: 'Pokaż wszystkie',
    tap: 'Wybierz specjalistę, aby zobaczyć prowizję, wypłatę i napiwki.',
    received: 'Dostarczono',
    extra: 'Nadwyżka',
    missing: 'Brakuje',
    inventory: 'Inwentaryzacja',
    deliveries: 'Dostawy',
    unbookedHint: 'Bez rezerwacji, pomijając odwołane wizyty.',
    discountHint: 'Przychód uwzględnia już rabaty.',
    occupancyHint: 'Zajęte godziny i przychód na godzinę grafiku.',
    busyHoursHint: 'Godziny rozpoczęcia wizyt bez odwołań.',
    byDayHint: 'Najlepszy dzień jest pogrubiony. Dotknij, by otworzyć kalendarz.',
    tipsHint: 'Napiwki nie wchodzą do przychodu salonu.',
    productsHint: 'Sprzedaż na wizytach, osobno od usług.',
    idleProductsHint: 'Stan i ceny sprzedaży na dziś.',
    stocktakesHint: 'Różnice według dzisiejszych cen sprzedaży.',
    deliveriesHint: 'Tylko znane ceny zakupu na dziś.',
    writeOffsHint: 'Zużycie i straty w bieżących cenach sprzedaży.',
    topClientsHint: 'Według przychodu. Dotknij, aby otworzyć kartę.',
    rebookingHint: 'Kolejna wizyta u dowolnego specjalisty.',
    newcomersHint: 'Pierwsza wizyta w wybranym okresie.',
    overdueClientsHint: 'Od 3 wizyt, po zwykłej przerwie, bez kolejnej rezerwacji.',
    noShowClientsHint: 'Co najmniej jedna nieobecność w ostatnich 12 miesiącach.',
    onceClientsHint: 'Jedna wizyta 1–12 miesięcy temu, bez kolejnej rezerwacji.',
    marketingHint: 'Zgody klientów z tego okresu.',
    noticeHint: 'Tylko wizyty odwołane przez klientów.',
    leadHint: 'Bez odwołań i wpisów po wizycie.',
    channelsHint: 'Źródła rezerwacji online.',
    ratingsHint: 'Opinie o wizytach w tym okresie.',
    vouchersHint: 'Przychód powstaje przy sprzedaży karty podarunkowej.',
    csvHint: 'Wizyty bez danych kontaktowych klientów.',
    productsCsvHint: 'Data, specjalista, liczba sztuk i kwota.',
    payoutCsvHint: 'Przychód, prowizje, napiwki i wypłaty.',
    stockHistoryCsvHint: 'Zmiany stanu, kto i kiedy je wprowadził.',
    tillCsvHint: 'Wpłaty, wypłaty i zamknięcia kasy.',
    empty: 'Brak danych w tym okresie.',
  },
  en: {
    period: 'Period',
    openDay: 'Open day',
    revenue: 'Service revenue',
    team: 'Team',
    stock: 'Stock',
    clients: 'new, no-shows',
    payments: 'Payments and till',
    files: 'Files for the accountant',
    staff: ['specialist', 'specialists', 'specialists'],
    paid: ['paid visit', 'paid visits', 'paid visits'],
    visits: ['visit', 'visits', 'visits'],
    showAll: 'Show all',
    tap: 'Tap a specialist for commission, payout and tips.',
    received: 'Received',
    extra: 'Surplus',
    missing: 'Missing',
    inventory: 'Stocktake',
    deliveries: 'Deliveries',
    unbookedHint: 'No bookings, excluding cancellations.',
    discountHint: 'Revenue already reflects discounts.',
    occupancyHint: 'Booked time and revenue per scheduled hour.',
    busyHoursHint: 'Visit start times, excluding cancellations.',
    byDayHint: 'Best day in bold. Tap a day for the calendar.',
    tipsHint: 'Tips are excluded from salon revenue.',
    productsHint: 'Sales at visits, separate from services.',
    idleProductsHint: 'Current stock at today’s selling prices.',
    stocktakesHint: 'Differences at current selling prices.',
    deliveriesHint: 'Only known current purchase prices.',
    writeOffsHint: 'Usage and losses at current selling prices.',
    topClientsHint: 'Ranked by revenue. Tap to open a client card.',
    rebookingHint: 'Next booking with any specialist.',
    newcomersHint: 'First visit during the selected period.',
    overdueClientsHint: '3+ visits, past the usual interval, no next booking.',
    noShowClientsHint: 'At least one no-show in the last 12 months.',
    onceClientsHint: 'One visit 1–12 months ago, no next booking.',
    marketingHint: 'Consent from clients who visited this period.',
    noticeHint: 'Only cancellations by clients.',
    leadHint: 'Excludes cancellations and entries after the visit.',
    channelsHint: 'Sources of online bookings.',
    ratingsHint: 'Reviews of visits during this period.',
    vouchersHint: 'Voucher revenue is counted at sale.',
    csvHint: 'Visits without client contact details.',
    productsCsvHint: 'Date, specialist, quantity and amount.',
    payoutCsvHint: 'Revenue, commissions, tips and payouts.',
    stockHistoryCsvHint: 'Stock changes, who made them and when.',
    tillCsvHint: 'Cash in, cash out and till closings.',
    empty: 'No data for this period.',
  },
  uk: {
    period: 'Період',
    openDay: 'Відкрити день',
    revenue: 'Виторг від послуг',
    team: 'Команда',
    stock: 'Склад',
    clients: 'нові, неявки',
    payments: 'Оплати й каса',
    files: 'Файли для бухгалтера',
    staff: ['майстер', 'майстри', 'майстрів'],
    paid: ['оплачений візит', 'оплачені візити', 'оплачених візитів'],
    visits: ['візит', 'візити', 'візитів'],
    showAll: 'Показати всі',
    tap: 'Натисніть на майстра, щоб побачити комісію, суму до виплати й чайові.',
    received: 'Надійшло',
    extra: 'Надлишок',
    missing: 'Бракує',
    inventory: 'Інвентаризація',
    deliveries: 'Постачання',
    unbookedHint: 'Без записів, крім скасованих.',
    discountHint: 'Знижки вже враховані у виторгу.',
    occupancyHint: 'Зайнятий час і виторг за годину за графіком.',
    busyHoursHint: 'Початок візитів без скасованих.',
    byDayHint: 'Найкращий день виділено. Натисніть, щоб відкрити календар.',
    tipsHint: 'Чайові не входять у виторг салону.',
    productsHint: 'Продажі під час візитів окремо від послуг.',
    idleProductsHint: 'Залишки й ціни продажу на сьогодні.',
    stocktakesHint: 'Різниця за поточними цінами продажу.',
    deliveriesHint: 'Лише відомі закупівельні ціни на сьогодні.',
    writeOffsHint: 'Витрати й втрати за поточними цінами продажу.',
    topClientsHint: 'За виторгом. Натисніть, щоб відкрити картку.',
    rebookingHint: 'Наступний запис до будь-якого майстра.',
    newcomersHint: 'Перший візит за обраний період.',
    overdueClientsHint: 'Від 3 візитів, звична перерва минула, запису немає.',
    noShowClientsHint: 'Хоча б одна неявка за останні 12 місяців.',
    onceClientsHint: 'Один візит 1–12 місяців тому без нового запису.',
    marketingHint: 'Згода клієнтів обраного періоду.',
    noticeHint: 'Лише скасування клієнтами.',
    leadHint: 'Без скасувань і записів після візиту.',
    channelsHint: 'Джерела онлайн-записів.',
    ratingsHint: 'Відгуки про візити за цей період.',
    vouchersHint: 'Виторг враховано під час продажу сертифіката.',
    csvHint: 'Візити без контактів клієнтів.',
    productsCsvHint: 'Дата, майстер, кількість і сума.',
    payoutCsvHint: 'Виторг, комісії, чайові та виплати.',
    stockHistoryCsvHint: 'Зміни залишків, хто й коли їх вніс.',
    tillCsvHint: 'Внесення, вилучення й закриття каси.',
    empty: 'За цей період немає даних.',
  },
  ru: {
    period: 'Период',
    openDay: 'Открыть день',
    revenue: 'Выручка от услуг',
    team: 'Команда',
    stock: 'Склад',
    clients: 'новые, неявки',
    payments: 'Оплаты и касса',
    files: 'Файлы для бухгалтера',
    staff: ['мастер', 'мастера', 'мастеров'],
    paid: ['оплаченный визит', 'оплаченных визита', 'оплаченных визитов'],
    visits: ['визит', 'визита', 'визитов'],
    showAll: 'Показать все',
    tap: 'Нажми на мастера: комиссия, к выплате и чаевые.',
    received: 'Пришло',
    extra: 'Излишек',
    missing: 'Не хватает',
    inventory: 'Инвентаризация',
    deliveries: 'Поставки',
    unbookedHint: 'Без записей, кроме отменённых.',
    discountHint: 'Скидки уже вычтены из выручки.',
    occupancyHint: 'Занятое время и выручка за час по графику.',
    busyHoursHint: 'Начало визитов без учёта отмен.',
    byDayHint: 'Лучший день выделен. Нажмите на день для перехода в календарь.',
    tipsHint: 'Чаевые не входят в выручку салона.',
    productsHint: 'Продажи на визитах отдельно от услуг.',
    idleProductsHint: 'Остатки и цены продажи на сегодня.',
    stocktakesHint: 'Разница по сегодняшним ценам продажи.',
    deliveriesHint: 'В сумме только известные цены закупки на сегодня.',
    writeOffsHint: 'Расход и потери по текущим ценам продажи.',
    topClientsHint: 'По выручке. Нажмите, чтобы открыть карточку.',
    rebookingHint: 'Следующая запись к любому мастеру.',
    newcomersHint: 'Первый визит в выбранном периоде.',
    overdueClientsHint: 'От 3 визитов, обычный перерыв прошёл, записи нет.',
    noShowClientsHint: 'Хотя бы одна неявка за последние 12 месяцев.',
    onceClientsHint: 'Один визит 1–12 месяцев назад без новой записи.',
    marketingHint: 'Согласия клиентов выбранного периода.',
    noticeHint: 'Только отмены клиентами.',
    leadHint: 'Без отмен и записей после визита.',
    channelsHint: 'Источники онлайн-записей.',
    ratingsHint: 'Отзывы о визитах за период.',
    vouchersHint: 'Доход учтён при продаже сертификата.',
    csvHint: 'Визиты без контактов клиентов.',
    productsCsvHint: 'Дата, мастер, количество и сумма.',
    payoutCsvHint: 'Выручка, комиссии, чаевые и выплаты.',
    stockHistoryCsvHint: 'Изменения остатков, кто и когда их внёс.',
    tillCsvHint: 'Внесения, изъятия и закрытия кассы.',
    empty: 'За этот период данных нет.',
  },
} as const;

export function reportCount(locale: Locale, key: 'staff' | 'paid' | 'visits', count: number) {
  if (!Number.isSafeInteger(count) || count < 0) return '—';
  if (key !== 'staff' && key !== 'paid' && key !== 'visits') return '—';
  const form = pluralForm(locale, count);
  const words = reportLabels[locale][key];
  return count + ' ' + words[form === 'one' ? 0 : form === 'few' ? 1 : 2];
}

function reportKeyDate(key: string) {
  const day = key?.length === 7 ? key + '-01' : key;
  return isScheduleDate(day) ? new Date(day) : null;
}

const chartDates = {
  day: dateFormatter({ day: 'numeric', month: 'short' }),
  dayYear: dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' }),
  month: dateFormatter({ month: 'short' }),
  monthYear: dateFormatter({ month: 'short', year: 'numeric' }),
};

export function reportDate(key: string, locale: Locale, includeYear = false) {
  const date = reportKeyDate(key);
  if (!date) return '—';
  const month = key.length === 7;
  const format = month
    ? includeYear
      ? chartDates.monthYear
      : chartDates.month
    : includeYear
      ? chartDates.dayYear
      : chartDates.day;
  return format(locale === 'en' ? 'en-GB' : locale, 'UTC')
    .format(date)
    .replace(/\.$/, '');
}

export function reportDates(from: string, to: string, locale: Locale) {
  if (!isScheduleDate(from) || !isScheduleDate(to) || from > to) return '—';
  const format = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: from.slice(0, 4) === to.slice(0, 4) ? undefined : 'numeric',
  });
  const start = new Date(from);
  const end = new Date(to);
  if (from === to) return format.format(start);
  return format.formatRange?.(start, end) ?? format.format(start) + ' – ' + format.format(end);
}

export function reportPointTitle(key: string, locale: Locale) {
  const date = reportKeyDate(key);
  if (!date) return '—';
  const monthly = key.length === 7;
  const title = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, {
    timeZone: 'UTC',
    weekday: monthly ? undefined : 'long',
    day: monthly ? undefined : 'numeric',
    month: 'long',
    year: monthly ? 'numeric' : undefined,
  }).format(date);
  return title.charAt(0).toLocaleUpperCase(locale) + title.slice(1);
}
