import { todayIn } from '../../mobile-business/src/day';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { DICTIONARIES, LOCALES, fill } from '../../mobile-business/src/i18n';
import { statementLabels } from '../../mobile-business/src/screens/myStatementLabels';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { enlargeText } from './app-audit-client-fixture';
import { openStock } from './shop-screens';

const preview = useAuditPreview();
const base = '**' + auditBase;
// The plan of a day is news on that day only.
const date = todayIn();
/** "YYYY-MM" this many months before today's. */
const monthsAgo = (months: number) => {
  const day = new Date(date.slice(0, 7) + '-01T12:00:00Z');
  day.setUTCMonth(day.getUTCMonth() - months);
  return day.toISOString().slice(0, 7);
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function check(control: Locator) {
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(await control.ariaSnapshot()).not.toMatch(
    /\b(?:notifications|products|salon|visit|reports)\.\w+|undefined/,
  );
}

for (const locale of LOCALES)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale];
    test.describe(`BL ${locale} ${width}px 130%`, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      async function more(page: Page) {
        await page.goto(preview());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await enlargeText(
          page.getByRole('heading', { name: t.navigation.more, exact: true }),
          width,
        );
      }

      test('manager opens a long summary and an empty day', async ({ page }) => {
        await installAuditSession(page, 'manager');
        const product = 'Regenerating botanical conditioner with avocado oil '.repeat(3).trim();
        const notices = Array.from({ length: 20 }, (_, i) => ({
          id: 'summary-' + i,
          organizationId: 'org',
          appointmentId: null,
          type: 'summary.morning',
          read: true,
          createdAt: `${date}T08:30:00Z`,
          data: {
            locationId: 'loc',
            date,
            time: '09:30',
            products: [i === 0 ? product : 'Wax ' + i],
          },
        }));
        await page.route('**/v1/me/notifications?*', (r) => r.fulfill({ json: notices }));
        await more(page);
        await button(page, t.notifications.open).click();
        const list = page.getByRole('list', { name: t.notifications.title });
        const summary = list.getByRole('button', { name: /Regenerating/ });
        await check(summary);
        await expect(summary).toHaveAccessibleName(new RegExp(t.notifications.alerts.morning));
        await expect(list.getByRole('button', { name: /Wax 1\b/ })).toBeVisible();
        await summary.click();
        await expectAuditTextFits(page.getByRole('status').filter({ hasText: t.day.empty }));
        await check(button(page, t.notifications.back));
      });

      test('owner corrects a blank drink and removes the last long name', async ({ page }) => {
        await installAuditSession(page, 'owner');
        await more(page);
        const s = t.salon;
        await button(page, t.navigation.settings).click();
        await button(page, s.questions).click();
        await page.getByLabel(s.askDrink, { exact: true }).click();
        const input = page.getByRole('textbox', { name: s.drinkName + ' 1', exact: true });
        await expect(input).toHaveCount(0);
        await button(page, s.addDrink).click();
        await input.fill('   ');
        await button(page, s.save).click();
        await expect(input).toHaveAccessibleDescription('! ' + s.drinkNameError);
        await expect(input).toHaveAttribute('aria-invalid', 'true');
        const name = 'Matcha'.repeat(5);
        await input.fill(name);
        await expect(input).toHaveAttribute('aria-invalid', 'false');
        const remove = button(page, s.photoRemove + ' · ' + name);
        await check(remove);
        await remove.click();
        await expectAuditTextFits(page.getByText(s.removeDrinkAsk + ' ' + name, { exact: true }));
        await button(page, s.photoRemoveYes).click();
        await expect(input).toHaveCount(0);
        await expect(button(page, s.addDrink)).toBeEnabled();
      });

      test('staff opens an empty inbox and only their own PLN statement', async ({ page }) => {
        await installAuditSession(page, 'staff', { viewOwnEarnings: true });
        await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
        await page.route('**/v1/me/notifications?*', (r) => r.fulfill({ json: [] }));
        const requests: string[] = [];
        await page.route(base + '/my-statement?*', (r) => {
          const url = new URL(r.request().url());
          requests.push(url.search);
          const month = url.searchParams.get('month');
          if (month !== monthsAgo(1)) return r.fallback();
          return r.fulfill({
            json: {
              month,
              staffName: 'Anna',
              currency: 'PLN',
              visits: 1,
              revenueGrosze: 1234567890123,
              commissionPercent: 100,
              commissionGrosze: 1234567890123,
              productsGrosze: 0,
              productCommissionPercent: 0,
              productCommissionGrosze: 0,
              tipsGrosze: 0,
              payoutGrosze: 1234567890123,
            },
          });
        });
        await more(page);
        await button(page, t.notifications.open).click();
        await expectAuditTextFits(page.getByText(t.notifications.empty, { exact: true }));
        await button(page, t.notifications.back).click();
        await button(page, t.reports.open).click();
        await page.getByTestId('report-open-team').click();
        const labels = statementLabels[locale];
        const card = page.getByRole('heading', { name: labels.title, exact: true }).locator('..');
        const money = new Intl.NumberFormat('pl-PL', {
          style: 'currency',
          currency: 'PLN',
        }).format(12345678901.23);
        await expect(card).toContainText(labels.payout + ' · ' + money);
        await expectAuditTextFits(card);
        const prev = button(page, labels.title + ', ' + t.day.previousMonth);
        await check(prev);
        await prev.click();
        await expect(card.getByRole('status')).toHaveText(labels.empty);
        await expect(card).not.toContainText(money);
        expect(requests).toEqual([1, 2].map((n) => '?month=' + monthsAgo(n)));
      });

      test('manager searches and selects a long supplier', async ({ page }) => {
        await installAuditSession(page, 'manager');
        const p = t.products;
        const long = 'Alfa Professional Cosmetics International Warszawa';
        const products = [long, 'Beta', 'Gamma', 'Delta', 'Omega'].map((supplier, i) => ({
          supplier,
          id: 'p' + i,
          name: 'Wax ' + i,
          active: true,
          stockQuantity: 1,
          priceGrosze: 5000,
          lowStockAt: null,
          purchasePriceGrosze: null,
          barcode: null,
          catalogProductId: null,
        }));
        await page.route(base + '/products', (r) =>
          r.fulfill({ json: { products, reserved: [], sold30Days: [] } }),
        );
        await page.goto(preview());
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await openStock(page);
        await button(page, p.delivery).click();
        const trigger = button(page, p.supplier + ': ' + p.supplierAll);
        await enlargeText(trigger.getByText(p.supplier + ': ' + p.supplierAll), width);
        await check(trigger);
        await trigger.click();
        const search = page.getByRole('textbox', {
          name: fill(t.salon.choiceSearch, { what: p.supplier }),
        });
        await search.fill('zzzz');
        await expectAuditTextFits(page.getByRole('status').filter({ hasText: t.salon.choiceNone }));
        await expect(page.getByRole('radio')).toHaveCount(0);
        await search.fill('Alfa');
        const option = page.getByRole('radio', { name: long });
        await check(option);
        await option.click();
        await check(button(page, p.supplier + ': ' + long));
      });
      test('staff checks a lost send response without a second POST', async ({ page }) => {
        await installAuditSession(page, 'staff');
        await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
        const visit = {
          id: 'bl',
          version: 1,
          date,
          time: '12:00',
          start: date + 'T11:00:00Z',
          end: date + 'T11:30:00Z',
          status: 'no_show',
          service: { id: 'cut', name: 'Cut' },
          staff: { id: 'staff', displayName: 'Anna' },
          customer: { id: 'ewa', name: 'Ewa' },
          durationMinutes: 30,
          paidAt: null,
          priceGrosze: 10000,
        };
        await page.route(base + '/calendar?*', (r) =>
          r.fulfill({
            json: {
              from: date,
              location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
              staff: [],
              appointments: [visit],
            },
          }),
        );
        await page.route(base + '/appointments/bl', (r) => r.fulfill({ json: visit }));
        const methods: string[] = [];
        let pending: Route | undefined;
        await page.route(base + '/appointments/bl/rebook-offer', (r) => {
          methods.push(r.request().method());
          if (r.request().method() === 'POST') {
            pending = r;
            return;
          }
          if (width === 320 && methods.length === 3) return r.abort();
          const sent = methods.length > 1;
          return r.fulfill({
            json: { enabled: true, available: !sent, sentAt: sent ? visit.end : null },
          });
        });
        await page.goto(preview());
        await page.getByRole('button', { name: /Ewa.*Cut/ }).click();
        const words = t.visit.rebookOffer;
        const send = button(page, words.send);
        await enlargeText(send.getByText(words.send, { exact: true }), width);
        await check(send);
        await send.evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        });
        await expect(send).toBeDisabled();
        await expect.poll(() => !!pending).toBe(true);
        await pending!.abort();
        if (width === 320) {
          const retry = button(page, t.offline.retry);
          await check(retry);
          await expect(send).toBeDisabled();
          await retry.click();
        }
        await expectAuditTextFits(page.getByText(words.sent, { exact: true }));
        await expect(send).toHaveCount(0);
        expect(methods).toEqual(
          width === 320 ? ['GET', 'POST', 'GET', 'GET'] : ['GET', 'POST', 'GET'],
        );
      });
    });
  }
