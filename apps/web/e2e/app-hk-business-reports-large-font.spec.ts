import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const t = DICTIONARIES.ru;

test.use({ viewport: { width: 320, height: 740 }, locale: 'ru', isMobile: true, hasTouch: true });
test('report periods, revenue chart and team fit at 200%', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-24T12:00:00Z'));
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('from')!;
    const to = params.get('to')!;
    const granularity = params.get('granularity');
    const monthly = granularity === 'month';
    const series = Array.from({ length: monthly ? 12 : from === to ? 1 : 24 }, (_, i) => {
      const key =
        from === to ? from : (monthly ? '2026-' : '2026-12-') + String(i + 1).padStart(2, '0');
      return { key, revenueGrosze: key === '2026-12-17' ? 1234567890 : i === 0 ? 0 : 10000 };
    });
    return route.fulfill({
      json: {
        from,
        to,
        granularity,
        series,
        scope: 'location',
        payouts: [],
        ownerEarningsGrosze: 1234567890,
        location: { currency: 'PLN' },
        totals: {
          visits: 1,
          completed: 1,
          upcoming: 0,
          averageTicketGrosze: 1234567890,
          paid: 1,
          revenueGrosze: series.reduce((sum, p) => sum + p.revenueGrosze, 0),
        },
        services: [],
        staff: Array.from({ length: 6 }, (_, i) => ({
          id: String(i),
          displayName: 'Александра Константинопольская ' + i,
          completed: 1,
          revenueGrosze: 1234567890 - i,
        })),
        categories: [],
        weekdays: [],
        days: series.map((point) => ({
          date: point.key,
          completed: 1,
          revenueGrosze: point.revenueGrosze,
        })),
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
  const summary = page.getByTestId('report-summary');
  await expect(summary).toBeVisible();
  const size = () =>
    button(t.reports.month)
      .locator('div')
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await expectAuditTextFits(summary);
  await button(t.reports.custom).tap();
  for (const name of [t.reports.lastMonth, t.reports.last30])
    await expectAuditTextFits(button(name));
  for (const name of [t.schedule.from, t.schedule.to]) {
    const field = page.getByLabel(name, { exact: true });
    expect(await field.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await expectAuditTextFits(button(t.reports.showReport));
  await button(t.reports.showReport).tap();
  const chart = summary.getByRole('group', { name: t.reports.chartDays });
  const bars = chart.getByRole('button');
  await expect(bars).toHaveCount(24);
  await bars.nth(16).tap();
  await expect(summary).toContainText(/12\s*345\s*678,90/);
  await expectAuditTextFits(summary);
  const amount = summary.getByText(/12\s*345\s*678,90/);
  expect(
    await amount.evaluate((el) => {
      const node = el.firstChild!;
      const range = document.createRange();
      return [...node.textContent!.matchAll(/\S+/gu)]
        .filter((match) => {
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          return range.getClientRects().length > 1;
        })
        .map((match) => match[0]);
    }),
  ).toEqual([]);
  const box = await chart.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  await button('Открыть день').tap();
  await expect(bars).toHaveCount(1);
  await page.getByTestId('report-open-team').tap();
  await expectAuditTextFits(page.getByTestId('report-payout-0'));
  await button('Показать все').first().tap();
  await expectAuditTextFits(page.getByTestId('report-payout-5'));
  await expectAuditTextFits(page.getByTestId('report-team-totals'));
  await button('‹ ' + t.reports.title).tap();
  await page.getByTestId('report-open-services').tap();
  await expectAuditTextFits(page.getByTestId('report-days'));
});
