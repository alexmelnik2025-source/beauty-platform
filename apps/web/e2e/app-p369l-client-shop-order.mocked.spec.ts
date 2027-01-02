import { expect, test, type Request } from '@playwright/test';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { basketWords } from '../../mobile-client/src/locales/basketWords';
import { pl } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { enlargeText } from './app-audit-client-fixture';
import {
  cartSlot,
  chooseCartSlot,
  mockCartSchedule,
  mockClientMarket,
  recentMarketSalons,
  salonStock,
} from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 750 }, isMobile: true, hasTouch: true });

for (const delivery of ['Odbiór w punkcie', 'Kurier']) {
  test(
    delivery + ': recover from a sellout and a dropped order, then refresh the ticket at 130%',
    async ({ page }) => {
      const courier = delivery === 'Kurier';
      const salon = { slug: 'studio', name: 'Studio L', city: 'Warszawa', addressLine: 'Prosta 1' };
      const person = {
        email: 'jan@example.test',
        locale: 'pl',
        name: 'Jan Nowak',
        phone: '+48600100200',
      };
      const cream = {
        id: 'cream',
        name: 'Krem',
        priceGrosze: 2500,
        available: true,
        category: 'hair_care',
      };
      const serum = { ...cream, id: 'serum', name: 'Serum', priceGrosze: 3500 };
      const address = { street: 'Polna 2', postalCode: '00-001', city: 'Warszawa', country: 'PL' };
      const ticket = {
        id: 'abcd3691',
        salonName: salon.name,
        salonSlug: salon.slug,
        status: 'new',
        currency: 'PLN',
        items: [{ productId: serum.id, name: serum.name, quantity: 1, unitPriceGrosze: 3500 }],
        totalGrosze: courier ? 5000 : 3500,
        ...(courier
          ? { ...address, shippingGrosze: 1500 }
          : { pickupAt: cartSlot.pickupAt, pickupTimezone: 'Europe/Warsaw' }),
      };
      const writes: Request[] = [];
      let placed = false;
      let historyStatus = 200;
      await recentMarketSalons(page, salon);
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'p369l'));
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      await mockClientMarket(page, 'p369l');
      await mockCartSchedule(page, salon.slug);
      for (const path of ['me', 'me/contact'])
        await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: person }));
      for (const path of ['favorites', 'appointments?*', 'waitlist'])
        await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
      await page.route('**/v1/public/locations/studio', (r) => r.fulfill({ json: salon }));
      await page.route('**/v1/public/locations/studio/products*', (r) =>
        r.fulfill({
          json: {
            ...salonStock([cream, serum]),
            fulfillment: ['pickup_at_salon', 'shipping'],
            shippingPriceGrosze: 1500,
          },
        }),
      );
      await page.route('**/v1/client/shop/orders', (r) =>
        r.fulfill({
          status: historyStatus,
          json:
            historyStatus === 200
              ? { orders: placed ? [ticket] : [] }
              : { error: { code: historyStatus === 401 ? 'UNAUTHORIZED' : 'INTERNAL_ERROR' } },
        }),
      );
      await page.route('**/v1/client/locations/studio/shop/*', (r) => {
        writes.push(r.request());
        if (writes.length === 1) {
          cream.available = false;
          return r.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
        }
        if (writes.length === 2) return r.abort('connectionreset');
        placed = true;
        return r.fulfill({ status: 201, json: ticket });
      });

      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByRole('tab', { name: 'Market', exact: true }).click();
      await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }));
      for (const item of [cream, serum])
        await button('Dodaj do koszyka: ' + item.name + ', Studio L').click();
      await button('Koszyk, 2').click();
      const sheet = page.getByRole('dialog');
      await button('Kurier').click();
      if (courier) {
        await sheet.getByLabel(pl.shipping.street, { exact: true }).fill(address.street);
        await sheet.getByLabel(pl.shipping.postalCode, { exact: true }).fill(address.postalCode);
        await sheet.getByLabel(pl.shipping.city, { exact: true }).fill(address.city);
      } else {
        await button(delivery).click();
        await chooseCartSlot(page);
      }
      const total = sheet.getByText(/^Do zapłaty (w salonie|przy odbiorze)$/).locator('..');
      await expect(total).toContainText(courier ? '75 zł' : '60 zł');
      const submit = button(basketParts.pl.order);
      await expect(submit).toBeInViewport({ ratio: 1 });
      await submit.dblclick();
      await expect(sheet.getByRole('alert')).toContainText(pl.shop.soldOut);
      // A multi-item conflict doesn't identify the missing line. The next stock check does.
      await submit.click();
      await expect(sheet.getByText(basketWords.pl.soldOut)).toBeVisible();
      await expect(submit).toBeDisabled();
      expect(writes).toHaveLength(1);
      await button('Usuń z koszyka: Krem, Studio L').click();
      await expect(total).toContainText(courier ? '50 zł' : '35 zł');
      await submit.click();
      await expect(sheet.getByRole('alert')).toContainText(pl.error.network);
      await (courier ? button(pl.retry) : submit).click();
      await expect(sheet.getByRole('status')).toContainText(
        courier ? pl.shipping.done : cartSlot.time,
      );
      await button('Zamknij koszyk').click();
      await expect(button('Koszyk')).toBeVisible();

      await button(visitCopy.pl.ordersTab + ' (1)').click();
      const row = page.getByRole('button', { name: /^Studio L, / });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(courier ? '50 zł' : '35 zł');
      historyStatus = 500;
      await button(pl.visits.refresh).click();
      await expect(page.getByRole('alert')).toContainText(pl.error.generic);
      await expect(row).toBeVisible();
      historyStatus = 401;
      await button(pl.retry).click();
      await expect(page.getByRole('alert')).toContainText(pl.book.signInButton);
      historyStatus = 200;
      ticket.status = 'accepted';
      await button(pl.retry).click();
      await expect(button(pl.visits.refresh)).toBeEnabled();
      await expect(row).toContainText(courier ? pl.shipping.accepted : orderWords.pl.ready);
      await row.click();
      await expect(page.getByText('Serum × 1', { exact: true })).toBeVisible();
      await expect(page.getByText(/Krem/)).toHaveCount(0);
      await expect(page.getByText(courier ? address.street : /10:15/)).toBeVisible();

      expect(writes).toHaveLength(3);
      const details = courier
        ? { ...address, name: person.name, phone: person.phone, expectedShippingGrosze: 1500 }
        : { pickupAt: cartSlot.pickupAt };
      const line = (product: typeof serum) => ({
        productId: product.id,
        quantity: 1,
        ...(courier && { expectedPriceGrosze: product.priceGrosze }),
      });
      const items = [line(serum)];
      const order = { locale: 'pl', ...details, items };
      expect(writes.map((r) => r.postDataJSON())).toEqual([
        { ...order, items: [line(cream), ...items] },
        order,
        order,
      ]);
      for (const request of writes) {
        expect(request.method()).toBe('POST');
        expect(new URL(request.url()).pathname).toBe(
          '/v1/client/locations/studio/shop/' + (courier ? 'orders' : 'pickups'),
        );
      }
      const keys = writes.map((r) => r.headers()['idempotency-key']);
      for (const key of keys) expect(key).toBeTruthy();
      expect(keys[1]).not.toBe(keys[0]);
      expect(keys[2]).toBe(keys[1]);
    },
  );
}
