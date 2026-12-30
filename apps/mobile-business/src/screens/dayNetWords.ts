import type { DaySummary, DayNet, Locale } from '../api';
import { percentText } from '../commissions';
import { fill, type Dictionary } from '../i18n';

export const dayNetWords = {
  ru: {
    net: 'Чистыми салону',
    netShort: 'Чистыми',
    netHint: 'чистыми',
    revenue: 'Выручка',
    specialists: 'Мастерам',
    specialist: 'Мастеру',
    cost: 'Закупка',
    productCost: 'Закупка товаров',
    noCost: 'не указана',
    withoutCost: 'не указана для {n} шт.',
    rungUp: 'Пробито',
    withoutVat: 'Без VAT',
    ofGross: '{percent} от полной цены',
    ofNet: '{percent} от цены без VAT',
    seller: 'продал {name}',
    other: 'Другим способом',
    tips: 'Чаевые {amount}: целиком мастерам, в выручку не входят',
    vouchers: 'Продано сертификатов на {amount}: в выручку не входят',
    delivery: 'Доставка {amount}: в выручку не входит',
    vatMissing: 'пока не вычтен',
    setUp: 'Настроить',
    settings: 'VAT и проценты',
    settingsHint: 'Ставки VAT и от какой цены процент мастера',
    pays: 'Салон платит VAT',
    yes: 'Да',
    no: 'Нет',
    servicesRate: 'VAT на услуги',
    productsRate: 'VAT на косметику',
    base: 'Процент мастера считать от цены',
    withVat: 'с VAT',
    noVat: 'без VAT',
    percents: 'Проценты мастеров',
    percentsHint: 'у каждого свой, в «Команде»',
    later: 'Новые настройки действуют с сегодняшнего дня. Прошлые дни не меняются.',
    firstTime: 'VAT учтём и в прошлых днях. Процент мастера меняется только с сегодняшнего дня.',
    invalid: 'Введите число от 0 до 100, не больше одного знака после запятой',
  },
  uk: {
    net: 'Чистими салону',
    netShort: 'Чистими',
    netHint: 'чистими',
    revenue: 'Виторг',
    specialists: 'Майстрам',
    specialist: 'Майстру',
    cost: 'Закупівля',
    productCost: 'Закупівля товарів',
    noCost: 'не вказана',
    withoutCost: 'не вказана для {n} шт.',
    rungUp: 'Пробито',
    withoutVat: 'Без VAT',
    ofGross: '{percent} від повної ціни',
    ofNet: '{percent} від ціни без VAT',
    seller: 'продаж: {name}',
    other: 'Іншим способом',
    tips: 'Чайові {amount}: повністю майстрам, у виторг не входять',
    vouchers: 'Продано сертифікатів на {amount}: у виторг не входять',
    delivery: 'Доставка {amount}: у виторг не входить',
    vatMissing: 'поки не віднято',
    setUp: 'Налаштувати',
    settings: 'VAT і відсотки',
    settingsHint: 'Ставки VAT і від якої ціни відсоток майстра',
    pays: 'Салон платить VAT',
    yes: 'Так',
    no: 'Ні',
    servicesRate: 'VAT на послуги',
    productsRate: 'VAT на косметику',
    base: 'Відсоток майстра рахувати від ціни',
    withVat: 'з VAT',
    noVat: 'без VAT',
    percents: 'Відсотки майстрів',
    percentsHint: 'у кожного свій, у «Команді»',
    later: 'Нові налаштування діють із сьогоднішнього дня. Минулі дні не змінюються.',
    firstTime:
      'VAT врахуємо і в минулих днях. Відсоток майстра змінюється лише із сьогоднішнього дня.',
    invalid: 'Введіть число від 0 до 100, не більше одного знака після коми',
  },
  pl: {
    net: 'Na czysto dla salonu',
    netShort: 'Na czysto',
    netHint: 'na czysto',
    revenue: 'Przychód',
    specialists: 'Dla specjalistów',
    specialist: 'Dla specjalisty',
    cost: 'Zakup',
    productCost: 'Zakup produktów',
    noCost: 'nie podano',
    withoutCost: 'nie podano dla {n} szt.',
    rungUp: 'Nabito',
    withoutVat: 'Bez VAT',
    ofGross: '{percent} od pełnej ceny',
    ofNet: '{percent} od ceny bez VAT',
    seller: 'sprzedaż: {name}',
    other: 'Inaczej',
    tips: 'Napiwki {amount}: w całości dla specjalistów, poza przychodem',
    vouchers: 'Sprzedane karty podarunkowe {amount}: poza przychodem',
    delivery: 'Dostawa {amount}: poza przychodem',
    vatMissing: 'jeszcze nieodjęty',
    setUp: 'Ustaw',
    settings: 'VAT i procenty',
    settingsHint: 'Stawki VAT i od jakiej ceny procent specjalisty',
    pays: 'Salon płaci VAT',
    yes: 'Tak',
    no: 'Nie',
    servicesRate: 'VAT na usługi',
    productsRate: 'VAT na kosmetyki',
    base: 'Procent specjalisty licz od ceny',
    withVat: 'z VAT',
    noVat: 'bez VAT',
    percents: 'Procenty specjalistów',
    percentsHint: 'każdy ma swój, w „Zespole”',
    later: 'Nowe ustawienia działają od dziś. Poprzednie dni się nie zmieniają.',
    firstTime:
      'VAT uwzględnimy też w poprzednich dniach. Procent specjalisty zmienia się dopiero od dziś.',
    invalid: 'Wpisz liczbę od 0 do 100, najwyżej z jednym miejscem po przecinku',
  },
  en: {
    net: 'Net to salon',
    netShort: 'Net',
    netHint: 'net',
    revenue: 'Revenue',
    specialists: 'To specialists',
    specialist: 'To specialist',
    cost: 'Purchase cost',
    productCost: 'Cost of products',
    noCost: 'not given',
    withoutCost: 'not given for {n} pcs',
    rungUp: 'Rung up',
    withoutVat: 'Without VAT',
    ofGross: '{percent} of the full price',
    ofNet: '{percent} of the price without VAT',
    seller: 'sold by {name}',
    other: 'Other',
    tips: 'Tips {amount}: all to specialists, not in revenue',
    vouchers: 'Vouchers sold {amount}: not in revenue',
    delivery: 'Delivery {amount}: not in revenue',
    vatMissing: 'not deducted yet',
    setUp: 'Set up',
    settings: 'VAT and commissions',
    settingsHint: 'VAT rates and the price commissions are counted from',
    pays: 'The salon pays VAT',
    yes: 'Yes',
    no: 'No',
    servicesRate: 'VAT on services',
    productsRate: 'VAT on cosmetics',
    base: 'Count commission from the price',
    withVat: 'with VAT',
    noVat: 'without VAT',
    percents: 'Specialists’ commissions',
    percentsHint: 'set for each person in Team',
    later: 'New settings apply from today. Past days do not change.',
    firstTime: 'VAT will also be counted for past days. Commissions change only from today.',
    invalid: 'Enter a number from 0 to 100 with at most one decimal place',
  },
};

/** "40%", or "40% от цены без VAT"; null when no single percent explains the amount. */
export function percentOf(
  percent: number | null | undefined,
  base: DaySummary['staff'][number]['commissionBase'],
  locale: Locale,
) {
  if (percent == null || !Number.isFinite(percent) || base === 'mixed') return null;
  const text = percentText(percent, locale);
  return base === 'net' ? fill(dayNetWords[locale].ofNet, { percent: text }) : text;
}

/** How the owner's day names the ways it was paid. */
type Method = DayNet['payments'][number]['method'];
const usual: Method[] = ['cash', 'card', 'blik'];
const place = (method: Method) => usual.indexOf(method) + 1 || usual.length + 1;
/** Cash, card and BLIK always stand in this order; the other ways keep theirs after them. */
export const byMethod = (a: Method, b: Method) => place(a) - place(b);

export function methodName(method: Method, locale: Locale, t: Dictionary) {
  const w = dayNetWords[locale];
  switch (method) {
    case 'cash':
    case 'card':
    case 'blik':
    case 'transfer':
      return t.visit.paymentMethods[method];
    case 'other':
      return w.other;
    case 'voucher':
      return t.day.voucher;
    case 'bonus':
      return t.day.bonusTender;
    default:
      return t.reports.paymentsUnknown;
  }
}
