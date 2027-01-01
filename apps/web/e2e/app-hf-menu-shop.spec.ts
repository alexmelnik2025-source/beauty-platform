import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { openCourier, openShopSettings } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

for (const language of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${language} at ${width}px`, () => {
      test.use({ locale: language, viewport: { width, height: 800 }, isMobile: true });
      test('manager can read both shelf headings with enlarged text', async ({ page }) => {
        await installAuditSession(page, 'manager');
        const t = DICTIONARIES[language];
        await page.goto(app.url);
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        const salon = page.getByRole('heading', {
          name: t.appTitle,
          exact: true,
        });
        const fontSize = () => salon.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const original = await fontSize();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await fontSize()).toBeCloseTo(original * 1.3, 1);
        await expectAuditTextFits(salon);
        await expectAuditTextFits(
          page.getByRole('heading', {
            name: t.businessMenu.clientsAndSales,
            exact: true,
          }),
        );
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await openShopSettings(page);
        await openCourier(page);
        await expect(
          page.getByRole('switch', { name: t.shipping.enable, exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('textbox', { name: t.businessMenu.reservationDays }),
        ).toHaveCount(0);
      });
    });
  }
}

test('reception can retry orders and a double press sends one action', async ({ page }) => {
  const t = DICTIONARIES.pl;
  const o = t.businessMenu.orders;
  await installAuditSession(page, 'staff', { frontDesk: true });
  let fail = true;
  let writes = 0;
  await page.route('**/shop/reservations?status=open', (route) => {
    if (fail) return route.abort();
    return route.fulfill({
      json: {
        currency: 'PLN',
        openCount: writes ? 0 : 1,
        orders: writes
          ? []
          : [
              {
                id: 'item',
                appointmentId: 'visit',
                name: 'Szampon',
                clientName: 'Anna',
                staffName: 'Ola',
                visitDate: '2026-12-03',
                visitTime: '09:00',
                status: 'reserved',
                quantity: 1,
                totalGrosze: 2500,
                canHandOver: true,
                canCancel: false,
              },
            ],
      },
    });
  });
  await page.route('**/appointments/visit/reservations/item/hand-over', (route) => {
    writes++;
    return route.fulfill({ json: { reservations: [] } });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await expect(
    page.getByRole('button', { name: t.businessMenu.shopSettings, exact: true }),
  ).toHaveCount(0);
  await page.getByRole('tab', { name: o.title, exact: true }).click();
  const banner = page.getByTestId('offline-banner');
  await expect(banner.getByRole('alert')).toHaveText(t.offline.title);
  fail = false;
  await banner.getByRole('button', { name: t.offline.retry, exact: true }).click();
  await page.getByRole('group').getByRole('button', { name: o.handOver }).click();
  expect(writes).toBe(0);
  await page.getByRole('button', { name: o.confirmHand, exact: true }).evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expect(page.getByText(o.emptyOpen)).toBeVisible();
  expect(writes).toBe(1);
});

test('owner can correct a field and retry saving the draft after network and version errors', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const m = t.shipping;
  await installAuditSession(page, 'owner');
  let version = 1;
  const attempts: unknown[] = [];
  await page.route('**' + auditBase, (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { shopFulfillment: ['pickup_at_salon', 'shipping'], version } });
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) return route.abort();
    if (attempts.length === 2) {
      version++;
      return route.fulfill({ status: 409, json: { message: 'conflict' } });
    }
    return route.fulfill({ json: { shippingPriceGrosze: 2800, version: 3 } });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await openShopSettings(page);
  await openCourier(page);
  await expect(page.getByRole('button', { name: m.title, exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  const field = page.getByRole('textbox', { name: m.price });
  const save = page.getByRole('button', { name: m.save, exact: true });
  await field.fill('-1');
  await save.click();
  await expect(field).toHaveAccessibleDescription('! ' + m.invalidAmount);
  expect(attempts).toEqual([]);
  await field.fill('28');
  await save.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(t.offline.title);
  await expect(field).toHaveAccessibleDescription('');
  await expect(field).toHaveValue('28');
  const refresh = page.waitForResponse(
    (r) => r.url().endsWith(auditBase) && r.request().method() === 'GET',
  );
  await save.click();
  await refresh;
  await expect(page.getByText('! ' + t.error.generic, { exact: true })).toBeVisible();
  await expect(field).toHaveValue('28');
  await save.click();
  await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
  expect(attempts).toEqual(
    [1, 1, 2].map((version) => ({
      version,
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 2800,
      freeShippingFromGrosze: null,
      shippingNote: null,
    })),
  );
});
