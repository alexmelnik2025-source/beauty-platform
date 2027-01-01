import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { ApiError, BusinessApi, type LoyaltyProgram } from '../src/api';
import { formatPrice } from '../src/day';
import { errorText } from '../src/errors';
import { currencySign } from '../src/money';
import { DICTIONARIES, fill } from '../src/i18n';
import { cashbackForm } from '../src/loyalty';
import { loyaltyWords } from '../src/loyaltyWords';
import { LoyaltyCloseLabel } from '../src/screens/LoyaltyControls';
import { LoyaltySpendSheet } from '../src/screens/LoyaltySpendSheet';
import { promotionStaffCopy } from '../src/screens/promotionStaffCopy';
import { ClientBonusSection } from '../src/screens/ClientBonusSection';
import { TiersSection } from '../src/screens/TiersSection';
import { BonusRulesSection } from '../src/screens/BonusRulesSection';
import { LoyaltyScreen } from '../src/screens/LoyaltyScreen';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Modal: ({ children }: { children: ReactNode }) => children,
}));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const props = {
  api: new BusinessApi('', { get: async () => null, set: async () => {} }),
  salon: {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    city: 'Warszawa',
    orgName: 'Studio',
    locationName: 'Studio',
    currency: 'PLN',
  },
  t: DICTIONARIES.pl,
  locale: 'pl' as const,
  timeZone: 'Europe/Warsaw',
};
const program: LoyaltyProgram = {
  enabled: true,
  version: 1,
  cashbackPercent: 5,
  earnRules: [],
  mode: 'points',
  stampsPerVisit: 1,
  pointsPerUnit: 10,
  spendUnitGrosze: 5000,
  minSpendGrosze: 0,
  pointsValidityDays: null,
  maxDiscountPercent: 50,
  allowStacking: false,
  marketplaceEnabled: false,
};
afterEach(() => {
  jest.restoreAllMocks();
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'labels spend choices, retry and staff counts in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const staff = promotionStaffCopy[locale];
    expect(staff.everyone).toMatch(/\S/);
    expect(fill(staff.selected, { count: '23' })).toContain('23');
    const html = render(
      createElement(
        LoyaltyCloseLabel.Provider,
        { value: t.visit.close },
        createElement(LoyaltySpendSheet, {
          t,
          locale,
          form: { ...cashbackForm(program), spendProductIds: ['p'] },
          services: [],
          products: [{ id: 'p', name: 'Serum' }],
          startProducts: true,
          close: jest.fn(),
          busy: false,
          error: t.error.generic,
          save: async () => {},
        }),
      ),
    );
    const tag = (label: string) =>
      html.split('<').find((part) => part.includes('aria-label="' + label + '"'));
    expect(tag(t.visit.close)).toContain('role="button"');
    expect(tag(t.retry)).toContain('role="button"');
    expect(tag(loyaltyWords[locale].allow)).toContain('role="switch"');
    expect(tag('Serum')).toContain('aria-checked="true"');
    expect(html).toContain('role="alert"');
  },
);

it('names the program and client balance actions', () => {
  const { t } = props;
  jest.spyOn(React, 'useState').mockReturnValueOnce([program, jest.fn()]);
  const html = render(createElement(LoyaltyScreen, { ...props, onBack: jest.fn() }));
  expect(html).toContain(t.loyalty.title);
  expect(
    html.split('<').find((tag) => tag.includes('aria-label="' + t.loyalty.on + '"')),
  ).toContain('aria-checked="true"');
  jest.spyOn(React, 'useState').mockReturnValueOnce([true, jest.fn()]);
  const client = render(
    createElement(ClientBonusSection, {
      ...props,
      customerId: 'c',
      onAccount: jest.fn(),
      account: {
        customer: { id: 'c', name: 'Ada' },
        mode: 'points',
        balance: 20,
        lifetimeEarned: 30,
        coupons: [],
        transactions: [],
        tier: null,
      },
    }),
  );
  expect(client).toContain('aria-label="' + t.clients.bonus.adjustOpen + '"');
});

it.each([
  ['EUR', 'PLN', '20\u00a0€', '(EUR)'],
  ['PLN', 'EUR', '20\u00a0zł', '(zł)'],
])('shows bonuses of a company in %s also in a branch in %s', (currency, branch, sum, sign) => {
  const { t } = props;
  const salon = { ...props.salon, currency: branch };
  const euro = { ...program, currency, minimumBalanceGrosze: 2000 };
  const state = jest.spyOn(React, 'useState');
  state.mockReturnValueOnce([euro, jest.fn()]);
  const closed = render(createElement(LoyaltyScreen, { ...props, salon, onBack: jest.fn() }));
  expect(closed.replaceAll('&nbsp;', '\u00a0')).toContain(sum);
  expect(fill(t.loyalty.minBalance, { currency: currencySign(currency) })).toBe('Od salda ' + sign);
  state.mockReturnValueOnce([true, jest.fn()]);
  const client = render(
    createElement(ClientBonusSection, {
      ...props,
      salon,
      customerId: 'c',
      onAccount: jest.fn(),
      account: {
        customer: { id: 'c', name: 'Ada' },
        currency,
        mode: 'points',
        balance: 20,
        lifetimeEarned: 30,
        coupons: [],
        transactions: [],
        tier: null,
      },
    }),
  );
  expect(client).toContain(formatPrice(2000, currency, 'pl'));
});

it.each(Object.keys(DICTIONARIES) as (keyof typeof DICTIONARIES)[])(
  'names the currency of the salon in the bonus and note labels (%s)',
  (locale) => {
    const t = DICTIONARIES[locale];
    for (const text of [
      t.loyalty.minBalance,
      t.loyalty.bonusExtra,
      t.guard.note,
      t.clients.guard.note,
    ]) {
      expect(fill(text, { currency: 'EUR', n: '1' })).toContain('EUR');
      expect(fill(text, { currency: 'EUR', n: '1' })).not.toMatch(/zł|\{/);
    }
    expect(errorText(new ApiError(409, '', 'BONUS_CURRENCY_IN_USE'), t)).toBe(
      t.reports.bonusCurrencyInUse,
    );
  },
);

it('keeps tier and promotion editors reachable with localized names', () => {
  const section = { ...props, open: false, onOpen: jest.fn() };
  const state = jest.spyOn(React, 'useState');
  state
    .mockReturnValueOnce([[], jest.fn()])
    .mockReturnValueOnce([{ basis: 'visits', periodDays: 365, tiers: [] }, jest.fn()]);
  expect(render(createElement(TiersSection, section))).toContain(
    'aria-label="' + props.t.loyalty.tiers + '"',
  );
  state.mockReturnValueOnce([false, jest.fn()]).mockReturnValueOnce([{ rules: [] }, jest.fn()]);
  expect(render(createElement(BonusRulesSection, { ...section, general: 5 }))).toContain(
    'aria-label="' + loyaltyWords.pl.promos + '"',
  );
});

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  function sheet(startProducts: boolean, error = '') {
    return render(
      createElement(LoyaltySpendSheet, {
        t,
        locale,
        form: { ...cashbackForm(program), spendServices: true, spendProducts: true },
        services: [],
        products: [],
        startProducts,
        close: jest.fn(),
        busy: false,
        error,
        save: async () => {},
      }),
    );
  }
  it('explains empty product selection in ' + locale, () =>
    expect(sheet(true)).toContain(t.products.empty),
  );
  it('explains empty service selection in ' + locale, () =>
    expect(sheet(false)).toContain(t.loyalty.noServices),
  );
  it('keeps offline text without a second live alert in ' + locale, () => {
    const offline = sheet(true, t.offline.title);
    expect(offline).toContain(t.offline.title);
    expect(offline).not.toContain('role="alert"');
  });
}
