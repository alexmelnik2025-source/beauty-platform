import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  ClientApi,
  type ClientAppointment,
  type ClientLoyaltyCard,
  type ClientVoucher,
} from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { BonusesView } from '../src/screens/BonusesView';
import { PaidFromWallet } from '../src/screens/VisitPayment';
import { VouchersView } from '../src/screens/VouchersView';
import { walletWords } from '../src/screens/walletWords';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
/** What is read on the screen, with ordinary spaces. */
const text = (node: ReactNode) =>
  renderToStaticMarkup(node)
    .replace(/<[^>]+>/g, '|')
    .replace(/\|+/g, '|')
    .replace(/\s/g, ' ');

type Spending = ClientLoyaltyCard['spending'];
const bonuses = (balance: number, spending?: Spending, extra: Partial<ClientLoyaltyCard> = {}) => {
  const card = {
    organization: { id: 'o', name: 'Salon' },
    bookingSlug: null,
    enabled: true,
    mode: 'points',
    currency: 'PLN',
    balance,
    earning: { cashbackPercent: 7 },
    history: [],
    bonuses: [],
    coupons: [],
    spending,
    ...extra,
  } as unknown as ClientLoyaltyCard;
  return text(
    createElement(BonusesView, {
      t: DICTIONARIES.pl,
      locale: 'pl',
      items: [card],
      onBook: vi.fn(),
    }),
  );
};
const w = walletWords.pl;

describe('a salon with branches in two currencies', () => {
  const rules = { percent: 40, minimumBalance: 20, missing: 0, partly: false };
  const account = (currency: string, balance: number, missing: number) => ({
    currency,
    balance,
    lifetimeEarned: balance,
    missing,
    history: [],
  });

  it('shows each balance in its own money and never adds them up', () => {
    const both = bonuses(36, rules, {
      accounts: [account('PLN', 36, 0), account('EUR', 12, 8)],
    });
    expect(both).toMatch(/\|36 zł\|.*\|12(,00)? €\|/);
    expect(both).toMatch(/Jeszcze 8(,00)? €/);
    expect(both).not.toMatch(/48/);
    // The percentages are common: said once.
    expect(both.match(/wraca 7 ?%/g)).toHaveLength(1);
  });

  it('reads the answer of a server that does not list the balances as before', () => {
    expect(bonuses(36, rules, { accounts: [account('PLN', 36, 0)] })).toBe(bonuses(36, rules));
  });
});

describe('the salon’s own rules on its card', () => {
  it('says that bonuses can be used, or how much is missing', () => {
    const ready = bonuses(65, { percent: 40, minimumBalance: 25, missing: 0, partly: false });
    expect(ready).toContain(w.canSpend);
    expect(ready).toMatch(/wraca 7 ?%.*do 40 ?% wizyty/);
    const short = bonuses(12, { percent: 40, minimumBalance: 20, missing: 8, partly: false });
    expect(short).toContain('Jeszcze 8 zł i możesz nimi płacić');
    expect(short).not.toContain(w.canSpend);
  });

  it('promises nothing the salon does not give', () => {
    const none = { percent: 0, minimumBalance: 0, missing: 0, partly: false };
    for (const shown of [
      bonuses(65, none),
      bonuses(65, null, { enabled: false }),
      bonuses(65),
      bonuses(0, { ...none, percent: 40 }),
    ])
      expect(shown).not.toContain(w.canSpend);
    expect(bonuses(65, null, { enabled: false })).not.toContain('wraca');
    expect(
      bonuses(65, none, { earning: { cashbackPercent: 0 } as ClientLoyaltyCard['earning'] }),
    ).not.toContain('wraca');
    expect(
      bonuses(65, none, {
        earning: { cashbackPercent: 7, cashbackVaries: true } as ClientLoyaltyCard['earning'],
      }),
    ).toMatch(/wraca zwykle 7/);
  });
});

it('keeps the code hidden on the card and names it for a screen reader by its end', () => {
  const voucher: ClientVoucher = {
    id: 'v',
    salonName: 'Salon',
    code: 'ABCD2X9K',
    amountGrosze: 30000,
    balanceGrosze: 20000,
    currency: 'PLN',
    validUntil: '2027-12-27',
    status: 'active',
    soldDate: '2026-12-01',
    orderId: null,
    gift: null,
    canGive: false,
    uses: [],
  };
  const html = renderToStaticMarkup(
    createElement(VouchersView, {
      api: new ClientApi('', { get: vi.fn(), set: vi.fn() }),
      t: DICTIONARIES.pl,
      locale: 'pl',
      items: [voucher],
      onAdded: vi.fn(),
      onOrder: vi.fn(),
      onBuy: vi.fn(),
      onSessionEnded: vi.fn(),
    }),
  );
  expect(html).toContain('•••• 2X9K');
  expect(html).toContain('Pokaż kod karty podarunkowej, końcówka 2X9K');
  expect(html).not.toContain('ABCD2X9K');
  expect(html).toContain('27.12.2027');
});

it('shows only what the ledger has for a paid visit', () => {
  const visit = (payment: NonNullable<ClientAppointment['payment']>) =>
    text(createElement(PaidFromWallet, { payment, currency: 'PLN', locale: 'pl' }));
  expect(visit({ bonusGrosze: 0, earnedBonusGrosze: 0, vouchers: [] })).toBe('');
  const all = visit({
    bonusGrosze: 3600,
    earnedBonusGrosze: 420,
    vouchers: [{ id: 'v', amountGrosze: 10000, balanceGrosze: 20000 }],
  });
  for (const part of [
    '−36 zł',
    '+4,20 zł',
    'Opłacono kartą podarunkową: 100 zł',
    'Na karcie podarunkowej zostało 200 zł',
  ])
    expect(all).toContain(part);
});

it('has the same words and blanks in all six languages', () => {
  const blanks = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
  for (const locale of LOCALES)
    for (const [key, value] of Object.entries(walletWords[locale]))
      expect(blanks(value), `${locale}.${key}`).toEqual(blanks(w[key as keyof typeof w]));
});
