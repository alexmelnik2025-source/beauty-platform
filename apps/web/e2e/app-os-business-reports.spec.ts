import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';
import {
  chooseReportRange,
  chooseReportYear,
  openReportCalendar,
  pickReportDays,
} from './report-period';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

function emptyReport(url: URL) {
  return {
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    scope: 'location',
    location: { currency: 'PLN' },
    totals: {
      visits: 0,
      paid: 0,
      revenueGrosze: 0,
      averageTicketGrosze: 0,
      completed: 0,
      upcoming: 0,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
      clients: 0,
      newClients: 0,
      online: 0,
    },
    services: [],
    categories: [],
    staff: [],
    weekdays: [],
    days: [],
    payments: [],
    busyHours: [],
    topClients: [],
    unbookedServices: [],
    tips: { totalGrosze: 0, staff: [] },
    products: { totalGrosze: 0 },
    writeOffs: { quantity: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    idleProducts: { items: [] },
    giftVouchers: { sold: 0, payments: 0, activeBalanceGrosze: 0, expired: 0 },
    discounts: { totalGrosze: 0 },
    tillCloses: { days: [] },
    leadTime: { visits: 0 },
    cancelNotice: { cancelled: 0 },
    channels: { online: 0 },
    occupancy: { staff: [] },
    rebooking: { clients: 0 },
    newcomers: { clients: 0 },
    returnInterval: { intervals: 0 },
    marketing: { clients: 0 },
  };
}

const r = DICTIONARIES.pl.reports;
for (const width of [320, 390]) {
  test.describe('financial report at ' + width, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, locale: 'pl-PL' });
    test('switches periods with financial totals above the fold', async ({ page }) => {
      const requests: string[] = [];
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
      await page.route('**' + auditBase + '/reports?*', (route) => {
        const url = new URL(route.request().url());
        const from = url.searchParams.get('from')!;
        const to = url.searchParams.get('to')!;
        const granularity = url.searchParams.get('granularity');
        if (granularity) requests.push([from, to, granularity].join('/'));
        const base = emptyReport(url);
        return route.fulfill({
          json: {
            ...base,
            granularity,
            totals: { ...base.totals, revenueGrosze: 12000 },
            products: {
              quantity: 1,
              totalGrosze: 500,
              items: [{ name: 'Szampon', quantity: 1, totalGrosze: 500, marginGrosze: null }],
              suppliers: [],
            },
            amounts: {
              turnoverGrosze: 12500,
              commissionsGrosze: 3000,
              tipsDueGrosze: 200,
              payoutGrosze: 3200,
            },
            ownerEarningsGrosze: 9500,
            payouts: [
              {
                staffId: 'm',
                name: 'Marta',
                servicesCount: 2,
                revenueGrosze: 12000,
                commissionPercent: 25,
                commissionGrosze: 3000,
                tipsGrosze: 200,
                payoutGrosze: 3200,
              },
            ],
            servicesRanking: {
              best: [{ id: 'a', name: 'Kolor', completed: 2, revenueGrosze: 12000 }],
              worst: [],
              unsold: [],
            },
            series: [
              {
                key: granularity === 'month' ? from.slice(0, 7) : from,
                from,
                to,
                completed: 2,
                revenueGrosze: 12000,
              },
            ],
          },
        });
      });
      await page.goto(app.url);
      await openBusinessMenu(page, r.open);
      const heading = page.getByRole('heading', { name: r.title, exact: true });
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const before = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(before * 1.3, 1);
      expect(await page.evaluate(() => innerWidth)).toBe(width);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const summary = page.getByTestId('report-summary');
      await expect(summary.getByText(/120,00/)).toBeInViewport({ ratio: 1 });
      await page.getByTestId('report-open-team').click();
      for (const value of ['125,00', '95,00', '32,00']) {
        const metric = page.getByTestId('report-team-totals').getByText(new RegExp(value));
        await metric.scrollIntoViewIfNeeded();
        await expect(metric).toBeInViewport({ ratio: 1 });
      }
      await button('‹ ' + r.title).click();
      for (const [label, request] of [
        [r.today, '2026-12-08/2026-12-08/day'],
        [r.month, '2026-12-01/2026-12-08/day'],
      ] as const) {
        await button(label).click();
        await expect.poll(() => requests.at(-1)).toBe(request);
        await expect(summary).toBeVisible();
      }
      await chooseReportYear(page, 2026);
      await expect.poll(() => requests.at(-1)).toBe('2026-01-01/2026-12-08/month');
      await expect(summary).toBeVisible();
      const count = requests.length;
      await openReportCalendar(page);
      await pickReportDays(page, '2025-01-15', '2026-01-16');
      await expect(page.getByRole('alert')).toHaveText(r.badRange);
      await expect(button(r.showReport)).toHaveCount(0);
      expect(requests).toHaveLength(count);
      await page.keyboard.press('Escape');
      await chooseReportRange(page, '2026-01-15', '2026-04-04', r.showReport);
      await expect.poll(() => requests.at(-1)).toBe('2026-01-15/2026-04-04/month');
      await expect(page.getByRole('group', { name: r.chartMonths })).toBeVisible();
      await page.getByTestId('report-open-team').click();
      await page.getByTestId('report-payout-m').getByRole('button').click();
      await expect(page.getByText(/Do wypłaty: 32,00/)).toBeVisible();
      await button('‹ ' + r.title).click();
      await page.getByTestId('report-open-products').click();
      await expect(page.getByText('Szampon', { exact: true })).toBeVisible();
    });
  });
}
