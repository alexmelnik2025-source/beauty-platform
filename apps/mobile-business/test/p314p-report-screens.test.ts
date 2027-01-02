import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { Locale, SalonReport } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ReportOverview } from '../src/screens/ReportOverview';
import { ReportTeam } from '../src/screens/ReportTeam';

vi.mock('react-native', async () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const staff = [{ id: 'a', displayName: 'Anna', completed: 1, revenueGrosze: 500, noShow: 0 }];
const payout = {
  staffId: 'b',
  name: 'Bob',
  revenueGrosze: 100,
  servicesCount: 1,
  payoutGrosze: 40,
  commissionPercent: 40,
  productCommissionPercent: 0,
};

function props(overrides: object, locale: Locale = 'ru') {
  const report = {
    scope: 'location',
    series: [],
    staff,
    payouts: [],
    amounts: { turnoverGrosze: 700, commissionsGrosze: 0, tipsDueGrosze: 0, payoutGrosze: 0 },
    totals: { revenueGrosze: 600, paid: 2, visits: 2 },
    products: { totalGrosze: 100, quantity: 1 },
    stocktakes: { extraQuantity: 0, missingQuantity: 0 },
    deliveries: { quantity: 0 },
    ...overrides,
  } as unknown as SalonReport;
  return {
    report,
    locale,
    r: DICTIONARIES[locale].reports,
    money: (n: number) => n + ' gr',
    open: vi.fn(),
  };
}

it('renders a personal overview without location inventory', () => {
  const html = renderToStaticMarkup(
    createElement(
      ReportOverview,
      props({ scope: 'own', stocktakes: undefined, deliveries: undefined }),
    ),
  );
  expect(html).toContain('600 gr');
  expect(html).not.toContain('report-open-stock');
});

it('keeps the summary when the chart series is null', () => {
  expect(renderToStaticMarkup(createElement(ReportOverview, props({ series: null })))).toContain(
    '600 gr',
  );
});

it.each([
  ['pl', '2 osoby'],
  ['en', '2 specialists'],
  ['uk', '2 майстри'],
  ['ru', '2 мастера'],
] as const)('counts distinct specialists from both lists in %s', (locale, count) => {
  const data = props({ payouts: [{ ...payout, staffId: 'a', name: 'Anna' }, payout] }, locale);
  expect(renderToStaticMarkup(createElement(ReportOverview, data))).toContain(count);
});

it('uses payout rows when staff is missing', () => {
  const data = props({ staff: undefined, payouts: [payout] });
  expect(renderToStaticMarkup(createElement(ReportOverview, data))).toContain('1 мастер');
  expect(renderToStaticMarkup(createElement(ReportTeam, data))).toContain('Bob');
});

it.each([undefined, [{ ...payout, payoutGrosze: undefined }]])(
  'does not present an unknown payout as zero or NaN',
  (payouts) => {
    const data = props({ payouts });
    const html = renderToStaticMarkup(createElement(ReportTeam, data));
    expect(html).toContain('Anna');
    expect(html).toContain('700 gr');
    expect(html).not.toContain(data.r.teamPayout);
    expect(html).not.toContain('NaN');
  },
);

it('shows a real zero for an empty payout list', () => {
  const data = props({ payouts: [] });
  expect(renderToStaticMarkup(createElement(ReportTeam, data))).toContain(
    data.r.teamPayout + ' · 0 gr',
  );
});
