import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { reportPeriodWords } from '../../mobile-business/src/screens/reportPeriodWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { chooseReportPreset, chooseReportYear, openReportCalendar } from './report-period';

const url = useAuditPreview();
const shots = process.env.REPS_SHOTS;

async function openReports(page: Page, locale: 'ru' | 'pl') {
  const t = DICTIONARIES[locale];
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00Z'));
  await installAuditSession(page, 'owner');
  const requests: string[] = [];
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const [from, to, granularity] = [
      query.get('from')!,
      query.get('to')!,
      query.get('granularity'),
    ];
    if (granularity) requests.push(`${from}/${to}/${granularity}`);
    return route.fulfill({
      json: {
        from,
        to,
        scope: 'location',
        granularity,
        location: { currency: 'PLN' },
        totals: { visits: 1, paid: 1, revenueGrosze: 123450 },
        series: [],
        staff: [],
        payments: [],
        tips: { totalGrosze: 0, staff: [] },
        products: { quantity: 0, totalGrosze: 0 },
        stocktakes: { missingQuantity: 0, extraQuantity: 0 },
        deliveries: { quantity: 0 },
      },
    });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: t.reports.open, exact: true }).click();
  await expect(page.getByTestId('report-summary')).toBeVisible();
  return requests;
}

for (const width of [320, 390]) {
  test.describe(`${width}px`, () => {
    test.use({
      viewport: { width, height: width === 320 ? 640 : 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      locale: 'ru-RU',
    });
    test('two days from the calendar, a month of another year, and a whole year', async ({
      page,
    }) => {
      const r = DICTIONARIES.ru.reports;
      const w = reportPeriodWords.ru;
      const shot = async (name: string) => {
        if (!shots) return;
        // The sheet slides in.
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${shots}/reports-${name}-${width}.png` });
      };
      const requests = await openReports(page, 'ru');
      const from = page.getByTestId('report-from');
      const to = page.getByTestId('report-to');
      const summary = page.getByTestId('report-summary');
      // The dates are only in «Период», as ordinary dates.
      await expect(from).toHaveCount(0);
      await chooseReportPreset(page, 'lastMonth');
      await expect(from).toHaveText('С1 декабря 2026');
      await expect(to).toHaveText('По31 декабря 2026');
      await expect(summary).toContainText('1–31 декабря');
      await shot('1-period');

      const sheet = await openReportCalendar(page);
      await expect(page.getByText('Последние 12 месяцев')).toHaveCount(0);
      await page.getByTestId('pick-2026-12-07').click();
      await expect(sheet.getByTestId('report-to')).toHaveText('По' + w.choose);
      await expect(sheet.getByRole('button', { name: r.showReport })).toHaveCount(0);
      await shot('2-first-day');
      await page.getByTestId('pick-2026-12-20').click();
      await expectAuditTextFits(sheet);
      await shot('3-second-day');
      await sheet.getByRole('button', { name: 'Декабрь 2026', exact: true }).click();
      await expectAuditTextFits(page.getByTestId('report-months'));
      await shot('4-months');
      await sheet.getByRole('button', { name: 'Декабрь 2026', exact: true }).click();
      const show = sheet.getByRole('button', { name: r.showReport });
      await show.scrollIntoViewIfNeeded();
      await show.click();
      await expect(summary).toContainText('7–20 декабря');
      expect(requests.at(-1)).toBe('2026-12-07/2026-12-20/day');

      // «Год» under the days opens the same choice as «Год» above.
      await openReportCalendar(page, 'to');
      await sheet.getByTestId('report-pill-year').click();
      const years = page.getByTestId('report-years');
      await expect(years.getByRole('button', { name: /^\d{4}, / })).toHaveText([
        '2027' + w.currentYear,
        '2026' + w.wholeYear,
      ]);
      await years.getByRole('button', { name: /^2026/ }).click();
      await expect(summary).toContainText('2026 год');
      await expect(from).toHaveText('С1 января 2026');
      await expect(to).toHaveText('По31 декабря 2026');
      expect(requests.at(-1)).toBe('2026-01-01/2026-12-31/month');
      await shot('6-year');
      await page.getByTestId('report-tab-year').click();
      await expect(years.getByRole('button', { name: /^2026/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expectAuditTextFits(years);
      await shot('5-years');
      await years.getByRole('button', { name: /^2027/ }).click();
      await expect(from).toHaveText('С1 января');
      expect(requests.at(-1)).toBe('2027-01-01/2027-01-01/month');
      await expect(page.getByRole('button', { name: r.custom, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      // The day and the month above leave no dates behind.
      await page.getByRole('button', { name: r.today, exact: true }).click();
      await expect(from).toHaveCount(0);
    });
  });
}

test.describe('200% text', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, locale: 'pl-PL' });
  test('every step fits and can be tapped', async ({ page }) => {
    const r = DICTIONARIES.pl.reports;
    await openReports(page, 'pl');
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await page.getByTestId('report-tab-custom').click();
    await expectAuditTextFits(page.getByTestId('report-from'));
    const sheet = await openReportCalendar(page);
    await expectAuditTextFits(sheet);
    await page.getByTestId('report-calendar').getByRole('button').nth(1).click();
    await expectAuditTextFits(sheet);
    await page.getByTestId('report-months').getByRole('button').nth(11).click();
    await page.getByTestId('pick-2027-10-07').click();
    await page.getByTestId('pick-2027-10-29').click();
    await expectAuditTextFits(sheet);
    if (shots) await page.screenshot({ path: `${shots}/reports-200.png` });
    await sheet.getByRole('button', { name: r.showReport }).click();
    await chooseReportYear(page, 2026);
    await expect(page.getByTestId('report-summary')).toContainText('2026 rok');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });

  test('a failed list of years keeps this year and can be read again', async ({ page }) => {
    const t = DICTIONARIES.pl;
    await openReports(page, 'pl');
    await page.route('**' + auditBase, (route) => route.fulfill({ status: 500, json: {} }), {
      times: 1,
    });
    await page.getByTestId('report-tab-year').click();
    const years = page.getByTestId('report-years');
    await expect(years.getByRole('alert')).toHaveText(reportPeriodWords.pl.yearsError);
    await expect(years.getByRole('button', { name: /^2027, / })).toBeVisible();
    await years.getByRole('button', { name: t.retry, exact: true }).click();
    await expect(years.getByRole('button', { name: /^2026, / })).toBeVisible();
  });
});
