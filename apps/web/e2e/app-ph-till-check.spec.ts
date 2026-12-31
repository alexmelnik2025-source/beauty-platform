import { seedBusinessLocale } from './business-locale';
import { expect, test } from '@playwright/test';
import type { TillClose, TillCheck } from '../../mobile-business/src/api';
import { formatPrice } from '../../mobile-business/src/day';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const date = '2026-12-01';
const org = '/v1/organizations/ph';
const salon = org + '/locations/salon';
const location = { id: 'salon', name: 'Salon PH', timezone: 'Europe/Warsaw', currency: 'PLN' };

for (const width of [320, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ locale: 'pl-PL', viewport: { width, height: 844 }, isMobile: true });
    test('checks the terminal when closing, and clears its count on recount', async ({ page }) => {
      const report: TillClose = {
        date,
        currency: 'PLN',
        expectedCashGrosze: 123407,
        visitsCashGrosze: 123407,
        visitsProductsGrosze: 0,
        visitsVoucherGrosze: 0,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        otherPayments: [
          {
            method: 'card',
            totalGrosze: 10000,
            visitsGrosze: 10000,
            productsGrosze: 0,
            vouchersGrosze: 0,
            visits: 1,
            vouchers: 0,
          },
        ],
        movements: [],
        close: null,
        unclosedDay: null,
      };
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      await seedBusinessLocale(page);
      await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'ph'));
      const replies: Record<string, unknown> = {
        '/v1/auth/refresh': { accessToken: 'access' },
        '/v1/me': {
          user: { id: 'owner' },
          organizations: [{ id: 'ph', name: 'PH', role: 'owner' }],
        },
        [org + '/locations']: [location],
        [org + '/permissions']: { me: { role: 'owner', permissions: {} } },
        [salon + '/calendar']: { from: date, to: date, location, staff: [], appointments: [] },
        [salon + '/reports']: {
          from: date,
          to: date,
          location,
          scope: 'location',
          totals: { completed: 1, paid: 1, revenueGrosze: 123407 },
          payments: [],
          tips: { totalGrosze: 0 },
        },
        [salon + '/reports/till-close']: report,
      };

      const side = {
        countedGrosze: null,
        expectedGrosze: 10000,
        differenceGrosze: null,
        warning: false,
      };
      const check: TillCheck = {
        date,
        currency: 'PLN',
        thresholdGrosze: 1000,
        cash: side,
        card: side,
        week: {
          from: '2026-11-30',
          to: date,
          countedDays: 0,
          warningDays: 0,
          cashDifferenceGrosze: 0,
          cardDifferenceGrosze: 0,
        },
      };
      const writes: unknown[] = [];
      let closes = 0;
      await page.route('**/v1/**', (route) => {
        const req = route.request();
        const { pathname, searchParams } = new URL(req.url());
        if (pathname === salon + '/till-check') {
          expect(searchParams.get('date')).toBe(date);
          return route.fulfill({ json: check });
        }
        if (pathname === salon + '/till-check/card') {
          expect(req.method()).toBe('PUT');
          const body = req.postDataJSON();
          writes.push(body);
          const count = body.countedCardGrosze;
          check.card =
            count === null
              ? side
              : { ...side, countedGrosze: count, differenceGrosze: count - 10000, warning: true };
          check.week.cardDifferenceGrosze = check.card.differenceGrosze ?? 0;
          return route.fulfill({ json: check });
        }
        if (pathname === salon + '/reports/till-close' && req.method() === 'PUT') {
          report.close = {
            countedCashGrosze: 123407,
            expectedCashGrosze: 123407,
            differenceGrosze: 0,
            note: null,
            closedByName: 'Anna',
            // The server stamps every count with its own time.
            closedAt: date + `T12:0${closes++}:00Z`,
            nonCashChecked: false,
          };
        }
        return pathname in replies
          ? route.fulfill({ json: replies[pathname] })
          : route.fulfill({ status: 404, json: {} });
      });
      await page.goto(app.url);
      await page.getByTestId('calendar-summary-action').click();
      const till = page.getByTestId('till');
      const button = (name: string) => till.getByRole('button', { name, exact: true });
      await page.getByRole('button', { name: pl.day.tillClose, exact: true }).click();
      await till
        .getByRole('textbox', { name: fill(pl.day.tillCounted, { currency: 'zł' }) })
        .fill('1234,07');
      const card = till.getByRole('textbox', { name: pl.tillCheck.card, exact: false });
      await card.fill('5,345');
      await button(pl.day.tillSave).click();
      await expect(card).toHaveAccessibleDescription('! ' + pl.day.tillInvalid);
      expect(writes).toEqual([]);
      await card.fill('115,25');
      await button(pl.day.tillSave).click();
      const section = till.getByTestId('till-check');
      const money = (n: number) => formatPrice(n, 'PLN', 'pl');
      await expect(section.getByRole('status')).toHaveText(
        fill(pl.tillCheck.cardWarning, { sum: '+' + money(1525), limit: money(1000) }),
      );
      await expect(section).toContainText(
        fill(pl.tillCheck.week, {
          from: '30.11',
          to: '01.12',
          cash: money(0),
          card: '+' + money(1525),
        }),
      );
      expect(
        await section.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
        ),
      ).toBe(true);
      await button(pl.day.tillRecount).click();
      await expect(card).toHaveValue('115,25');
      await card.fill('');
      await button(pl.day.tillSave).click();
      await expect(till.getByTestId('till-closed')).toBeVisible();
      await expect(section).toHaveCount(0);
      expect(writes).toEqual([
        { date, countedCardGrosze: 11525 },
        { date, countedCardGrosze: null },
      ]);
    });
  });
}
