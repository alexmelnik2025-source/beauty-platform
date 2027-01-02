import { refreshCalendarDay } from './calendar-day-navigation';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { dayNetWords } from '../../mobile-business/src/screens/dayNetWords';
import { dayReportWords } from '../../mobile-business/src/screens/dayReportWords';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const reportUrl = '**' + auditBase + '/reports/day-summary?*';
const empty = { scope: 'location', staff: [], payments: [], totalGrosze: 0 };
const name = 'Aleksandra Katarzyna Kowalska-Wiśniewska';
const service = 'Strzyżenie z konsultacją i modelowaniem';
function receipt(method: 'cash' | 'card', amount: number) {
  return {
    scope: 'location',
    staff: [
      {
        id: 'staff',
        name,
        services: [{ id: 'cut', name: service, quantity: 1, amountGrosze: amount }],
        productsQuantity: 0,
        productsGrosze: 0,
        tipsGrosze: 0,
        totalGrosze: amount,
      },
    ],
    totalGrosze: amount,
    payments: [{ method, amountGrosze: amount }],
  };
}

async function expectTarget(button: Locator) {
  const box = await button.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

for (const width of [320, 1280]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true });
    test('owner reads one tender, retries and refreshes beside the previous totals', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      let reads = 0;
      const top = page.getByTestId('day-top');
      const loading = page.getByRole('progressbar', { name: pl.day.summary + ': ' + pl.loading });
      await page.route(reportUrl, async (route) => {
        switch (++reads) {
          case 1:
            return route.fulfill({ json: receipt('cash', 12345) });
          case 2:
            await expect(loading).toHaveCount(0);
            await expect(top).toBeVisible();
            return route.abort();
          case 3:
            return route.fulfill({ json: receipt('card', 1) });
          default:
            return route.fulfill({ json: empty });
        }
      });
      await page.goto(app.url);
      await page.getByTestId('calendar-summary-action').click();
      const card = page.getByTestId('clients-now');
      await expect(card.getByRole('heading')).toHaveAccessibleDescription(pl.salon.onlineOff);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const panel = page.getByTestId('day-money');
      await expectTarget(top);
      await expectAuditTextFits(top.getByText(/^123,45/).first());
      await expectAuditTextFits(panel.getByText('Gotówka', { exact: true }));
      await top.click();
      const person = page.getByTestId('day-staff-staff');
      await expectTarget(person);
      await expectAuditTextFits(person.getByText(name));
      await page.getByTestId('day-team-back').click();
      await refreshCalendarDay(page);
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      const retry = page
        .getByTestId('offline-banner')
        .getByRole('button', { name: pl.offline.retry, exact: true });
      await expect(panel.getByRole('alert')).toHaveText(pl.error.network);
      await expect(top).toContainText('123,45');
      await expectTarget(retry);
      await retry.dblclick();
      await expectAuditTextFits(panel.getByText('Karta', { exact: true }));
      await expect(top).toContainText('0,01');
      await expect(panel.getByText('Gotówka', { exact: true })).toHaveCount(0);
      expect(reads).toBe(3);
      await refreshCalendarDay(page);
      await expect(top).toContainText(/^Przychód[\s›]*0\s*zł/);
      await expect(panel.getByText('Karta', { exact: true })).toHaveCount(0);
      await top.click();
      await expect(page.getByTestId(/^day-staff-/)).toHaveCount(0);
    });
    test('clients now retries public hours once and keeps details expanded', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date('2026-12-05T12:00:00Z'));
      await page.route('**' + auditBase, (route) =>
        route.fulfill({
          json: {
            id: 'loc',
            slug: 'studio-dr',
            onlineBookingEnabled: true,
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
          },
        }),
      );
      let reads = 0;
      const intervals = [{ start: '00:00', end: '24:00' }];
      await page.route('**/v1/public/locations/studio-dr', (route) => {
        if (++reads === 2) return route.abort();
        return route.fulfill({
          json: {
            timezone: 'Europe/Warsaw',
            openingHours: [],
            todayHours: {
              date: '2026-12-05',
              intervals: reads === 1 ? intervals : [],
            },
          },
        });
      });
      await page.goto(app.url);
      await page.getByTestId('calendar-summary-action').click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const card = page.getByTestId('clients-now');
      const more = card.getByRole('button', {
        name: pl.navigation.more + ': ' + pl.clientsNow.label,
      });
      await expectTarget(more);
      await more.click();
      await expect(card).toContainText('00:00–24:00');
      await refreshCalendarDay(page);
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      const retry = page
        .getByTestId('offline-banner')
        .getByRole('button', { name: pl.offline.retry, exact: true });
      await expectTarget(retry);
      await retry.dblclick();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await expectAuditTextFits(card.getByText(pl.clientsNow.closedToday, { exact: true }));
      expect(reads).toBe(3);
    });
  });
}

test('staff sees own earnings and rejects a location-wide response', async ({ page }) => {
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  const bill = receipt('cash', 105);
  const own = {
    ...bill,
    scope: 'own',
    staff: bill.staff.map((p) => ({
      ...p,
      commissionGrosze: 42,
      productsGrosze: 7389,
      productsQuantity: 2,
      productCommissionGrosze: 739,
      productCommissionPercent: 10,
      payoutGrosze: 781,
    })),
  };
  let reads = 0;
  await page.route(reportUrl, (route) =>
    route.fulfill({ json: ++reads === 1 ? receipt('card', 99999) : own }),
  );
  await page.goto(app.url);
  await page.getByTestId('calendar-summary-action').click();
  const panel = page.getByTestId('day-money');
  await expect(panel.getByRole('alert')).toHaveText(pl.error.generic);
  await expect(panel.getByRole('heading')).toHaveCount(0);
  await panel.getByRole('button', { name: pl.retry }).click();
  await expect(panel).toContainText(/Dla specjalisty\s*7,81\s*zł/);
  await expect(panel).toContainText(/Z usług\s*0,42\s*zł/);
  await expect(panel).toContainText(/Z produktów, 10%\s*7,39\s*zł/);
  // Their services and products together, never the salon's figures of the refused answer.
  await expect(panel).toContainText(/Przychód\s*74,94/);
  await expect(panel).not.toContainText(/999,99|salon/i);
  await expect(panel).not.toContainText(name);
  await expect(page.getByTestId('clients-now')).toHaveCount(0);
});

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('shows translated panel labels and empty states', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await installAuditSession(page, 'owner');
      await page.route(reportUrl, (route) => route.fulfill({ json: empty }));
      await page.goto(app.url);
      await page.getByTestId('calendar-summary-action').click();
      await expect(
        page.getByTestId('clients-now').getByRole('heading', { name: t.clientsNow.label }),
      ).toHaveAccessibleDescription(t.salon.onlineOff);
      const w = dayReportWords[locale];
      const top = page.getByTestId('day-top');
      await expect(top).toContainText(dayNetWords[locale].revenue);
      await expect(top).toContainText(w.keeps);
      await top.click();
      await expect(page.getByRole('heading', { name: w.team })).toBeVisible();
      await expect(page.getByTestId('day-team-screen').getByText(t.accounting.empty)).toBeVisible();
    });
  });
}

test.describe('background refresh', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true });

  const seller = {
    ...receipt('cash', 34000).staff[0]!,
    productsQuantity: 2,
    productsGrosze: 7389,
    commissionPercent: 50,
    commissionGrosze: 17000,
    productCommissionPercent: 10,
    productCommissionGrosze: 739,
    tipsGrosze: 600,
    payoutGrosze: 17739,
  };
  const day = (paid: number) => ({
    ...receipt('cash', paid),
    staff: [
      { ...seller, services: [{ id: 'cut', name: service, quantity: 1, amountGrosze: paid }] },
    ],
    unassignedProductsGrosze: 1000,
    ownerShareGrosze: paid + 8389 - 17739,
  });

  /** Holds every read after the first one until the test answers it. */
  async function openSummary(page: Page) {
    const held: Route[] = [];
    let first = true;
    await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
    await installAuditSession(page, 'owner');
    await page.route(reportUrl, async (route) => {
      if (!first) return void held.push(route);
      first = false;
      await route.fulfill({ json: day(34000) });
    });
    await page.route('**' + auditBase + '/reports?*', (route) =>
      route.fulfill({
        json: {
          from: '2026-12-08',
          to: '2026-12-08',
          scope: 'location',
          location: { currency: 'PLN' },
          payments: [],
          totals: { completed: 1, paid: 1, revenueGrosze: 34000 },
          tips: { totalGrosze: 0 },
        },
      }),
    );
    await page.route('**' + auditBase + '/reports/till-close?*', (route) =>
      route.fulfill({
        json: {
          date: '2026-12-08',
          currency: 'PLN',
          expectedCashGrosze: 34000,
          visitsCashGrosze: 34000,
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
    await page.goto(app.url);
    await page.getByTestId('calendar-summary-action').click();
    const panel = page.getByTestId('day-money');
    // Services of 340, products of 73.89 and 10 without a specialist.
    await expect(panel).toContainText('423,89');
    return {
      panel,
      /** Lets the calendar's own 30-second timer start the next read. */
      async refresh() {
        held.length = 0;
        await page.clock.fastForward(30_000);
        await expect.poll(() => held.length).toBe(1);
        return held[0]!;
      },
    };
  }

  test('keeps an open specialist breakdown and updates its figures', async ({ page }) => {
    const { panel, refresh } = await openSummary(page);
    await expect(panel).toBeVisible();
    await page.getByTestId('day-top').click();
    await page.getByTestId('day-staff-staff').click();
    const sheet = page.getByTestId('day-person-screen');
    await expect(sheet).toContainText('413,89');

    const next = await refresh();
    await expect(sheet).toContainText('413,89');
    await next.fulfill({ json: day(35000) });
    await expect(sheet).toContainText('423,89');

    const failed = await refresh();
    await failed.fulfill({ status: 500, json: {} });
    await expect(sheet.getByRole('alert')).toHaveText(pl.error.generic);
    await expect(sheet).toContainText('423,89');
  });

  test('does not move the till form while the counted cash is typed', async ({ page }) => {
    const { refresh } = await openSummary(page);
    await page.getByRole('button', { name: pl.day.tillClose, exact: true }).click();
    const form = page.getByTestId('till-close-form');
    const cash = form.getByRole('textbox').first();
    await cash.fill('34');
    await cash.focus();
    const input = await cash.elementHandle();
    // The focused field first comes into view.
    await page.clock.fastForward(1000);
    const before = await form.boundingBox();

    const next = await refresh();
    const during = await form.boundingBox();
    expect(during).toEqual(before);
    await page.keyboard.type('0');
    await next.fulfill({ json: day(35000) });
    await expect(page.getByTestId('day-money')).toContainText('433,89');
    await expect(cash).toHaveValue('340');
    await expect(cash).toBeFocused();
    expect(await input!.evaluate((node) => node.isConnected)).toBe(true);
    expect(await form.boundingBox()).toEqual(before);
  });

  test('shows a failed refresh beside the previous figures', async ({ page }) => {
    const { panel, refresh } = await openSummary(page);
    const alert = panel.getByRole('alert');
    await (await refresh()).fulfill({ status: 500, json: {} });
    await expect(alert).toHaveText(pl.error.generic);
    await expect(panel).toContainText('423,89');

    await (await refresh()).fulfill({ json: day(35000) });
    await expect(alert).toHaveCount(0);
    await expect(panel).toContainText('433,89');

    await (await refresh()).abort();
    await expect(alert).toHaveText(pl.error.network);
    await expect(panel).toContainText('433,89');
  });

  test('lists sales without a specialist on their own row and hides received tips', async ({
    page,
  }) => {
    const { panel } = await openSummary(page);
    await expect(panel).toContainText('423,89');
    await page.getByTestId('day-top').click();
    await expect(page.getByText('Bez specjalisty', { exact: true })).toBeVisible();
    await expect(page.getByTestId('day-sale-card')).toContainText(/10\s*zł/);
    await page.getByTestId('day-staff-staff').click();
    const person = page.getByTestId('day-person-screen');
    await expect(person).toContainText('413,89');
    await expect(person).toContainText('177,39');
    // Tips of 6 were already handed over: the payout is the commission alone.
    await expect(person).not.toContainText('Do wypłaty');
  });
});
