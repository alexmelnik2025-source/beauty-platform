import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { chooseReportRange } from './report-period';

const preview = useAuditPreview();
const t = DICTIONARIES.ru;

test.use({ viewport: { width: 320, height: 740 }, locale: 'ru', isMobile: true, hasTouch: true });

test('distinguishes two Januaries with equal revenue in a custom report', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-01-15T12:00:00Z'));
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const granularity = params.get('granularity');
    const series =
      granularity === 'month'
        ? Array.from({ length: 13 }, (_, i) => ({
            key: new Date(Date.UTC(2025, i, 1)).toISOString().slice(0, 7),
            revenueGrosze: 10000,
          }))
        : [];
    return route.fulfill({
      json: {
        from: params.get('from'),
        to: params.get('to'),
        granularity,
        series,
        scope: 'location',
        location: { currency: 'PLN' },
        totals: {
          visits: series.length,
          completed: series.length,
          paid: series.length,
          revenueGrosze: series.length * 10000,
        },
        staff: [],
        payments: [],
        tips: { totalGrosze: 0, staff: [] },
        products: { quantity: 0, totalGrosze: 0 },
        stocktakes: { missingQuantity: 0, extraQuantity: 0 },
        deliveries: { quantity: 0 },
      },
    });
  });
  await page.goto(preview());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(t.reports.open).click();
  await chooseReportRange(page, '2025-01-16', '2026-01-15', t.reports.showReport);
  const summary = page.getByTestId('report-summary');
  const bars = summary.getByRole('group', { name: t.reports.chartMonths }).getByRole('button');
  await expect(bars).toHaveCount(13);
  await expect(bars.first()).toHaveAccessibleName(/янв.*2025/i);
  await expect(bars.last()).toHaveAccessibleName(/янв.*2026/i);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await bars.last().tap();
  await expect(summary).toContainText('Январь 2026');
  await expectAuditTextFits(summary);
});
