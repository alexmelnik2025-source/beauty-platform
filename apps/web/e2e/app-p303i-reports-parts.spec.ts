import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { reportPeriodWords } from '../../mobile-business/src/screens/reportPeriodWords';
import { reportLabels } from '../../mobile-business/src/screens/reportLabels';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openReportCalendar, pickReportDays } from './report-period';

const preview = useAuditPreview();
const t = DICTIONARIES.pl;
test.use({
  viewport: { width: 320, height: 740 },
  locale: 'pl-PL',
  isMobile: true,
  hasTouch: true,
});

test('keeps the custom period on retry and identifies both years and the empty team', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-01-15T12:00:00Z'));
  await page.route('**' + auditBase + '/staff', (route) => route.fulfill({ json: [] }));
  const attempts: string[] = [];
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('from');
    const to = params.get('to');
    const granularity = params.get('granularity');
    const custom = from === '2025-12-31' && granularity === 'day';
    if (custom) {
      attempts.push(from + '/' + to);
      if (attempts.length === 1) return route.abort('internetdisconnected');
    }
    return route.fulfill({
      json: {
        from,
        to,
        granularity,
        scope: 'location',
        location: { currency: 'PLN' },
        series: custom ? [from, to].map((key) => ({ key, revenueGrosze: 0 })) : [],
        totals: { visits: 0, completed: 0, paid: 0, revenueGrosze: 0 },
        staff: [],
        amounts: { turnoverGrosze: 0, commissionsGrosze: 0, tipsDueGrosze: 0, payoutGrosze: 0 },
        payouts: [],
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
  await expect(page.getByText(t.reports.empty, { exact: true })).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const sheet = await openReportCalendar(page);
  const show = button(t.reports.showReport);
  const day = (date: string) => page.getByTestId('pick-' + date);
  await pickReportDays(page, '2025-12-31', '2025-12-30');
  // An earlier second day starts the period again: there is no report to show yet.
  await expect(show).toHaveCount(0);
  await expect(sheet.getByTestId('report-to')).toContainText(reportPeriodWords.pl.choose);
  await day('2025-12-30').tap();
  await expect(show).toBeVisible();
  await pickReportDays(page, '2025-12-31', '2026-01-01');
  for (const control of [sheet.getByTestId('report-from'), sheet.getByTestId('report-to'), show]) {
    const box = await control.boundingBox();
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  }
  await show.dblclick();
  await button(t.offline.retry).tap();
  const summary = page.getByTestId('report-summary');
  const bars = summary.getByRole('group', { name: t.reports.chartDays }).getByRole('button');
  await expect(bars).toHaveCount(2);
  expect(attempts).toEqual(['2025-12-31/2026-01-01', '2025-12-31/2026-01-01']);
  await expectAuditTextFits(summary);
  expect(await bars.first().getAttribute('aria-label')).toContain('2025');
  expect(await bars.last().getAttribute('aria-label')).toContain('2026');
  await bars.first().tap();
  await expect(button(reportLabels.pl.openDay)).toBeVisible();
  expect(await summary.getByRole('group').first().getAttribute('aria-label')).toContain('2025');
  await expectAuditTextFits(summary);
  await page.getByTestId('report-open-team').tap();
  await expect(page.getByTestId('report-team-totals')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: reportLabels.pl.empty })).toBeVisible();
});
