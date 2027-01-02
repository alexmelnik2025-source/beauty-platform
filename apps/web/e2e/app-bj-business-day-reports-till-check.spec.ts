import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openReportCalendar, pickReportDays } from './report-period';

const preview = useAuditPreview();
const date = '2026-12-08';
async function target(control: Locator) {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
}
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

for (const [locale, width, role, currency, cash] of [
  ['pl', 320, 'owner', 'PLN', 1234567891],
  ['en', 390, 'manager', 'EUR', 0],
  ['uk', 320, 'staff', 'UAH', 0],
  ['ru', 390, 'owner', 'USD', 987654321],
] as const) {
  test.describe(role + ' ' + locale + ' ' + width, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
    test('day summary, till and empty future period after a lost response', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const r = t.reports;
      const own = role === 'staff';
      const money = (n: number) =>
        page.evaluate(
          ({ n, locale, currency }) =>
            new Intl.NumberFormat(locale === 'en' ? 'en-GB' : locale, {
              style: 'currency',
              currency,
            }).format(n / 100),
          { n, locale, currency },
        );
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await installAuditSession(page, role, { viewOwnEarnings: true });
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      const scope = own ? 'own' : 'location';
      await page.route('**' + auditBase + '/calendar?*', (route) => {
        const params = new URL(route.request().url()).searchParams;
        return route.fulfill({
          json: {
            from: params.get('from'),
            to: params.get('to'),
            location: { id: 'loc', currency, timezone: 'Europe/Warsaw', slotStepMinutes: 5 },
            staff: [],
            appointments: [],
            blocks: [],
            timeOff: [],
          },
        });
      });
      let attempts = 0;
      await page.route('**' + auditBase + '/reports?*', (route) => {
        const base = emptyReport(new URL(route.request().url()));
        if (base.from === '2027-01-01' && ++attempts === 1) return route.abort();
        const day = base.from === date;
        return route.fulfill({
          json: {
            ...base,
            scope,
            location: { currency },
            totals: day
              ? { ...base.totals, completed: 1, paid: 1, visits: 1, revenueGrosze: cash }
              : base.totals,
            amounts: {
              turnoverGrosze: day ? cash : 0,
              commissionsGrosze: 0,
              tipsDueGrosze: 0,
              payoutGrosze: 0,
            },
            ownerEarningsGrosze: own ? 987654321 : 0,
            payouts: [],
            series: [],
            servicesRanking: { best: [], worst: [], unsold: [] },
          },
        });
      });
      await page.route('**' + auditBase + '/reports/day-summary?*', (route) =>
        route.fulfill({
          json: {
            date,
            scope,
            staff: [],
            payments: [],
            totalGrosze: cash,
            ownerShareGrosze: own ? null : cash,
          },
        }),
      );
      await page.route('**' + auditBase + '/reports/till-close?*', (route) =>
        route.fulfill({
          json: {
            date,
            currency,
            expectedCashGrosze: cash,
            visitsCashGrosze: cash,
            vouchersCashGrosze: 0,
            visitsProductsGrosze: 0,
            visitsVoucherGrosze: 0,
            cashInGrosze: 0,
            cashOutGrosze: 0,
            otherPayments: [],
            movements: [],
            close: null,
            unclosedDay: null,
          },
        }),
      );
      await page.goto(preview());
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await page.getByTestId('calendar-summary-action').click();
      const card = page.getByTestId('clients-now');
      if (own) await expect(card).toHaveCount(0);
      else
        await expect(
          card.getByRole('heading', { name: t.clientsNow.label }),
        ).toHaveAccessibleDescription(t.salon.onlineOff);
      const close = button(t.day.tillClose);
      if (own) {
        // Nothing done yet: said in words, without a salon's total.
        await expect(page.getByTestId('day-money')).toHaveText(t.accounting.empty);
        await expect(page.getByTestId('till')).toHaveCount(0);
        await expect(close).toHaveCount(0);
      } else {
        const top = page.getByTestId('day-top');
        await target(top);
        await expectAuditTextFits(top);
        await target(close);
        await close.click();
        const form = page.getByTestId('till').getByTestId('till-close-form');
        await expect(form).toContainText(fill(t.day.tillExpected, { sum: await money(cash) }));
        await expectAuditTextFits(form);
        await top.click();
        await page.getByTestId('day-team-back').click();
        await expect(page.getByTestId('till-close-form')).toHaveCount(1);
      }
      await page.getByTestId('day-summary-back').click();
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(r.open).click();
      const metrics = page.getByTestId('report-summary');
      await expect(metrics).toContainText(await money(0));
      await page.getByTestId('report-open-team').click();
      const totals = page.getByTestId('report-team-totals');
      await expect(totals).toContainText(await money(0));
      if (own) {
        await expect(totals).not.toContainText(r.ownerEarnings);
        await expect(totals).not.toContainText(await money(987654321));
      } else await expect(totals).toContainText(r.ownerEarnings);
      await button('‹ ' + r.title).click();
      const sheet = await openReportCalendar(page);
      const show = button(r.showReport);
      for (const control of [
        sheet.getByTestId('report-from'),
        sheet.getByTestId('report-to'),
        show,
      ])
        await target(control);
      await pickReportDays(page, '2027-01-01', '2026-12-31');
      await expect(show).toHaveCount(0);
      expect(attempts).toBe(0);
      // The earlier day became the first one: start over from «from».
      await sheet.getByTestId('report-from').click();
      await pickReportDays(page, '2027-01-01', '2027-01-02');
      await show.dblclick();
      const retry = page
        .getByTestId('offline-banner')
        .getByRole('button', { name: t.offline.retry, exact: true });
      await expect(retry).toBeVisible();
      expect(attempts).toBe(1);
      await retry.dblclick();
      await expect(page.getByText(r.empty, { exact: true })).toBeVisible();
      await expectAuditTextFits(metrics);
      expect(attempts).toBe(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}

test.describe('day clock', () => {
  test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
  test('a cancelled visit leaves a gap until it becomes too short', async ({ page }) => {
    await installAuditSession(page, 'owner');
    await page.clock.install({ time: new Date(date + 'T12:00:00Z') });
    const staff = {
      id: 'staff',
      displayName: 'Aleksandra Katarzyna Kowalska-Wiśniewska',
      active: true,
      days: [{ date, intervals: [{ start: '13:00', end: '13:35' }] }],
    };
    await page.route('**' + auditBase + '/services', (route) =>
      route.fulfill({
        json: [
          { id: 'cut', name: 'Cięcie', active: true, staffIds: ['staff'], durationMinutes: 30 },
        ],
      }),
    );
    await page.route('**' + auditBase + '/calendar?*', (route) =>
      route.fulfill({
        json: {
          from: date,
          to: date,
          location: { id: 'loc', currency: 'PLN', timezone: 'Europe/Warsaw', slotStepMinutes: 5 },
          staff: [staff],
          timeOff: [],
          blocks: [],
          appointments: [
            {
              id: 'a',
              date,
              time: '13:00',
              start: date + 'T12:00:00Z',
              end: date + 'T12:30:00Z',
              staff,
              customer: { id: 'a', name: null, phone: null },
              service: { name: 'Cięcie' },
              status: 'cancelled',
              priceGrosze: 26000,
            },
          ],
        },
      }),
    );
    await page.goto(preview());
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    await page.getByTestId('calendar-summary-action').click();
    await expect(page.getByRole('group', { name: 'Wizyty (0)' })).toBeVisible();
    const tile = page.getByRole('button', { name: '1 · wolne okna', exact: true });
    await target(tile);
    await tile.click();
    await expectAuditTextFits(page.getByText(/Aleksandra.*13:35/));
    await page.clock.fastForward(6 * 60_000);
    await expect(page.getByRole('button', { name: '0 · wolne okna', exact: true })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(page.getByText(DICTIONARIES.pl.day.noWindows, { exact: true })).toBeVisible();
  });
});
