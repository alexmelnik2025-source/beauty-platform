import { ApiError, type Locale, type PromoQuote } from '../../api';
import { errorText } from '../../errors';
import { formatPercent, formatPrice } from '../../format';
import { fill, type Dictionary } from '../../i18n';

const reasons = {
  PROMO_NOT_FOUND: 'notFound',
  PROMO_EXPIRED: 'expired',
  PROMO_USED: 'used',
  PROMO_USED_UP: 'usedUp',
  PROMO_FIRST_VISIT_ONLY: 'firstVisitOnly',
  PROMO_OWN_CODE: 'ownCode',
  PROMO_NOT_FOR_SERVICE: 'notForService',
  PROMO_BETTER_DISCOUNT: 'betterDiscount',
} as const;

type Word =
  | 'title'
  | 'placeholder'
  | 'apply'
  | 'remove'
  | 'have'
  | 'discount'
  | 'percentDiscount'
  | 'newPrice'
  | 'replaced'
  | 'friendNote'
  | 'friendDiscount'
  | 'servicePrice'
  | 'servicePay'
  | (typeof reasons)[keyof typeof reasons];

export const promoWords = {
  pl: {
    title: 'Kod promocyjny',
    placeholder: 'Wpisz kod',
    apply: 'Zastosuj',
    remove: 'Usuń kod promocyjny',
    have: 'Mam kod promocyjny',
    discount: 'Rabat na usługę: −{amount}',
    percentDiscount: '−{percent} na usługę: −{amount}',
    newPrice: 'Cena to teraz {price}. Aby ją potwierdzić, naciśnij „{button}”.',
    replaced: 'O tej godzinie rabat jest większy niż z kodem. Kodu możesz użyć ponownie.',
    notFound: 'Nie ma takiego kodu.',
    expired: 'Ten kod już nie działa.',
    used: 'Ten kod został już przez Ciebie użyty.',
    usedUp: 'Limit użyć tego kodu został wyczerpany.',
    firstVisitOnly: 'Ten kod jest tylko na pierwszą wizytę.',
    ownCode: 'To Twój własny kod: jest dla znajomych.',
    friendNote: 'Kod znajomego. Rabat na pierwszą wizytę w tym salonie.',
    friendDiscount: 'Rabat z kodu znajomego',
    servicePrice: 'Cena usługi',
    servicePay: 'Za usługę w salonie',
    notForService: 'Ten kod nie dotyczy tej usługi.',
    betterDiscount: 'Masz już taki sam lub większy rabat, więc on zostaje.',
  },
  en: {
    title: 'Promo code',
    placeholder: 'Enter code',
    apply: 'Apply',
    remove: 'Remove promo code',
    have: 'I have a promo code',
    discount: 'Service discount: −{amount}',
    percentDiscount: '−{percent} on the service: −{amount}',
    newPrice: 'The price is now {price}. Tap “{button}” to confirm it.',
    replaced: 'The discount at this time is bigger than with the code. You can use the code again.',
    notFound: 'There is no such code.',
    expired: 'This code no longer works.',
    used: 'You have already used this code.',
    usedUp: 'This code has been used up.',
    firstVisitOnly: 'This code is for the first visit only.',
    ownCode: 'This is your own code: it is for your friends.',
    friendNote: 'A friend’s code. A discount on the first visit to this salon.',
    friendDiscount: 'Friend’s code discount',
    servicePrice: 'Service price',
    servicePay: 'For the service at the salon',
    notForService: 'This code is not for this service.',
    betterDiscount: 'You already have the same or a bigger discount, so it stays.',
  },
  uk: {
    title: 'Промокод',
    placeholder: 'Введіть код',
    apply: 'Застосувати',
    remove: 'Прибрати промокод',
    have: 'У мене є промокод',
    discount: 'Знижка на послугу: −{amount}',
    percentDiscount: '−{percent} на послугу: −{amount}',
    newPrice: 'Тепер ціна {price}. Щоб підтвердити її, натисніть «{button}».',
    replaced: 'На цей час знижка більша, ніж із промокодом. Ним можна скористатися знову.',
    notFound: 'Такого промокоду немає.',
    expired: 'Цей промокод уже не діє.',
    used: 'Ви вже використали цей промокод.',
    usedUp: 'Ліміт використань цього промокоду вичерпано.',
    firstVisitOnly: 'Цей промокод діє лише на перший візит.',
    ownCode: 'Це ваш власний код: він для друзів.',
    friendNote: 'Код друга. Знижка на перший візит у цьому салоні.',
    friendDiscount: 'Знижка за кодом друга',
    servicePrice: 'Ціна послуги',
    servicePay: 'За послугу в салоні',
    notForService: 'Промокод не діє на цю послугу.',
    betterDiscount: 'У вас уже є така сама або більша знижка, тому вона залишається.',
  },
  ru: {
    title: 'Промокод',
    placeholder: 'Введите код',
    apply: 'Применить',
    remove: 'Убрать промокод',
    have: 'У меня есть промокод',
    discount: 'Скидка на услугу: −{amount}',
    percentDiscount: '−{percent} на услугу: −{amount}',
    newPrice: 'Теперь цена {price}. Чтобы подтвердить её, нажмите «{button}».',
    replaced: 'В это время скидка больше, чем с промокодом. Его можно использовать снова.',
    notFound: 'Такого промокода нет.',
    expired: 'Этот промокод уже не действует.',
    used: 'Вы уже использовали этот промокод.',
    usedUp: 'Лимит использований этого промокода исчерпан.',
    firstVisitOnly: 'Этот промокод действует только на первый визит.',
    ownCode: 'Это ваш собственный код: он для друзей.',
    friendNote: 'Код друга. Скидка на первый визит в этом салоне.',
    friendDiscount: 'Скидка по коду друга',
    servicePrice: 'Цена услуги',
    servicePay: 'За услугу в салоне',
    notForService: 'Промокод не действует на эту услугу.',
    betterDiscount: 'У вас уже есть такая же или большая скидка, поэтому она остаётся.',
  },
  tr: {
    title: 'Promosyon kodu',
    placeholder: 'Kodu girin',
    apply: 'Uygula',
    remove: 'Promosyon kodunu kaldır',
    have: 'Promosyon kodum var',
    discount: 'Hizmet indirimi: −{amount}',
    percentDiscount: 'Hizmette −{percent}: −{amount}',
    newPrice: 'Fiyat artık {price}. Onaylamak için “{button}” düğmesine dokunun.',
    replaced: 'Bu saatteki indirim koddan daha yüksek. Kodu yeniden kullanabilirsiniz.',
    notFound: 'Böyle bir kod yok.',
    expired: 'Bu kod artık geçerli değil.',
    used: 'Bu kodu zaten kullandınız.',
    usedUp: 'Bu kodun kullanım limiti doldu.',
    firstVisitOnly: 'Bu kod yalnızca ilk ziyaret için geçerlidir.',
    ownCode: 'Bu sizin kendi kodunuz: arkadaşlarınız içindir.',
    friendNote: 'Arkadaş kodu. Bu salondaki ilk ziyaret için indirim.',
    friendDiscount: 'Arkadaş kodu indirimi',
    servicePrice: 'Hizmet fiyatı',
    servicePay: 'Salonda hizmet için',
    notForService: 'Bu kod bu hizmet için geçerli değil.',
    betterDiscount: 'Zaten aynı veya daha yüksek bir indiriminiz var, o geçerli kalır.',
  },
  sq: {
    title: 'Kodi promocional',
    placeholder: 'Shkruani kodin',
    apply: 'Përdor',
    remove: 'Hiq kodin promocional',
    have: 'Kam një kod promocional',
    discount: 'Zbritje për shërbimin: −{amount}',
    percentDiscount: '−{percent} për shërbimin: −{amount}',
    newPrice: 'Çmimi tani është {price}. Për ta konfirmuar, shtypni “{button}”.',
    replaced: 'Në këtë orë zbritja është më e madhe se me kodin. Kodin mund ta përdorni përsëri.',
    notFound: 'Nuk ka një kod të tillë.',
    expired: 'Ky kod nuk vlen më.',
    used: 'E keni përdorur tashmë këtë kod.',
    usedUp: 'Kufiri i përdorimeve të këtij kodi është arritur.',
    firstVisitOnly: 'Ky kod vlen vetëm për vizitën e parë.',
    ownCode: 'Ky është kodi juaj: është për miqtë tuaj.',
    friendNote: 'Kodi i një miku. Zbritje për vizitën e parë në këtë sallon.',
    friendDiscount: 'Zbritje me kodin e mikut',
    servicePrice: 'Çmimi i shërbimit',
    servicePay: 'Për shërbimin në sallon',
    notForService: 'Ky kod nuk vlen për këtë shërbim.',
    betterDiscount: 'Keni tashmë të njëjtën zbritje ose më të madhe, prandaj ajo mbetet.',
  },
} satisfies Record<Locale, Record<Word, string>>;

export function isPromoError(error: unknown): error is ApiError {
  return error instanceof ApiError && !!error.code?.startsWith('PROMO_');
}

/** Why the code was not accepted, in the client's words. */
export function promoProblem(error: unknown, t: Dictionary, locale: Locale): string {
  const reason =
    error instanceof ApiError ? reasons[error.code as keyof typeof reasons] : undefined;
  return reason ? promoWords[locale][reason] : errorText(error, t);
}

/** "−20 % на услугу: −30 zł"; without the percentage when it is not known or not what was taken. */
export function promoDiscount(
  promo: Pick<PromoQuote, 'percent' | 'discountGrosze' | 'currency'>,
  priceGrosze: number,
  locale: Locale,
): string {
  const words = promoWords[locale];
  const { percent, discountGrosze } = promo;
  const amount = formatPrice(discountGrosze, promo.currency, locale);
  return percent && Math.floor((priceGrosze * percent) / 100) === discountGrosze
    ? fill(words.percentDiscount, { percent: formatPercent(percent, locale), amount })
    : fill(words.discount, { amount });
}
