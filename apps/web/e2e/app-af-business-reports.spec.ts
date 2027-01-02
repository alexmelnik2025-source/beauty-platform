import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { statementLabels } from '../../mobile-business/src/screens/myStatementLabels';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';
import { openReportCalendar, pickReportDays } from './report-period';
import { reportPeriodWords } from '../../mobile-business/src/screens/reportPeriodWords';

const preview = useAuditPreview();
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
    products: { totalGrosze: 0, quantity: 0, items: [], suppliers: [] },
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

for (const [locale, language] of [
  ['pl', 'pl-PL'],
  ['en', 'en-GB'],
  ['uk', 'uk-UA'],
  ['ru', 'ru-RU'],
] as const) {
  for (const width of [320, 390]) {
    test.describe(`AF reports ${locale} ${width}px`, () => {
      test.use({ viewport: { width, height: 740 }, isMobile: true, locale: language });
      for (const role of ['owner', 'staff'] as const) {
        test(`${role} at 130% text`, async ({ page }) => {
          const t = DICTIONARIES[locale];
          const r = t.reports;
          const labels = statementLabels[locale];
          const own = role === 'staff';
          const amount = new Intl.NumberFormat('pl-PL', {
            style: 'currency',
            currency: 'PLN',
          }).format(12345678.91);
          const requests: string[] = [];
          const months: string[] = [];
          await installAuditSession(page, role, { viewOwnEarnings: true });
          await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
          await page.route('**' + auditBase + '/reports?*', (route) => {
            const base = emptyReport(new URL(route.request().url()));
            requests.push(base.from + '/' + base.to);
            const full = base.from === '2026-12-01';
            const value = full ? 1234567891 : 0;
            return route.fulfill({
              json: {
                ...base,
                scope: own && full ? 'own' : 'location',
                totals: { ...base.totals, visits: full ? 1 : 0, revenueGrosze: value },
                amounts: {
                  turnoverGrosze: value,
                  commissionsGrosze: 0,
                  tipsDueGrosze: 0,
                  payoutGrosze: 0,
                },
                ownerEarningsGrosze: value,
                payouts: [],
                series: Array.from(new Set([base.from, base.to]), (key) => ({
                  key,
                  revenueGrosze: value,
                })),
                servicesRanking: { best: [], worst: [], unsold: [] },
              },
            });
          });
          await page.route('**' + auditBase + '/my-statement?*', (route) => {
            const month = new URL(route.request().url()).searchParams.get('month')!;
            months.push(month);
            const full = month === '2026-11';
            return route.fulfill({
              json: {
                month,
                staffName: 'Anna',
                currency: 'PLN',
                visits: full ? 1 : 0,
                revenueGrosze: 1234567891,
                commissionPercent: 100,
                commissionGrosze: 1234567891,
                productsGrosze: 0,
                productCommissionPercent: 0,
                productCommissionGrosze: 0,
                tipsGrosze: 0,
                payoutGrosze: full ? 1234567891 : 0,
              },
            });
          });
          await page.goto(preview());
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          await button(r.open).click();
          const heading = page.getByRole('heading', { name: r.title, exact: true });
          const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const before = await size();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await size()).toBeCloseTo(before * 1.3, 1);
          expect(await page.evaluate(() => innerWidth)).toBe(width);
          const summary = page.getByTestId('report-summary');
          await expect(summary).toContainText(amount);
          await expectAuditTextFits(page.locator('body'));
          if (own) {
            await page.getByTestId('report-open-team').click();
            await expect(page.getByTestId('report-team-totals')).not.toContainText(r.ownerEarnings);
            await expect(button(r.commissionsSet)).toHaveCount(0);
            const card = page
              .getByRole('heading', { name: labels.title, exact: true })
              .locator('..');
            await expect(card).toContainText(labels.payout + ' · ' + amount);
            await expectAuditTextFits(card);
            await button(labels.title + ', ' + t.day.previousMonth).click();
            await expect(card.getByRole('status')).toHaveText(labels.empty);
            await expect(card).not.toContainText(amount);
            expect(months).toEqual(['2026-11', '2026-10']);
            // A location-wide response must never replace a personal report.
            await button('‹ ' + r.title).click();
            await button(r.today).click();
            await expect(page.getByText(t.error.generic, { exact: false })).toBeVisible();
            await expect(summary).toHaveCount(0);
            await expect(button(r.commissionsSet)).toHaveCount(0);
            return;
          }
          await page.getByTestId('report-open-files').click();
          let pending: Route | undefined;
          await page.route('**' + auditBase + '/reports/visits-csv?*', (route) => {
            pending = route;
          });
          const csv = button(r.csv);
          await csv.click();
          await expect(csv).toHaveAttribute('aria-busy', 'true');
          await expect(csv).toBeDisabled();
          await expect.poll(() => !!pending).toBe(true);
          const download = page.waitForEvent('download');
          await pending!.fulfill({ contentType: 'text/csv', body: 'Data;Kwota' });
          expect((await download).suggestedFilename()).toBe('visits-2026-12-01-2026-12-08.csv');
          await expect(csv).toBeEnabled();
          await button('‹ ' + r.title).click();
          const beforeEdit = requests.slice();
          const sheet = await openReportCalendar(page);
          await expect(button(r.custom)).toHaveAttribute('aria-pressed', 'true');
          await expectAuditTextFits(sheet);
          await pickReportDays(page, '2026-10-12', '2026-10-11');
          await expect(sheet.getByTestId('report-to')).toContainText(
            reportPeriodWords[locale].choose,
          );
          await expect(button(r.showReport)).toHaveCount(0);
          // 367 days are one too many for a report.
          await pickReportDays(page, '2025-10-12', '2026-10-13');
          await expect(page.getByRole('alert')).toHaveText(r.badRange);
          await expect(button(r.showReport)).toHaveCount(0);
          await expectAuditTextFits(sheet);
          expect(requests).toEqual(beforeEdit);
          await pickReportDays(page, '2026-10-12', '2026-10-12');
          await button(r.showReport).click();
          await expect(page.getByText(r.empty, { exact: true })).toBeVisible();
          await expect(summary).not.toContainText(amount);
          await expectAuditTextFits(page.locator('body'));
          expect(requests.at(-1)).toBe('2026-10-12/2026-10-12');
          expect(months).toEqual([]);
        });
      }
    });
  }
}
