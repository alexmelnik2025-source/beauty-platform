import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { SalonReport } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { ReportOverview } from '../src/screens/ReportOverview';
import { ReportTeam } from '../src/screens/ReportTeam';
import { ReportRows, ShowAllLabel } from '../src/screens/ReportList';
import { reportLabels } from '../src/screens/reportLabels';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const name = 'Aleksandra'.repeat(20);
const staff = { id: 'a', displayName: name, completed: 1, noShow: 0, revenueGrosze: 500 };
const payout = {
  staffId: 'a',
  name,
  servicesCount: 1,
  revenueGrosze: 500,
  payoutGrosze: 100,
  tipsGrosze: 0,
  commissionGrosze: 100,
};
function props(fields: object, locale: keyof typeof DICTIONARIES = 'ru') {
  return {
    locale,
    r: DICTIONARIES[locale].reports,
    open: jest.fn(),
    money: (n: number) => {
      expect(Number.isFinite(n)).toBe(true);
      return n + ' gr';
    },
    report: {
      scope: 'location',
      amounts: { turnoverGrosze: 0, commissionsGrosze: 0, tipsDueGrosze: 0, payoutGrosze: 0 },
      totals: { revenueGrosze: 0, visits: 0, paid: 0 },
      products: { quantity: 0, totalGrosze: 0 },
      staff: [],
      payouts: [],
      series: [],
      ...fields,
    } as unknown as SalonReport,
  };
}

it.each(LOCALES)('keeps real zero totals and accessible empty states in %s', (locale) => {
  const data = props({}, locale);
  const overview = render(createElement(ReportOverview, data));
  expect(overview).toContain(reportLabels[locale].revenue + ' · 0 gr');
  expect(overview).not.toContain(data.r.chartDays);
  const team = render(createElement(ReportTeam, data));
  expect(team).toContain(reportLabels[locale].empty);
  expect(team).toContain(data.r.teamPayout + ' · 0 gr');
});

it('counts only identifiable specialists and keeps usable chart points', () => {
  const data = props({
    staff: [null, staff],
    payouts: [{}, null, payout],
    series: [null, { key: '2026-12-01' }, { key: '2026-12-02', revenueGrosze: 500 }],
  });
  const html = render(createElement(ReportOverview, data));
  expect(html).toContain('1 мастер');
  expect(html).toContain(data.r.chartDays);
  expect(html).toContain('500 gr');
});

it('keeps the full name and valid revenue without claiming a partial payout total', () => {
  const data = props({ staff: [null, staff], payouts: [payout, null] });
  const html = render(
    createElement(ReportTeam, { ...data, analysisLabel: 'Analysis', onAnalysis: jest.fn() }),
  );
  expect(html).toContain('aria-label="' + name + ' · 500 gr');
  expect(html).toContain('Analysis: ' + name);
  expect(html).not.toContain(data.r.teamPayout);
});

it('does not format missing revenue or offer incomplete payout details', () => {
  const data = props({
    staff: [staff, { id: 'b', displayName: 'Bob' }],
    amounts: { turnoverGrosze: 500, commissionsGrosze: 100, tipsDueGrosze: 0, payoutGrosze: 100 },
    payouts: [{ ...payout, tipsGrosze: undefined }],
  });
  const html = render(createElement(ReportTeam, data));
  expect(html).toContain('Bob');
  expect(html).toContain('width:100%');
  expect(html).not.toContain(reportLabels.ru.tap);
  expect(html).not.toMatch(/NaN|undefined|aria-expanded/);
  expect(html).toContain(data.r.teamPayout + ' · 100 gr');
});

it('omits unavailable turnover and keeps the remaining sections', () => {
  const data = props({ products: null, totals: null, ownerEarningsGrosze: NaN });
  expect(render(createElement(ReportOverview, data))).toContain('report-open-team');
  const html = render(createElement(ReportTeam, data));
  expect(html).not.toContain(data.r.turnover);
  expect(html).not.toContain(data.r.ownerEarnings);
  expect(html).toContain(data.r.teamPayout + ' · 0 gr');
});

it('skips missing rows before counting the five preview entries', () => {
  const html = render(
    createElement(
      ShowAllLabel.Provider,
      { value: 'More' },
      createElement(ReportRows<number>, {
        rows: [0, null, 1, 2, 3, 4] as number[],
        children: (n) => String(n),
      }),
    ),
  );
  expect(html).toBe('01234');
});
