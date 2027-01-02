/** N26 "Więcej bonusów" of a client tier; the same words as in the salon's app. */
const words = {
  pl: {
    more: 'Więcej bonusów',
    other: 'Inne',
    less: 'Mniej bonusów',
    visit: 'Wizyta za {price}',
    pays: 'Klient płaci',
    earns: 'Dostaje bonusów',
    cost: 'Razem kosztuje Cię do',
    share: '{percent} ceny',
    note: 'Rabat poziomu włącza administrator przy płatności, nie łączy się z kodem. Przy akcji klient dostaje więcej bonusów z dwóch, nie oba.',
  },
  uk: {
    more: 'Більше бонусів',
    other: 'Інше',
    less: 'Менше бонусів',
    visit: 'Візит за {price}',
    pays: 'Клієнт платить',
    earns: 'Отримує бонусів',
    cost: 'Разом коштує вам до',
    share: '{percent} ціни',
    note: 'Знижку рівня вмикає адміністратор під час оплати, з кодом вона не поєднується. Під час акції клієнт отримує більший бонус із двох, а не обидва.',
  },
  ru: {
    more: 'Больше бонусов',
    other: 'Другое',
    less: 'Меньше бонусов',
    visit: 'Визит за {price}',
    pays: 'Клиент платит',
    earns: 'Получает бонусов',
    cost: 'Всего стоит вам до',
    share: '{percent} цены',
    note: 'Скидку уровня включает администратор при оплате, с кодом она не складывается. При акции клиент получает больший бонус из двух, а не оба.',
  },
  en: {
    more: 'More bonuses',
    other: 'Other',
    less: 'Fewer bonuses',
    visit: 'A visit for {price}',
    pays: 'The client pays',
    earns: 'Gets bonuses',
    cost: 'Costs you up to',
    share: '{percent} of the price',
    note: 'The tier discount is switched on by the administrator at payment and does not add up with a code. With a promotion the client gets the larger bonus of the two, not both.',
  },
};

/** The cabinet speaks four languages; any other one reads English. */
export const tierWords = (locale: string) =>
  words[(Object.hasOwn(words, locale) ? locale : 'en') as keyof typeof words];
