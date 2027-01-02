import { expect, test, type Page } from '@playwright/test';
import { ru } from '../../mobile-business/src/locales/ru';
import { reportLabels } from '../../mobile-business/src/screens/reportLabels';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { personOf, salonDay, visitRow } from './day-report-fixture';
import { openReportCalendar } from './report-period';

const preview = useAuditPreview();
const base = '**' + auditBase + '/reports';
const paid = '2027-02-28';
const empty = '2027-03-01';
const gross = 1_080_000_054;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.use({
  viewport: { width: 320, height: 740 },
  locale: 'ru-RU',
  isMobile: true,
  hasTouch: true,
});

async function start(page: Page, date: string) {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await installAuditSession(page, 'owner');
  await page.goto(preview());
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
}

test('cross February into March and reopen the empty day without carrying over revenue', async ({
  page,
}) => {
  await start(page, '2027-03-02');
  const range = `${paid}/${empty}/day`;
  const single = `${empty}/${empty}/day`;
  const reads: string[] = [];
  await page.route(base + '?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const from = query.get('from')!;
    const to = query.get('to')!;
    const granularity = query.get('granularity');
    if (granularity) {
      const key = `${from}/${to}/${granularity}`;
      const first = !reads.includes(key);
      reads.push(key);
      if (first && key === range) return route.abort('internetdisconnected');
      if (first && key === single) return route.fulfill({ status: 500, json: {} });
    }
    const count = from <= paid && paid <= to ? 1 : 0;
    return route.fulfill({
      json: {
        from,
        to,
        granularity,
        scope: 'location',
        location: { currency: 'PLN' },
        totals: { visits: count, paid: count, completed: count, revenueGrosze: count * gross },
        series: [paid, empty]
          .filter((key) => from <= key && key <= to)
          .map((key) => ({ key, revenueGrosze: key === paid ? gross : 0 })),
        staff: [],
        payments: [],
        tips: { totalGrosze: 0, staff: [] },
        products: { quantity: 0, totalGrosze: 0 },
        stocktakes: { missingQuantity: 0, extraQuantity: 0 },
        deliveries: { quantity: 0 },
      },
    });
  });
  await page.getByRole('tab', { name: ru.navigation.more, exact: true }).tap();
  await button(page, ru.reports.open).tap();
  const summary = page.getByTestId('report-summary');
  await expect(summary).toBeVisible();
  const sheet = await openReportCalendar(page);
  const calendar = sheet.getByTestId('report-calendar');
  await calendar.getByRole('button', { name: new RegExp('^' + ru.day.previousMonth) }).tap();
  await sheet.getByTestId('pick-' + paid).tap();
  await calendar.getByRole('button', { name: new RegExp('^' + ru.day.nextMonth) }).tap();
  await sheet.getByTestId('pick-' + empty).tap();
  await expectAuditTextFits(sheet);
  reads.length = 0;
  await button(page, ru.reports.showReport).dblclick();
  await button(page, ru.offline.retry).tap();
  await expect(summary).toContainText('10 800 000,54');
  await expectAuditTextFits(summary);
  const bars = summary.getByRole('group', { name: ru.reports.chartDays }).getByRole('button');
  await expect(bars).toHaveCount(2);
  await bars.last().tap();
  await button(page, reportLabels.ru.openDay).dblclick();
  await expect(page.getByRole('alert')).toBeVisible();
  await button(page, ru.day.refresh).tap();
  await expect(page.getByText(ru.reports.empty, { exact: true })).toBeVisible();
  await expect(page.getByTestId('report-from')).toContainText('1 марта');
  await expect(page.getByTestId('report-to')).toContainText('1 марта');
  await expect(bars).toHaveCount(1);
  await expect(summary).not.toContainText('10 800 000,54');
  await expectAuditTextFits(summary);
  expect(reads).toEqual([range, range, single, single]);
});

test('retry a large daily settlement and check the VAT rates behind the deduction', async ({
  page,
}) => {
  await start(page, paid);
  const row = visitRow('cut', '10:00', 'Ada', 'Strzyżenie', gross, 'card');
  const report = salonDay(paid, [personOf('staff', 'Jan', [row], undefined)], []);
  const dates: (string | null)[] = [];
  await page.route(base + '/day-report?*', (route) => {
    dates.push(new URL(route.request().url()).searchParams.get('date'));
    if (dates.length === 1) return route.abort('internetdisconnected');
    return route.fulfill({ json: report });
  });
  let vatReads = 0;
  await page.route(base + '/vat-settings', (route) => {
    if (++vatReads === 1) return route.fulfill({ status: 500, json: {} });
    return route.fulfill({
      json: {
        configured: true,
        vatPayer: true,
        serviceVatPercent: 8,
        productVatPercent: 23,
        serviceCommissionBase: 'gross',
        productCommissionBase: 'gross',
        firstDay: false,
      },
    });
  });
  await page.getByTestId('calendar-summary-action').tap();
  const money = page.getByTestId('day-money');
  await expect(page.getByRole('alert')).toBeVisible();
  await button(page, ru.offline.retry).dblclick();
  const top = money.getByTestId('day-top');
  await expect(top).toContainText('10 800 000,54');
  await expect(top).toContainText('4 600 000,23');
  const vat = money.getByRole('button', { name: /^VAT/ });
  await expect(vat).toContainText('800 000,04');
  await expectAuditTextFits(money);
  await vat.tap();
  const settings = page.getByTestId('vat-settings');
  await expect(settings.getByRole('alert')).toBeVisible();
  await settings.getByRole('button', { name: ru.retry, exact: true }).tap();
  await expect(settings.getByLabel('VAT на услуги %')).toHaveValue('8');
  await expect(settings.getByLabel('VAT на косметику %')).toHaveValue('23');
  await expectAuditTextFits(settings);
  expect(dates).toEqual([paid, paid]);
  expect(vatReads).toBe(2);
});
