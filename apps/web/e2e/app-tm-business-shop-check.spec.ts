import { saleSheet } from './sale-sheet';
import { openImport, backToSettings } from './product-import';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { visitCheckout } from './visit-checkout';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { backInShop, openCourier, openShopSettings } from './shop-screens';

const url = useAuditPreview();
const base = '**' + auditBase;
async function doublePress(button: Locator) {
  await button.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}
async function layout(page: Page, panel = page.getByRole('tabpanel')) {
  await expectAuditTextFits(panel);
  const small = await panel
    .locator(':is([role=button],[role=tab],[role=switch],input,textarea):visible')
    .evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const { width, height, left, right } = node.getBoundingClientRect();
        return width < 44 || height < 44 || left < -0.5 || right > innerWidth + 0.5
          ? [{ label: node.getAttribute('aria-label'), width, height, left, right }]
          : [];
      }),
    );
  expect(small).toEqual([]);
}
for (const locale of LOCALES)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale];
    test.describe('TM ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      test('sale retry and barcode validation at 130%', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const date = '2026-12-03';
        await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
        const visit = {
          id: 'visit',
          version: 1,
          date,
          time: '12:00',
          start: date + 'T11:00:00Z',
          end: date + 'T11:30:00Z',
          status: 'completed',
          durationMinutes: 30,
          service: { id: 'svc', name: 'Cut' },
          staff: { id: 'staff', displayName: 'Anna' },
          customer: { id: 'client', name: 'Ewa' },
          priceGrosze: 5000,
          tipGrosze: 0,
          paidAt: null,
        };
        const path = base + '/appointments/visit';
        const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
        await reply(base + '/calendar?*', {
          from: date,
          location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
          staff: [],
          appointments: [visit],
        });
        await reply(path, visit);
        await reply(path + '/reservations', { reservations: [], toHandGrosze: 0 });
        await reply(path + '/products', { sales: [], totalGrosze: 0 });
        // The visit reads the sales first, then the checkout does.
        await page.route(path + '/products', (r) => r.fulfill({ status: 503, json: {} }), {
          times: 2,
        });
        await reply(base + '/products', {
          products: [
            {
              id: 'p',
              name: 'Professional Hydrating Conditioner',
              active: true,
              priceGrosze: 2500,
              stockQuantity: 0,
              barcode: 'TM-12345',
            },
          ],
          sold30Days: [],
        });
        await page.goto(url());
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await page.getByRole('button', { name: /Ewa · Cut/ }).click();
        await visitCheckout(page, locale).openProducts();
        const sales = page.getByTestId('visit-products');
        await expect(sales.getByRole('alert')).toHaveText(t.error.generic);
        await doublePress(sales.getByRole('button', { name: t.retry + ': ' + t.products.sold }));
        const picker = saleSheet(page, locale);
        await picker.open.click();
        await picker.search.fill('TM-12345');
        await picker.search.press('Enter');
        await expect(picker.sheet.getByRole('alert')).toHaveText(t.products.outOfStock);
        await layout(page, picker.sheet);
        await picker.close.click();
        await layout(page, sales);
      });
      for (const role of ['owner', 'manager', 'staff'] as const)
        test(role + ' shop access and layout at 130%', async ({ page }) => {
          await installAuditSession(page, role);
          const tab = (name: string) => page.getByRole('tab', { name, exact: true });
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const name = 'Professional Hydrating Conditioner';
          let products = 0;
          await page.route(base + '/products', (route) => {
            products++;
            if (role === 'owner' && products === 1) return route.abort('failed');
            return route.fulfill({
              json: {
                products:
                  role === 'manager'
                    ? []
                    : [
                        {
                          id: 'p',
                          name,
                          active: true,
                          stockQuantity: 3,
                          priceGrosze: 2500,
                          supplier: null,
                          barcode: null,
                          inSalonShop: false,
                          inMarketplace: false,
                          catalogProductId: null,
                        },
                      ],
                reserved:
                  role === 'owner' && products === 2 ? [{ productId: 'p', quantity: 1 }] : [],
                sold30Days: [],
              },
            });
          });
          await page.route(base + '/shop/catalog?*', (route) =>
            route.fulfill({ json: { products: [] } }),
          );
          const integration = base + '/shop/integrations/base';
          let syncs = 0;
          await page.route(integration, (route) =>
            route.fulfill({
              json: {
                connected: true,
                tokenReadable: true,
                inventoryId: '1',
                tokenHint: '1234',
                importedProducts: 0,
                syncEveryMinutes: 60,
                lastSyncAt: new Date().toISOString(),
              },
            }),
          );
          await page.route(integration + '/sync', (route) => {
            syncs++;
            return route.fulfill({ json: { checked: 1, changed: 1, missing: 0, errorCode: null } });
          });
          let location = {
            version: 1,
            shopFulfillment:
              role === 'manager' ? ['pickup_at_salon', 'shipping'] : ['pickup_at_salon'],
            shopReservationDays: 7,
          };
          const writes: unknown[] = [];
          await page.route(base, (route) => {
            if (route.request().method() === 'PATCH') {
              const body = route.request().postDataJSON();
              writes.push(body);
              if (writes.length === 1 && role === 'manager') return route.abort('failed');
              if (writes.length === 1)
                return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } });
              location = { ...location, ...body, version: 2 };
              if (role === 'owner')
                return route.fulfill({ json: { version: 2, shippingPriceGrosze: 1250 } });
            }
            return route.fulfill({ json: location });
          });
          if (role === 'owner') {
            await page.route(base + '/shop/reservations?status=open', (route) =>
              route.fulfill({ json: { currency: 'PLN', orders: [], openCount: 0 } }),
            );
            await page.route(base + '/shop/orders', (route) =>
              route.fulfill({
                json: {
                  orders: [
                    {
                      id: 'order',
                      name: 'Anna',
                      items: [{ productId: 'p', name, quantity: 1 }],
                      status: 'accepted',
                      currency: 'PLN',
                      totalGrosze: 2500,
                      street: 'Aleja Niepodległości 123',
                      city: 'Warszawa',
                    },
                  ],
                },
              }),
            );
          }
          await page.goto(url());
          const sample = page.getByTestId('calendar-date').getByText(t.day.today);
          await expect(sample).toBeVisible();
          const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const normal = await size();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await size()).toBeCloseTo(normal * 1.3, 1);
          if (role === 'staff') {
            await tab(t.navigation.more).click();
            await expect(tab(t.shop.open)).toHaveCount(0);
            await expect(button(t.businessMenu.shopSettings)).toHaveCount(0);
            expect(products).toBe(0);
            return;
          }
          await tab(t.shop.open).click();
          if (role === 'owner') {
            await expect(page.getByRole('alert')).toHaveText(t.offline.title);
            await doublePress(button(t.offline.retry));
            const pickup = page.getByRole('button', {
              name: simpleShopWords[locale].hand,
            });
            await expectAuditTextFits(pickup);
            expect(products).toBe(2);
            await pickup.click();
            await page
              .getByRole('group', { name: 'Anna · ' + t.shipping.title })
              .getByRole('button')
              .click();
            const order = page.getByTestId('order-sheet');
            await order.getByRole('button', { name: t.shipping.ship, exact: true }).click();
            await order.getByRole('button', { name: t.shipping.ship, exact: true }).click();
            await expect(
              order.getByRole('textbox', { name: t.shipping.tracking }),
            ).toHaveAccessibleDescription('! ' + t.shipping.missingTracking);
            await layout(page);
            await order.getByRole('button', { name: t.shipping.back }).first().click();
            await button(t.shop.back).click();
            await button(name).click();
            await button(t.navigation.more).click();
            await button(t.shop.pick).click();
            await expect(page.getByText(t.shop.nothingFound)).toBeVisible();
            await expect(page.getByRole('textbox', { name: t.shop.search })).toBeVisible();
            await layout(page);
            await button(t.shop.back).click();
          } else {
            await expect(page.getByText(t.products.empty)).toBeVisible();
            await expect(button(t.products.add)).toHaveCount(1);
          }
          await layout(page);
          await page.route(base, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
          await openShopSettings(page);
          await expect(page.getByRole('alert')).toHaveText(t.error.generic);
          await doublePress(button(t.retry));
          await openCourier(page);
          const toggle = page.getByRole('switch', { name: t.shipping.enable });
          await expect(toggle).toBeChecked({ checked: role === 'manager' });
          await expect(page.getByText(t.businessMenu.reservationDays)).toHaveCount(0);
          await openImport(page, locale);
          const card = page.getByRole('group', { name: t.shop.base.title });
          await expect(card).toContainText('1234');
          await expect(card).not.toContainText(': 0');
          await button(t.navigation.more + ': ' + t.shop.base.title).click();
          await layout(page);
          await doublePress(button(t.shop.base.syncNow));
          await expect(card.getByRole('status')).toBeVisible();
          expect(syncs).toBe(1);
          await backToSettings(page, locale);
          await toggle.click();
          const price = page.getByRole('textbox', { name: t.shipping.price });
          if (role === 'owner') await price.fill('12,50');
          await doublePress(button(t.shipping.save));
          await expect(toggle).toBeChecked({ checked: role === 'manager' });
          await expect(toggle).toHaveAccessibleName(
            t.shipping.enable + '. ' + (role === 'owner' ? t.error.generic : t.offline.title),
          );
          await expect(page.getByRole('alert')).toHaveCount(1);
          await layout(page);
          expect(writes).toHaveLength(1);
          if (role === 'owner') await expect(price).toHaveValue('12,50');
          await doublePress(
            button(t.shipping.save + ' · ' + (role === 'owner' ? t.visit.yes : t.visit.no)),
          );
          await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
          await expect(toggle).toBeChecked({ checked: role === 'owner' });
          if (role === 'owner') await expect(price).toHaveValue('12,50');
          expect(writes).toHaveLength(2);
          expect(writes[1]).toEqual(writes[0]);
          expect(writes[0]).not.toHaveProperty('shopReservationDays');
          if (role === 'owner') expect(writes[0]).toHaveProperty('shippingPriceGrosze', 1250);
          expect(location.shopFulfillment.includes('shipping')).toBe(role === 'owner');
          await backInShop(page);
          await openShopSettings(page);
          await openCourier(page);
          await expect(toggle).toBeChecked({ checked: role === 'owner' });
        });
    });
  }
