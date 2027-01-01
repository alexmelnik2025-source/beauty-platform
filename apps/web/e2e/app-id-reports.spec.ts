import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';
import { chooseReportPreset, openReportCalendar } from './report-period';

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

const t = DICTIONARIES.pl;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-11-18T12:00:00Z'));
});

test('one read per selection and one retry after losing the network', async ({ page }) => {
  const starts: string[] = [];
  let previous: Route | undefined;
  let retry: Route | undefined;
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const url = new URL(route.request().url());
    const report = emptyReport(url);
    if (report.from === report.to) return route.fulfill({ json: report });
    starts.push(report.from!);
    if (report.from === '2026-10-01') {
      previous = route;
      return;
    }
    if (report.from === '2026-10-20') {
      if (starts.filter((day) => day === report.from).length === 1)
        return route.abort('internetdisconnected');
      retry = route;
      return;
    }
    return route.fulfill({ json: report });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, t.reports.open);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const empty = page.getByText(t.reports.empty, { exact: true });
  await scaleAuditText(page, page.getByRole('heading', { name: t.reports.title, exact: true }));
  await expectAuditTextFits(empty);
  await openReportCalendar(page);
  await button(t.reports.lastMonth).dblclick();
  await expect.poll(() => !!previous).toBe(true);
  const cancelled = page.waitForEvent(
    'requestfailed',
    (request) => request === previous!.request(),
  );
  await openReportCalendar(page);
  await button(t.reports.last30).dblclick();
  expect((await cancelled).failure()?.errorText).toContain('ABORTED');
  await expectAuditTextFits(page.getByRole('alert'));
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(t.offline.title);
  await expect(empty).toHaveCount(0);
  await page.getByRole('button', { name: t.offline.retry, exact: true }).click();
  await expect.poll(() => !!retry).toBe(true);
  await chooseReportPreset(page, 'last30');
  const url = new URL(retry!.request().url());
  await retry!.fulfill({ json: emptyReport(url) });
  await expectAuditTextFits(empty);
  await openReportCalendar(page);
  await expect(button(t.reports.last30)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(starts).toEqual(['2026-11-01', '2026-10-01', '2026-10-20', '2026-10-20']);
});

test('refund, one grosz and a large payout fit at 320px with 130% text', async ({ page }) => {
  const entries = [
    { id: 'a', displayName: 'Anna Kowalska', commissionGrosze: 2_147_483_647, tipsGrosze: 1 },
    { id: 'b', displayName: 'Maria Nowak', commissionGrosze: -1, tipsGrosze: -1 },
  ];
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const base = emptyReport(new URL(route.request().url()));
    return route.fulfill({
      json: {
        ...base,
        totals: { ...base.totals, visits: 2, completed: 2, paid: 2, revenueGrosze: 2_147_483_646 },
        staff: entries.map((s) => ({
          ...s,
          commissionPercent: 100,
          revenueGrosze: s.commissionGrosze,
          completed: 1,
          paid: 1,
          noShow: 0,
          cancelledByClient: 0,
          cancelledBySalon: 0,
        })),
        tips: { totalGrosze: 0, staff: entries.map((s) => ({ ...s, visits: 1 })) },
        days: [
          { date: '2026-11-18', completed: 1, revenueGrosze: 2_147_483_647 },
          { date: '2026-11-17', completed: 0, revenueGrosze: -1 },
        ],
      },
    });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, t.reports.open);
  await scaleAuditText(page, page.getByRole('heading', { name: t.reports.title, exact: true }));
  await page.getByTestId('report-open-team').click();
  const section = page.getByTestId('report-legacy-payouts');
  const payout = section.getByTestId('report-payout');
  await expect(payout).toHaveText(fill(t.reports.payoutTotal, { amount: '21 474 836,46 zł' }));
  await expectAuditTextFits(payout);
  const refunded = section.getByRole('group', { name: /Maria Nowak/ });
  await expect(refunded).toHaveAccessibleName(/-0,01.*-0,02/);
  const first = section.getByRole('group', { name: /Anna Kowalska/ });
  await expect(first).toHaveAccessibleName(/0,01.*21\s474\s836,48/);
  await page.getByRole('button', { name: '‹ ' + t.reports.title }).click();
  await page.getByTestId('report-open-services').click();
  const days = page.getByTestId('report-days');
  await expectAuditTextFits(days.getByText('21 474 836,47 zł', { exact: true }));
  await expectAuditTextFits(days.getByText('-0,01 zł', { exact: true }));
});

test('commission retry keeps the edited value and refreshes the report once after saving', async ({
  page,
}) => {
  const name = 'Anna Kowalska';
  const staff = (percent: number) => [
    { staffId: 'a', displayName: name, active: true, commissionPercent: percent },
  ];
  let periodReads = 0;
  let editorReads = 0;
  let writes = 0;
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const report = emptyReport(new URL(route.request().url()));
    if (report.from !== report.to) periodReads++;
    return route.fulfill({ json: report });
  });
  await page.route('**' + auditBase + '/reports/commissions', (route) => {
    if (++editorReads === 1) return route.abort('internetdisconnected');
    return route.fulfill({ json: { staff: staff(50) } });
  });
  await page.route('**' + auditBase + '/reports/commissions/a', (route) => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().postDataJSON()).toEqual({ commissionPercent: 45.5 });
    if (++writes === 1) return route.abort('internetdisconnected');
    return route.fulfill({ json: { staff: staff(45.5) } });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, t.reports.open);
  await scaleAuditText(page, page.getByRole('heading', { name: t.reports.title, exact: true }));
  await page.getByTestId('report-open-team').click();
  const section = page.getByTestId('report-commissions');
  const button = (name: string) => section.getByRole('button', { name, exact: true });
  await button(t.reports.commissionsSet).click();
  await expect(section.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
    t.offline.title,
  );
  await section.page().getByRole('button', { name: t.offline.retry, exact: true }).click();
  const field = section.getByRole('textbox', {
    name: `${t.reports.commissionServices} % — ${name}`,
  });
  const save = button(fill(t.reports.commissionSaveFor, { name }));
  await expect(field).toHaveValue('50');
  await field.fill('45,5');
  await save.click();
  await expect(section.page().getByTestId('offline-banner').getByRole('alert')).toContainText(
    t.offline.title,
  );
  await expect(field).toHaveValue('45,5');
  expect(periodReads).toBe(1);
  await save.click();
  await expect(section.getByRole('status')).toHaveText(t.reports.commissionSaved);
  await expect(save).toBeDisabled();
  await expect(field).toHaveValue('45,5');
  await expect.poll(() => periodReads).toBe(2);
  expect([editorReads, writes]).toEqual([2, 2]);
});
