import { describe, expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { fill } from '../src/i18n';
import { referralWords } from '../src/referralWords';
import { pickupWords } from '../src/screens/pickupWords';
import { waitlistOfferWords } from '../src/screens/waitlistOfferWords';

const countdown = {
  pl: (n: string) => `Zostało ${n} min`,
  en: (n: string) => `${n} min left`,
  uk: (n: string) => `На підтвердження: ${n} хв`,
  ru: (n: string) => `На подтверждение: ${n} мин`,
  tr: (n: string) => `${n} dk kaldı`,
  sq: (n: string) => `Koha e mbetur: ${n} min`,
  lt: (n: string) => `Liko ${n} min.`,
  de: (n: string) => `Noch ${n} Min.`,
  fr: (n: string) => `Il reste ${n} min`,
  es: (n: string) => `Quedan ${n} min`,
  it: (n: string) => `Restano ${n} min`,
  pt: (n: string) => `Restam ${n} min`,
} satisfies Partial<Record<Locale, (n: string) => string>>;

for (const locale of Object.keys(countdown) as (keyof typeof countdown)[]) {
  describe(`client messages in ${locale}`, () => {
    const pickup = pickupWords[locale];
    const offer = waitlistOfferWords[locale];
    const referral = referralWords[locale];

    it.each(['0', '1', '2', '5', '21', '112', ''])('renders remaining minutes "%s"', (min) => {
      expect(fill(offer.offerLeft, { min })).toBe(countdown[locale](min));
    });

    it('keeps the pickup margin and distinguishes appointment time from the deadline', () => {
      const slot = { day: '31.12', time: '11:25', until: '10:05' };
      const confirmation = fill(pickup.confirmation, slot);
      expect(confirmation).toContain(`(${pickup.margin})`);
      expect(confirmation.match(/\d\d[.:]\d\d/g)).toEqual([slot.day, slot.time]);
      expect(fill(offer.offerCard, slot).match(/\d\d[.:]\d\d/g)).toEqual([
        slot.day,
        slot.time,
        slot.until,
      ]);
    });

    it.each([0, 1, 2, 5, 21, 112])(
      'preserves a reward of %i with and without a discount rate',
      (n) => {
        const values = {
          amount: `${n} PLN`,
          percent: '7%',
          salon: 'Studio',
          code: 'ABC42',
          url: 'https://example.org',
        };
        for (const [terms, share, hasRate] of [
          [referral.terms, referral.shareText, true],
          [referral.termsWithoutPercent, referral.shareWithoutPercent, false],
        ] as const) {
          const card = fill(terms, values);
          const invitation = fill(share, values);
          expect(card.split('\n')[1]).toContain(values.amount);
          expect(invitation).not.toContain(values.amount);
          for (const value of [values.salon, values.code, values.url])
            expect(invitation).toContain(value);
          for (const message of [card, invitation])
            expect(message.includes(values.percent)).toBe(hasRate);
        }
      },
    );

    it('clears empty substitutions without leaving placeholders or losing surrounding text', () => {
      const empty = {
        day: '',
        time: '',
        until: '',
        min: '',
        percent: '',
        amount: '',
        salon: '',
        code: '',
        url: '',
        date: '',
      };
      for (const template of [
        pickup.confirmation,
        offer.offerCard,
        referral.terms,
        referral.termsWithoutPercent,
        referral.shareText,
        referral.shareWithoutPercent,
        referral.failed,
        referral.visited,
        referral.booked,
      ]) {
        const message = fill(template, empty);
        expect(message).not.toMatch(/[{}]|undefined|null/);
        expect(message.trim()).not.toBe('');
        expect(message).not.toBe(template);
      }
    });
  });
}
