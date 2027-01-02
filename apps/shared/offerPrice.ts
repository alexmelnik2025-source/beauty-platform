const lowestPriceWords = {
  pl: 'Najniższa cena z 30 dni przed obniżką',
  en: 'Lowest price in the 30 days before the reduction',
  uk: 'Найнижча ціна за 30 днів до зниження',
  ru: 'Самая низкая цена за 30 дней до снижения',
  tr: 'İndirimden önceki 30 günün en düşük fiyatı',
  sq: 'Çmimi më i ulët në 30 ditët para uljes',
  lt: 'Mažiausia kaina per 30 dienų iki nuolaidos',
  de: 'Niedrigster Preis in den 30 Tagen vor der Preissenkung',
  fr: 'Prix le plus bas des 30 jours précédant la réduction',
  es: 'Precio más bajo en los 30 días anteriores a la rebaja',
  it: 'Prezzo più basso nei 30 giorni precedenti lo sconto',
  pt: 'Preço mais baixo nos 30 dias anteriores à redução',
  lv: 'Zemākā cena 30 dienās pirms cenas samazinājuma',
  et: 'Madalaim hind 30 päeva jooksul enne allahindlust',
  cs: 'Nejnižší cena za 30 dní před slevou',
  sk: 'Najnižšia cena za 30 dní pred zľavou',
  nl: 'Laagste prijs in de 30 dagen vóór de prijsverlaging',
  ro: 'Cel mai mic preț din cele 30 de zile înainte de reducere',
  bg: 'Най-ниска цена през 30-те дни преди намалението',
  hr: 'Najniža cijena u 30 dana prije sniženja',
  sl: 'Najnižja cena v 30 dneh pred znižanjem',
  da: 'Laveste pris i de 30 dage før prisnedsættelsen',
  sv: 'Lägsta pris under de 30 dagarna före prissänkningen',
  fi: 'Alin hinta hinnanalennusta edeltäneiden 30 päivän aikana',
  el: 'Χαμηλότερη τιμή τις 30 ημέρες πριν από τη μείωση',
  hu: 'Az árcsökkentést megelőző 30 nap legalacsonyabb ára',
};

type OfferPrice = {
  priceGrosze: number;
  compareAtPriceGrosze?: number;
  lowestPrice30dGrosze?: number;
};

/** Older responses can carry a comparison amount without verified history. */
export function offerDiscount(
  { priceGrosze, compareAtPriceGrosze, lowestPrice30dGrosze }: OfferPrice,
  locale: keyof typeof lowestPriceWords,
  money: (amount: number) => string,
) {
  if (
    compareAtPriceGrosze == null ||
    lowestPrice30dGrosze == null ||
    ![priceGrosze, compareAtPriceGrosze, lowestPrice30dGrosze].every(Number.isSafeInteger) ||
    priceGrosze < 0 ||
    compareAtPriceGrosze <= priceGrosze ||
    lowestPrice30dGrosze <= priceGrosze
  )
    return null;
  return {
    previous: money(compareAtPriceGrosze),
    reference: lowestPriceWords[locale] + ' · ' + money(lowestPrice30dGrosze),
  };
}
