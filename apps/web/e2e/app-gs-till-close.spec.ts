import { seedBusinessLocale } from './business-locale';
import { expect, test, type Route } from '@playwright/test';
import type { TillClose } from '../../mobile-business/src/api';
import { formatPrice } from '../../mobile-business/src/day';
import { fill } from '../../mobile-business/src/i18n';
import { en } from '../../mobile-business/src/locales/en';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const date = '2026-12-01';
const org = '/v1/organizations/gs';
const salon = org + '/locations/salon';
const location = { id: 'salon', name: 'Salon GS', timezone: 'Europe/Warsaw', currency: 'PLN' };

for (const [locale, t] of [
  ['pl', pl],
  ['en', en],
] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 844 }, isMobile: true });
    test('retries the same cash count once and announces a later movement at 130% text', async ({
      page,
    }) => {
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
        otherPayments: [],
        movements: [],
        close: null,
        unclosedDay: null,
      };
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      await seedBusinessLocale(page);
      await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'gs'));
      const replies: Record<string, unknown> = {
        '/v1/auth/refresh': { accessToken: 'access' },
        '/v1/me': {
          user: { id: 'owner' },
          organizations: [{ id: 'gs', name: 'GS', role: 'owner' }],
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
      await page.route('**/v1/**', (route) => {
        const path = new URL(route.request().url()).pathname;
        return path in replies
          ? route.fulfill({ json: replies[path] })
          : route.fulfill({ status: 404, json: {} });
      });
      const saves: Route[] = [];
      await page.route('**/reports/till-close', (route) => {
        saves.push(route);
      });
      await page.goto(app.url);
      const summary = page.getByTestId('calendar-summary');
      await expect(summary).toContainText(formatPrice(123407, 'PLN', locale));
      await expect(summary).toContainText(locale === 'pl' ? 'kasa otwarta' : 'till open');
      await page.getByTestId('calendar-summary-action').click();
      const till = page.getByTestId('till');
      const d = t.day;
      const button = (name: string) => till.getByRole('button', { name, exact: true });
      const open = page.getByRole('button', { name: d.tillClose, exact: true });
      await open.dblclick();
      const countedLabel = fill(d.tillCounted, { currency: 'zł' });
      const counted = till.getByRole('textbox', { name: countedLabel });
      const label = till.getByText(countedLabel, { exact: true });
      const fontSize = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const size = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(size * 1.3, 1);
      const save = button(d.tillSave);
      await save.click();
      await expect(counted).toHaveAccessibleDescription('! ' + d.tillInvalid);
      await counted.fill('-0,01');
      await expect(counted).toHaveAttribute('aria-invalid', 'true');
      await save.click();
      expect(saves).toHaveLength(0);

      const raw = locale === 'pl' ? '1 234,07' : '1 234.07';
      await counted.fill(raw);
      const note = till.getByRole('textbox', { name: d.tillNote });
      await note.fill('GS');
      const body = { date, countedCashGrosze: 123407, note: 'GS', expectedClosedAt: null };
      for (const attempt of [0, 1]) {
        await save.evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        });
        await expect(save).toBeDisabled();
        await expect.poll(() => saves.length).toBe(attempt + 1);
        const pending = saves[attempt]!;
        expect(pending.request().method()).toBe('PUT');
        expect(pending.request().postDataJSON()).toEqual(body);
        if (attempt === 0) {
          if (locale === 'pl') {
            await pending.abort('connectionreset');
            await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
              t.offline.title,
            );
          } else {
            await pending.fulfill({ status: 503, json: {} });
            await expect(till.getByRole('alert')).toHaveText(t.error.generic);
          }
          await expect(counted).toHaveValue(raw);
          await expect(note).toHaveValue('GS');
        } else {
          report.close = {
            countedCashGrosze: 123407,
            expectedCashGrosze: 123407,
            differenceGrosze: 0,
            note: 'GS',
            closedByName: 'Anna',
            closedAt: date + 'T12:00:00Z',
            nonCashChecked: false,
          };
          await pending.fulfill({ json: report });
        }
      }
      const closed = till.getByTestId('till-closed');
      await expect(closed.getByRole('status')).toContainText(d.tillClosed);
      await expect(summary).toContainText(locale === 'pl' ? 'kasa zamknięta' : 'till closed');
      expect(saves).toHaveLength(2);
      await button(t.navigation.more).click();
      await button(d.tillMove).click();
      const group = till.getByRole('radiogroup', { name: d.tillMove });
      const kind = locale === 'pl' ? 'in' : 'out';
      const radio = group.getByRole('radio', {
        name: kind === 'in' ? d.tillMoveIn : d.tillMoveOut,
      });
      await radio.click();
      await expect(radio).toBeChecked();
      await till
        .getByRole('textbox', { name: fill(d.tillMoveAmount, { currency: 'zł' }) })
        .fill('0.01');
      const reason = till.getByRole('textbox', { name: d.tillMoveNote });
      await reason.fill('   ');
      const movements: unknown[] = [];
      await page.route('**/reports/till-movements', (route) => {
        const movement = route.request().postDataJSON();
        movements.push(movement);
        return route.fulfill({
          json: {
            ...report,
            expectedCashGrosze: report.expectedCashGrosze + (kind === 'in' ? 1 : -1),
            cashInGrosze: kind === 'in' ? 1 : 0,
            cashOutGrosze: kind === 'out' ? 1 : 0,
            movements: [
              { ...movement, id: 'm', createdAt: date + 'T14:00:00Z', createdByName: 'Anna' },
            ],
          },
        });
      });
      await save.click();
      await expect(reason).toHaveAccessibleDescription('! ' + d.tillMoveReasonRequired);
      expect(movements).toHaveLength(0);
      await reason.fill(' GS ');
      await save.click();
      const changed = closed.getByRole('status').filter({
        hasText: fill(d.tillChanged, {
          sum: formatPrice(kind === 'in' ? 123408 : 123406, 'PLN', locale),
        }),
      });
      await expect(changed).toBeVisible();
      expect(movements).toEqual([{ date, kind, amountGrosze: 1, note: 'GS' }]);
      expect(
        await till.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth &&
            el.getBoundingClientRect().right <= window.innerWidth,
        ),
      ).toBe(true);
      await button(d.tillRecount).click();
      await expect(counted).toHaveValue('1234,07');
    });
  });
}
