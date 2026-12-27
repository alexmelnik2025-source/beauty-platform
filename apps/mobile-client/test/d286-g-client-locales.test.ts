import { describe, expect, it } from 'vitest';
import { DICTIONARIES, fill } from '../src/i18n';

const { en, uk, ru, tr, sq } = DICTIONARIES;

describe('client booking and visit labels', () => {
  it.each(['pl', 'en', 'tr'] as const)(
    'shows the same pending approval on both %s screens',
    (locale) => {
      const { book, visit } = DICTIONARIES[locale];
      expect(book.doneLeadWaiting).toContain(visit.waitingLead);
    },
  );

  it('asks for the full name on both English forms', () => {
    expect(en.waitlist.nameNeeded).toBe(en.book.badName);
  });

  it('distinguishes the Ukrainian waiting list from the notification email', () => {
    const w = uk.waitlist;
    expect(w.title).toBe('Список очікування');
    expect(w.signInFirst).toContain('списку очікування');
    expect(fill(w.joined, { day: '12.01' })).toContain('у списку очікування на 12.01');
    expect(w.leaveAsk).toBe(w.leave + '?');
  });

  it('names the waiting list in the Russian leave action', () => {
    expect(ru.waitlist.leaveAsk).toBe(ru.waitlist.leave + '?');
  });

  it('uses a standalone Turkish choice for any specialist', () => {
    expect(tr.book.anyShort).toBe('Fark etmez');
  });

  it('allows any one specialist in Albanian booking and waiting list labels', () => {
    expect(sq.book.anyMaster).toBe('Cilido specialist');
    expect(sq.book.anyStaff).toBe(sq.book.anyMaster);
    expect(sq.waitlist.any).toBe(sq.book.anyMaster.toLowerCase());
  });

  it('names the same Albanian coupons in visit payment and bonuses', () => {
    expect(sq.visit.coupons).toBe(sq.bonuses.coupons);
  });
});

it.each([tr.book.priceFrom, tr.shop.from, tr.catalog.priceFrom])(
  'labels Turkish starting prices without attaching a suffix to the currency (%s)',
  (template) => {
    expect(fill(template, { price: '75 zł' })).toMatch(
      /^(Başlangıç|Hizmetlerde başlangıç) fiyatı: 75 zł$/,
    );
  },
);
