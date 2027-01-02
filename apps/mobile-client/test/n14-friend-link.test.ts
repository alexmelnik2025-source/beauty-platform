import { describe, expect, it, vi } from 'vitest';
import { carriedQuery } from '../../web/lib/artist';
import { friendCode as siteCode, promoDiscount, promoProblem } from '../../web/lib/friend-code';
import { promoWords as siteWords } from '../../web/lib/i18n/promoWords';
import { appDeepLink, androidIntentLink, placeQuery } from '../../web/lib/install-banner';
import { parseDeepLink } from '../src/deepLink';
import { LOCALES } from '../src/i18n';
import { friendCode, referralLink, referralShare, type Referral } from '../src/referral';
import { referralWords } from '../src/referralWords';
import { promoWords } from '../src/screens/booking/promoWords';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
const SERVICE = '0c9d2f6e-1111-4222-8333-444455556666';
const STAFF = '0c9d2f6e-7777-4888-9999-000011112222';
const referral = {
  code: ' anna7k2m ',
  friendPercent: 15,
  rewardGrosze: 2000,
  currencies: [],
  friends: [{ firstName: 'Kuba', date: '2026-12-08', status: 'rewarded', rewardGrosze: 2000 }],
} as unknown as Referral;

describe('the link of "refer a friend"', () => {
  it('has the code and no name of anybody', () => {
    const url = referralLink('https://app.test/pl/b/studio', 'anna7k2m');
    expect(url).toBe('https://app.test/pl/b/studio?ref=ANNA7K2M');
    expect([...new URL(url).searchParams.keys()]).toEqual(['ref']);
    expect(referralShare(referral, 'Studio', url, 'pl')).toMatchObject({
      url,
      message: expect.stringContaining('ANNA7K2M'),
    });
    expect(referralShare(referral, 'Studio', url, 'pl').message).not.toContain('Kuba');
  });
  it('stays the plain booking link without a usable code', () => {
    expect(referralLink('https://app.test/pl/b/studio', 'ANNA')).toBe(
      'https://app.test/pl/b/studio',
    );
    expect(referralLink('', 'ANNA7K2M')).toBe('');
  });

  it('opens the salon in the app with the code', () => {
    expect(parseDeepLink('beauty-client://b/studio?ref=anna7k2m')).toEqual({
      slug: 'studio',
      promoCode: 'ANNA7K2M',
    });
    expect(
      parseDeepLink(`beauty-client://b/studio?service=${SERVICE}&staff=${STAFF}&ref=ANNA7K2M`),
    ).toEqual({
      slug: 'studio',
      preset: { serviceId: SERVICE, staffId: STAFF, promoCode: 'ANNA7K2M' },
    });
    // N21: a specialist's own link opens their page, and the code waits there for the booking.
    for (const link of [`b/studio?staff=${STAFF}&ref=ANNA7K2M`, `b/studio/${STAFF}?ref=ANNA7K2M`])
      expect(parseDeepLink('beauty-client://' + link)).toEqual({
        slug: 'studio',
        specialist: STAFF,
        promoCode: 'ANNA7K2M',
      });
    expect(
      parseDeepLink(`beauty-client://b/studio?step=service&staff=${STAFF}&ref=ANNA7K2M`),
    ).toEqual({ slug: 'studio', preset: { staffId: STAFF, promoCode: 'ANNA7K2M' } });
  });
  it.each(['', 'ANNA', 'ANNA7K20', 'ab23cd4ſ', '<script>', 'ANNA7K2M&ref=JAN22222'])(
    'opens the salon without a code for ref=%s',
    (ref) => {
      expect(parseDeepLink(`beauty-client://b/studio?ref=${ref}`)).toEqual({ slug: 'studio' });
      if (!ref.includes('&')) {
        expect(friendCode(ref)).toBe('');
        expect(siteCode(ref)).toBe('');
      }
    },
  );
});

describe('the website', () => {
  const place = { slug: 'studio', salonName: 'Studio', friendCode: 'ANNA7K2M' };
  it('hands the code over to the app and to the pages of the specialists', () => {
    expect(parseDeepLink(appDeepLink(place))).toEqual({ slug: 'studio', promoCode: 'ANNA7K2M' });
    expect(parseDeepLink(appDeepLink({ ...place, staffId: STAFF }))).toEqual({
      slug: 'studio',
      specialist: STAFF,
      promoCode: 'ANNA7K2M',
    });
    expect(placeQuery(place)).toBe('?ref=ANNA7K2M');
    expect(
      androidIntentLink(place, {
        appStoreUrl: null,
        iosAppId: null,
        playStoreUrl: 'https://play.test/app',
      }),
    ).toContain('intent://b/studio?ref=ANNA7K2M#Intent');
    expect(carriedQuery({ ref: 'anna7k2m', name: 'Kuba', utm_source: 'qr' }).toString()).toBe(
      'utm_source=qr&ref=ANNA7K2M',
    );
    expect(carriedQuery({ ref: 'nope' }).toString()).toBe('');
  });
  it('says the same words as the app in every language', () => {
    for (const locale of LOCALES) {
      const { have: _have, replaced: _replaced, ...words } = promoWords[locale];
      expect(siteWords[locale]).toEqual(words);
    }
  });
  it('explains a refusal and the discount', () => {
    const w = siteWords.pl;
    expect(promoProblem('PROMO_OWN_CODE', w)).toBe(w.ownCode);
    expect(promoProblem('PROMO_FIRST_VISIT_ONLY', w)).toBe(w.firstVisitOnly);
    expect(promoProblem('RATE_LIMITED', w)).toBeUndefined();
    const quote = { percent: 15, priceGrosze: 8000, discountGrosze: 1200, currency: 'PLN' };
    expect(promoDiscount(quote, w, 'pl-PL')).toMatch(/^−15% na usługę: −12,00\s*zł$/);
    expect(promoDiscount({ ...quote, discountGrosze: 1000 }, w, 'pl-PL')).toMatch(
      /^Rabat na usługę: −10,00\s*zł$/,
    );
  });
});

it('has the words of the link in every language', () => {
  for (const locale of LOCALES) {
    const { link, linkHint, linkCopied } = referralWords[locale];
    for (const text of [link, linkHint, linkCopied]) expect(text.trim()).not.toBe('');
  }
});
