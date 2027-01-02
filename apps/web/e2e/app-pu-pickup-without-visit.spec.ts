import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { expect, test, type Locator } from '@playwright/test';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { openClientTab } from './client-tabs';
import { recentMarketSalons, salonStock } from './market-fixture';
import { openBusinessMenu, serveApp } from './mobile-app';
import { ordersHeading } from './shop-screens';

async function enlargeText(sample: Locator, width: number) {
  await expect(sample).toBeVisible();
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await sample.page().addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(before * 1.3, 1);
  expect(await sample.page().evaluate(() => innerWidth)).toBe(width);
}

for (const width of [320, 390]) {
  test.describe('Pickup at ' + width + 'px', () => {
    test.use({ viewport: { width, height: 820 }, locale: 'pl-PL', isMobile: true });
    test('cart to pickup time, both order lists and calendar at 130% without any visit', async ({
      page,
      context,
    }) => {
      const client = await serveApp('mobile-client');
      const business = await serveApp('mobile-business');
      const date = '2027-01-12';
      const pickupAt = date + 'T09:15:00.000Z';
      const timezone = 'Europe/Warsaw';
      const salon = { slug: 'studio-dr', name: 'Studio DR' };
      const product = {
        id: 'mask',
        name: 'Maska PU',
        priceGrosze: 3500,
        category: 'hair_care',
        available: true,
      };
      const orders: { id: string; status: string; pickupAt: string }[] = [];
      try {
        const twoSalons = width === 390;
        await recentMarketSalons(
          page,
          salon,
          ...(twoSalons ? [{ slug: 'second', name: 'Salon B' }] : []),
        );
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'pu'));
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        await page.route('**/v1/public/locations/second/products', (r) =>
          r.fulfill({ json: salonStock([{ ...product, id: 'oil', name: 'Olej PU' }]) }),
        );
        await page.route('**/v1/client/me', (r) =>
          r.fulfill({ json: { email: 'anna@example.org', locale: 'pl' } }),
        );
        await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
        await page.route('**/v1/client/appointments?*', (r) => r.fulfill({ json: { items: [] } }));
        await page.route('**/v1/public/locations/studio-dr/products', (r) =>
          r.fulfill({ json: salonStock([product]) }),
        );
        await page.route('**/v1/public/locations/studio-dr/shop/pickups', (r) =>
          r.fulfill({
            json: {
              timezone,
              days: [
                {
                  date,
                  slots: [
                    { time: '10:00', pickupAt: date + 'T09:00:00.000Z' },
                    { time: '10:15', pickupAt },
                  ],
                },
              ],
            },
          }),
        );
        await page.route('**/v1/client/locations/studio-dr/shop/pickups', (r) => {
          const request = r.request();
          expect(request.method()).toBe('POST');
          expect(request.headers()['idempotency-key']).toBeTruthy();
          expect(request.postDataJSON()).toEqual({
            pickupAt,
            locale: 'pl',
            items: [{ productId: product.id, quantity: 1 }],
          });
          const order = {
            id: 'abc12345',
            name: 'Anna',
            status: 'new',
            pickupAt: request.postDataJSON().pickupAt,
            pickupTimezone: timezone,
            salonName: salon.name,
            salonSlug: salon.slug,
            salonAddress: 'Polna 2, Warszawa',
            items: [
              {
                productId: product.id,
                name: product.name,
                quantity: 1,
                unitPriceGrosze: 3500,
                brand: 'Pu Brand',
              },
            ],
            currency: 'PLN',
            totalGrosze: 3500,
            paymentMethod: 'at_salon',
          };
          orders.push(order);
          return r.fulfill({ status: 201, json: order });
        });
        await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders } }));
        await page.route('**/v1/client/shop/pickups/*', (r) => {
          expect(r.request().method()).toBe('PATCH');
          expect(r.request().headers().authorization).toBe('Bearer pu');
          const body = r.request().postDataJSON();
          const order = orders.find((o) =>
            r
              .request()
              .url()
              .endsWith('/' + o.id),
          )!;
          if (order.id === 'abc12345') {
            expect(body).toEqual({ pickupAt: date + 'T09:00:00.000Z' });
            order.pickupAt = body.pickupAt;
          } else {
            expect(body).toEqual({ status: 'cancelled' });
            order.status = 'cancelled';
          }
          return r.fulfill({ json: order });
        });
        await page.goto(client.url);
        await openClientTab(page, 'market');
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }), width);
        await button('Dodaj do koszyka: Maska PU, Studio DR').click();
        if (twoSalons) await button('Dodaj do koszyka: Olej PU, Salon B').click();
        await button(twoSalons ? 'Koszyk, 2' : 'Koszyk, 1').click();
        if (twoSalons)
          await expect(page.getByRole('heading', { name: 'Salon B', exact: true })).toBeVisible();
        const seller = page
          .getByRole('dialog')
          .getByRole('heading', { name: 'Studio DR', exact: true })
          .locator('../../..');
        await seller.getByRole('button', { name: basketParts.pl.when }).click();
        await expect(
          page.getByText(
            /Zapisz się i odbierz|Umów wizytę i odbierz|wymaga rezerwacji wizyty|potrzebna jest wizyta/,
          ),
        ).toHaveCount(0);
        await page.getByRole('button', { name: /12 sty/ }).click();
        await expect(button('10:00')).toBeVisible();
        await button('10:15').click();
        const submit = (twoSalons ? seller : page).getByRole('button', {
          name: basketParts.pl.order,
          exact: true,
        });
        await expectAuditTextFits(submit);
        await submit.click();
        await expectAuditTextFits(
          page.getByText('Odbiór 12 stycznia ok. 10:15 (±15 min) · płatność na miejscu', {
            exact: true,
          }),
        );
        expect(orders).toHaveLength(1);
        await expectAuditTextFits(page.getByText('ABC1 2345', { exact: true }));
        await expect(page.getByRole('img', { name: 'Pokaż kod w salonie ABC12345' })).toBeVisible();
        await button('Koszyk').click();
        if (twoSalons) {
          await expect(button('Usuń z koszyka: Olej PU, Salon B')).toBeVisible();
          await expect(button('Usuń z koszyka: Maska PU, Studio DR')).toHaveCount(0);
        } else await expect(page.getByText('Koszyk jest pusty')).toBeVisible();
        await button('Zamknij koszyk').click();
        await openClientTab(page, 'visits');
        await page.getByRole('tab', { name: 'Zamówienia', exact: true }).click();
        // The card shows the photo and the code; the product's name is inside the order.
        const waiting = page.getByRole('button', {
          name: /Maska PU × 1, Kod zamówienia ABC1 ?2345/,
        });
        await expectAuditTextFits(waiting.getByText(/^ABC1 ?2345$/));
        await expect(page.getByText('Maska PU × 1')).toHaveCount(0);
        await waiting.click();
        await expectAuditTextFits(page.getByText('Maska PU × 1'));
        await button('Zamówienia').click();
        await expect(waiting).toBeVisible();

        const desk = await context.newPage();
        await desk.clock.setFixedTime(new Date(date + 'T08:00:00+01:00'));
        await installAuditSession(desk, 'owner');
        await desk.route('**' + auditBase + '/calendar?*', (r) =>
          r.fulfill({
            json: {
              from: date,
              to: date,
              location: { timezone, slotStepMinutes: 15 },
              staff: [
                {
                  id: 'ola',
                  displayName: 'Ola',
                  days: [{ date, intervals: [{ start: '09:00', end: '14:00' }] }],
                },
              ],
              appointments: [],
              blocks: [],
              timeOff: [],
              pickupTimes: orders.map((o) => o.pickupAt),
            },
          }),
        );
        await desk.route('**' + auditBase + '/shop/orders', (r) => r.fulfill({ json: { orders } }));
        await desk.route('**' + auditBase + '/shop/reservations?*', (r) =>
          r.fulfill({ json: { orders: [], currency: 'PLN' } }),
        );
        await desk.route('**' + auditBase + '/shop/orders/abc12345/status', (r) => {
          const next = orders[0]!.status === 'new' ? 'accepted' : 'delivered';
          expect(r.request().postDataJSON()).toEqual(
            next === 'delivered' ? { status: next, pickupPaymentMethod: 'cash' } : { status: next },
          );
          orders[0]!.status = next;
          return r.fulfill({ json: orders[0] });
        });
        await desk.goto(business.url);
        const marker = desk.getByText('Odbiór ~10:15', { exact: true });
        await enlargeText(marker, width);
        await expectAuditTextFits(marker);
        await openBusinessMenu(desk, 'Zamówienia');
        await expect(ordersHeading(desk)).toHaveText('Wydaj · 1');
        await expectAuditTextFits(desk.getByText('Maska PU', { exact: true }));
        await expectAuditTextFits(desk.getByText(/10:15 · /));
        const card = desk
          .getByRole('group', { name: 'Anna · #ABC12345' })
          .getByRole('button', { name: /Maska PU/ });
        await card.click();
        await expectAuditTextFits(desk.getByText(/10:15 .*±15 min/));
        await desk.getByRole('button', { name: 'Gotowe do odbioru' }).click();
        await card.click();
        await expect(
          desk.getByRole('status').filter({ hasText: 'Gotowe do odbioru' }),
        ).toBeVisible();
        expect(orders[0]!.status).toBe('accepted');
        await desk.getByTestId('order-sheet').getByRole('button', { name: 'Wróć' }).click();
        await openClientTab(page, 'market');
        const tab = (n: number) =>
          page.getByRole('tab', { name: 'Zamówienia (' + n + ')', exact: true });
        const entry = button('Zamówienia (1)');
        await expectAuditTextFits(entry);
        await entry.click();
        await expectAuditTextFits(tab(1));
        await expectAuditTextFits(page.getByText('Aktywne', { exact: true }));
        const ready = page.getByRole('button', { name: /Studio DR.*Gotowe do odbioru/ });
        await expectAuditTextFits(ready);
        await ready.click();
        await expectAuditTextFits(page.getByText('Polna 2, Warszawa'));
        await expect(button('Trasa')).toBeVisible();
        const products = page.getByRole('button', { name: /1 produkt .*35/ });
        await expect(page.getByText('Pu Brand')).toHaveCount(0);
        await products.click();
        await expect(page.getByText('Pu Brand')).toBeVisible();
        await expectAuditTextFits(page.getByText(/Do zapłaty w salonie .*35/));
        await button('Zmień godzinę').click();
        await page.getByRole('button', { name: /12 sty/ }).click();
        await button('10:00').click();
        await button('Zapisz').click();
        await expect(page.getByText(/12.*10:00/)).toBeVisible();
        expect(orders[0]!.pickupAt).toBe(date + 'T09:00:00.000Z');
        const field = desk.getByRole('textbox', { name: 'Imię lub kod zamówienia' });
        await field.fill('FFFFFFFF');
        await expect(desk.getByText(/Nie znaleziono zamówienia/)).toBeVisible();
        await expect(desk.getByText('Maska PU', { exact: true })).toHaveCount(0);
        await field.fill('ABC1 2345');
        await expect(desk.getByText('Maska PU', { exact: true })).toBeVisible();
        await card.click();
        await expect(desk.getByTestId('order-sheet')).toContainText('Płatność w salonie');
        const hand = desk.getByRole('button', { name: 'Gotowe, wydano' });
        await expectAuditTextFits(hand);
        await desk.getByRole('radio', { name: 'Gotówka', exact: true }).click();
        await hand.click();
        await expect(hand).toHaveCount(0);
        expect(orders[0]!.status).toBe('delivered');
        await button('Odśwież').click();
        await expect(button('Zmień godzinę')).toHaveCount(0);
        await expect(button('Anuluj')).toHaveCount(0);
        await button('‹ Zamówienia').click();
        await expect(tab(0)).toBeVisible();
        await expect(page.getByText('Zakończone', { exact: true })).toBeVisible();
        await expect(
          page.getByText('Odebrane', { exact: true }).filter({ visible: true }),
        ).toHaveCount(1);
        orders.push({ ...orders[0]!, id: 'd50a9402', status: 'new' });
        await button('Odśwież').click();
        await expect(tab(1)).toBeVisible();
        await page.getByRole('button', { name: /Studio DR.*Przygotowujemy/ }).click();
        await button('Anuluj').click();
        expect(orders[1]!.status).toBe('new');
        await button('Tak, anuluj').click();
        await expect(
          page.getByText('Anulowane', { exact: true }).filter({ visible: true }),
        ).toHaveCount(1);
        await expect(page.getByText(/^D50A ?9402$/).filter({ visible: true })).toHaveCount(0);
        await expect(page.getByText('Gotowe do odbioru').filter({ visible: true })).toHaveCount(0);
        expect(orders[1]!.status).toBe('cancelled');
      } finally {
        client.server.close();
        business.server.close();
      }
    });
  });
}
