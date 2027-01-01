import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { chooseReportYear } from './report-period';

const preview = useAuditPreview();
const t = DICTIONARIES.ru;

for (const width of [320, 390]) {
  test.describe('Revenue chart at ' + width, () => {
    test.use({ viewport: { width, height: 850 }, locale: 'ru', isMobile: true, hasTouch: true });
    test('selects and scrubs without fetching, then opens the selected day', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date('2026-12-24T12:00:00Z'));
      const requests: string[] = [];
      await page.route('**' + auditBase + '/reports?*', (route) => {
        const params = new URL(route.request().url()).searchParams;
        const from = params.get('from')!;
        const to = params.get('to')!;
        const granularity = params.get('granularity');
        requests.push([from, to, granularity].join('/'));
        const monthly = granularity === 'month';
        const series = Array.from({ length: monthly ? 12 : from === to ? 1 : 24 }, (_, i) => {
          const key =
            from === to ? from : (monthly ? '2026-' : '2026-12-') + String(i + 1).padStart(2, '0');
          return { key, revenueGrosze: key === '2026-12-17' ? 48000 : i === 0 ? 0 : 10000 };
        });
        return route.fulfill({
          json: {
            from,
            to,
            granularity,
            series,
            scope: 'location',
            location: { currency: 'PLN' },
            totals: {
              visits: 1,
              paid: 1,
              revenueGrosze: series.reduce((sum, p) => sum + p.revenueGrosze, 0),
            },
            services: [],
            staff: [],
            categories: [],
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
            giftVouchers: { sold: 0, payments: 0 },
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
      await page.goto(preview());
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(t.reports.open).click();
      if (width === 320)
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const summary = page.getByTestId('report-summary');
      const chart = summary.getByRole('group', { name: t.reports.chartDays });
      const bars = chart.getByRole('button');
      await expect(bars).toHaveCount(24);
      const beforeTouch = [...requests];
      expect(beforeTouch.at(-1)).toBe('2026-12-01/2026-12-24/day');
      await bars.first().tap({ position: { x: 3, y: 3 } });
      await expect(summary).toContainText('Вторник, 1 декабря');
      await expect(bars.first()).toHaveAttribute('aria-pressed', 'true');
      await bars.first().tap();
      await expect(summary).toContainText('Выручка от услуг');
      const box = (await chart.boundingBox())!;
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', day = 1) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints:
            type === 'touchEnd'
              ? []
              : [{ x: box.x + ((day - 0.5) * box.width) / 24, y: box.y + 6 }],
        });
      await touch('touchStart', 4);
      await touch('touchMove', 12);
      await expect(summary).toContainText('Суббота, 12 декабря');
      await touch('touchMove', 17);
      await touch('touchEnd');
      await expect(summary).toContainText('Четверг, 17 декабря');
      await expect(summary).toContainText('480,00');
      await expect(bars.nth(16)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('report-open-services')).toContainText(/2\s*680,00/);
      expect(requests).toEqual(beforeTouch);
      const open = button('Открыть день');
      await expect(open).toBeInViewport({ ratio: 1 });
      await open.tap();
      await expect(bars).toHaveCount(1);
      expect(requests.at(-1)).toBe('2026-12-17/2026-12-17/day');
      await expect(page.getByTestId('report-open-services')).toContainText('480,00');
      await expect(open).toHaveCount(0);
      await chooseReportYear(page, 2026);
      const months = summary
        .getByRole('group', { name: t.reports.chartMonths })
        .getByRole('button');
      await expect(months).toHaveCount(12);
      await months.last().tap();
      await expect(summary).toContainText('Декабрь 2026');
      await expect(open).toHaveCount(0);
    });
  });
}
