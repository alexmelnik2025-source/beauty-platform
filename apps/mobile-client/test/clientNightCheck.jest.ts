import { expect, test } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { bookingProductsWords } from '../src/screens/bookingProductsWords';
import { visitProductsWords } from '../src/screens/visitProductsWords';

function messages(locale: (typeof LOCALES)[number]) {
  const { salon, salonReviews, bonuses, visitProducts } = DICTIONARIES[locale];
  return {
    services: salon.servicesTab,
    team: salon.teamTab,
    reviews: salonReviews.title,
    about: salon.about,
    shop: salon.shopTitle,
    shopHint: salon.shopHint,
    voucher: salon.voucherTitle,
    voucherHint: salon.voucherHint,
    share: salon.share,
    shareHint: salon.shareHint,
    tier: bonuses.tier,
    none: bonuses.tierNone,
    visits: bonuses.tierNextVisits,
    spend: bonuses.tierNextSpend,
    top: bonuses.tierTop,
    used: visitProducts.usedTitle,
    ...bookingProductsWords[locale],
    ...visitProductsWords[locale],
  };
}

const polish = messages('pl');
const placeholders = (value: string) => value.match(/\{\w+\}/g)?.sort() ?? [];

test.each(LOCALES)('salon, tier and product messages in %s are complete', (locale) => {
  const translated = messages(locale);
  for (const key of Object.keys(polish) as (keyof typeof polish)[]) {
    const value = translated[key];
    expect(value).toMatch(/\S/);
    expect(placeholders(value)).toEqual(placeholders(polish[key]));
    if (locale !== 'pl') expect(value.trim()).not.toBe(polish[key].trim());
  }
});
