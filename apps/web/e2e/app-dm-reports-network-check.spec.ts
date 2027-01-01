import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { reportMoney } from '../../mobile-business/src/reports';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { chooseReportYear } from './report-period';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, isMobile: true });
for (const locale of ['pl', 'en'] as const)
  test.describe(locale, () => {
    test.use({ locale });
    test('staff retries report, permission check and CSV across periods', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const r = t.reports;
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const money = reportMoney('PLN', locale);
      await installAuditSession(page, 'staff', { viewReports: true });
      await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
      await page.goto(preview());
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await expect(button(r.open)).toBeVisible();
      let reports = 0,
        rights = 0,
        files = 0;
      let release!: () => void;
      const delayed = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/organizations/org/permissions', (route) =>
        ++rights === 1 ? route.abort() : route.fallback(),
      );
      await page.route('**' + auditBase + '/reports?*', async (route) => {
        if (++reports === 1) return route.abort();
        const query = new URL(route.request().url()).searchParams;
        const from = query.get('from'),
          to = query.get('to');
        if (from === '2026-01-01') await delayed;
        await route.fulfill({
          json: {
            from,
            to,
            scope: 'location',
            location: { currency: 'PLN' },
            totals: {
              visits: 1,
              paid: 1,
              completed: 1,
              revenueGrosze: from === to ? 12345 : 67890,
              averageTicketGrosze: 100,
              upcoming: 0,
              noShow: 0,
              cancelledByClient: 0,
              cancelledBySalon: 0,
              clients: 1,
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
            products: { totalGrosze: 0, quantity: 0 },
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
          },
        });
      });
      await page.route('**/reports/visits-csv?*', (route) =>
        ++files === 1
          ? route.abort()
          : route.fulfill({ contentType: 'text/csv', body: 'visits\n1' }),
      );
      await button(r.open).click();
      const retry = button(t.offline.retry);
      await retry.click();
      await expect.poll(() => rights).toBe(1);
      await expect(page.getByTestId('report-open-files')).toHaveCount(0);
      await expect(button(r.csv)).toHaveCount(0);
      await retry.click();
      await expect(page.getByText(money(67890), { exact: true })).toBeVisible();
      expect(reports).toBe(2);
      await chooseReportYear(page, 2026);
      await expect.poll(() => reports).toBe(3);
      await button(r.today).click();
      await expect(page.getByText(money(12345), { exact: true })).toBeVisible();
      release();
      await page.getByTestId('report-open-files').click();
      await button(r.csv).click();
      await retry.click();
      await expect(button(r.csv)).toBeEnabled();
      await expect.poll(() => files).toBe(2);
      await expect(page.getByText(money(67890), { exact: true })).toHaveCount(0);
      expect(rights).toBe(3);

      // Leave one CSV unanswered. Only the next request may start a download.
      await page.route('**/reports/visits-csv?*', () => {}, { times: 1 });
      const stalled = page.waitForRequest('**/reports/visits-csv?*');
      await button(r.csv).click();
      await stalled;
      await page.clock.fastForward(31000);
      await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
      const download = page.waitForEvent('download');
      await button(r.csv).click();
      await download;
      await expect(page.getByText(t.error.network, { exact: true })).toHaveCount(0);
    });
  });
