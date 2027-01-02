import { checkoutCopy } from '@beauty/api-client/checkout';
import { expect, test } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { DICTIONARIES as clientWords } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { bookingDoneWords } from '../../mobile-client/src/screens/booking/bookingDoneWords';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { visitProductsWords } from '../../mobile-client/src/screens/visitProductsWords';
import { buyWords } from '../../mobile-client/src/screens/voucher/buyWords';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { mockBookingAccount } from './booking-account';
import { bookVisit, product } from './booking-done-fixture';
import { openClientTab, putAside } from './client-tabs';
import { recentMarketSalons, salonStock, mockCartSchedule } from './market-fixture';
import { serveApp } from './mobile-app';
import { button, date, twice } from './n122-doubletap';

export function clientScenarios(locale: 'pl' | 'de') {
  test('client holds, books, moves and cancels one visit', async ({ page }) => {
    const app = await serveApp('mobile-client');
    try {
      const { button, t, server, free, changes } = await bookVisit(page, app.url, {
        locale,
        choose: 1,
        submit: async (control, step) => {
          await twice(
            control,
            step === 'hold' ? '**/studio-nz/holds' : '**/client/holds/nz/confirm',
          );
        },
      });
      await button(bookingDoneWords[locale].change).click();
      const picker = page.getByTestId('visit-product-picker');
      const productButton = (name: string) =>
        picker.getByRole('button', { name: name + ': ' + product.name, exact: true });
      const path = '**/client/appointments/visit/products';
      await twice(productButton(t.visitProducts.reserve), path);
      await expect(picker.getByText('2', { exact: true })).toBeVisible();
      await twice(productButton(cartText[locale].decrease), path + '/*', 'DELETE');
      await expect(picker.getByText('1', { exact: true })).toBeVisible();
      expect(server.reservations).toHaveLength(1);
      await picker.getByRole('button', { name: visitProductsWords[locale].done }).click();
      await button(t.visit.move).click();
      await button(free.time).click();
      await twice(button(t.visit.moveYes), '**/client/appointments/visit/reschedule');
      await expect(page.getByText(t.visit.moved)).toBeVisible();
      await button(t.visit.cancel).click();
      await twice(button(t.visit.cancelYes), '**/client/appointments/visit/cancel');
      await expect(page.getByRole('heading', { name: t.visit.cancelled })).toBeVisible();
      expect(changes()).toHaveLength(2);
      expect([server.moves, server.cancels]).toEqual([1, 1]);
    } finally {
      app.server.close();
    }
  });

  test('client orders a product', async ({ page }) => {
    const app = await serveApp('mobile-client');
    try {
      const salon = {
        slug: 'one',
        name: 'Studio',
        city: 'Warszawa',
        addressLine: 'Prosta 1',
      };
      const contact = {
        email: 'anna@example.test',
        name: 'Anna Nowak',
        phone: '+48500100200',
      };
      const order = {
        ...contact,
        id: 'old',
        street: 'Miła 8',
        postalCode: '00-001',
        city: 'Warszawa',
        createdAt: '2026-12-01T10:00:00Z',
        status: 'delivered',
        paymentMethod: 'cod',
        currency: 'PLN',
        totalGrosze: 5500,
        items: [],
      };
      await recentMarketSalons(page, salon);
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'one'));
      const reply = (path: string, json: unknown) =>
        page.route('**/v1/' + path, (r) => r.fulfill({ json }));
      await reply('client/me', { email: contact.email, locale });
      await reply('client/me/contact', contact);
      await reply('client/shop/orders', { orders: [order] });
      for (const path of ['favorites', 'waitlist', 'appointments?*'])
        await reply('client/' + path, { items: [] });
      await reply('public/locations/one/products*', {
        ...salonStock([
          {
            id: 'oil',
            name: 'Olejek',
            category: 'beard',
            available: true,
            priceGrosze: 4000,
          },
        ]),
        fulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1500,
        freeShippingFromGrosze: 20000,
      });
      await mockCartSchedule(page, salon.slug);
      const path = 'client/locations/one/shop/orders';
      await reply(path, { ...order, id: 'new', status: 'new' });
      await page.goto(app.url);
      await openClientTab(page, 'market');
      await button(page, marketText[locale].add + ': Olejek, Studio').click();
      await button(page, marketText[locale].cart + ', 1').click();
      await button(page, marketWords[locale].courier).click();
      const write = await twice(button(page, basketParts[locale].order), '**/v1/' + path);
      expect(write.postDataJSON()).toMatchObject({
        street: order.street,
        phone: contact.phone,
      });
      await expect(page.getByRole('dialog').getByRole('status')).toContainText(
        clientWords[locale].shipping.done,
      );
    } finally {
      app.server.close();
    }
  });

  test('order and cancel a gift voucher', async ({ page }) => {
    const app = await serveApp('mobile-client');
    try {
      const w = buyWords[locale];
      const salon = {
        name: 'Studio Test',
        slug: 'studio',
        city: 'Warszawa',
        currency: 'PLN',
        rating: 4.9,
        visited: true,
        offer: {
          presetsGrosze: [10000, 20000],
          minGrosze: 5000,
          maxGrosze: 200000,
          validMonths: 12,
        },
      };
      const order = {
        id: 'o1',
        salonName: salon.name,
        number: 4821,
        amountGrosze: 25000,
        currency: 'PLN',
        gift: null,
        status: 'waiting',
        createdDate: date,
        expiresDate: '2027-01-10',
      };
      const orders: (typeof order)[] = [];
      const path = '**/v1/client/gift-voucher-orders';
      await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
      await mockBookingAccount(page, locale);
      await page.route('**/client/me/contact', (r) =>
        r.fulfill({ json: { email: 'adam@example.com', name: 'Adam Demo', phone: null } }),
      );
      await page.route('**/client/gift-vouchers', (r) =>
        r.fulfill({ json: { items: [], orders } }),
      );
      await page.route('**/client/gift-voucher-salons', (r) =>
        r.fulfill({ json: { items: [salon] } }),
      );
      await page.route(path, (r) => {
        orders.push(order);
        return r.fulfill({ status: 201, json: order });
      });
      await page.route(path + '/o1/cancel', (r) => {
        orders.pop();
        return r.fulfill({ json: { ...order, status: 'cancelled' } });
      });
      await page.goto(app.url);
      await openClientTab(page, 'profile');
      await page.getByRole('tab', { name: clientWords[locale].bonuses.tab, exact: true }).click();
      await page.getByRole('tab', { name: walletWords[locale].vouchers, exact: true }).click();
      await button(page, w.buy).click();
      await page.getByRole('button', { name: /^Studio Test/ }).click();
      await page.getByRole('textbox', { name: w.otherAmount }).fill('250');
      await button(page, w.next).click();
      const write = await twice(button(page, fill(w.order, { amount: '250 zł' })), path);
      expect(write.postDataJSON().amountGrosze).toBe(25000);
      await expect(page.getByRole('heading', { name: w.waiting, exact: true })).toBeVisible();
      expect(orders).toHaveLength(1);
      await button(page, w.cancel).click();
      await twice(button(page, w.cancelYes), path + '/o1/cancel');
      await expect(button(page, w.buy)).toBeVisible();
      expect(orders).toHaveLength(0);
    } finally {
      app.server.close();
    }
  });
  for (const past of [false, true]) {
    test(
      past ? 'client reserves products from a past visit' : 'client applies and releases discounts',
      async ({ page }) => {
        const app = await serveApp('mobile-client');
        try {
          const t = clientWords[locale];
          await page.clock.setFixedTime(new Date(date + (past ? 'T15:00:00Z' : 'T08:00:00Z')));
          await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'test'));
          const visit = {
            id: 'visit',
            salon: { slug: 'studio', name: 'Studio', addressLine: 'Prosta 1', city: 'Warszawa' },
            service: { id: 'cut', name: 'Classic', durationMinutes: 30, priceGrosze: 8000 },
            staff: { id: 'anna', displayName: 'Anna' },
            date,
            time: '12:00',
            start: date + 'T11:00:00Z',
            end: date + 'T11:30:00Z',
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
            status: past ? 'completed' : 'confirmed',
            canChange: !past,
            canChangeWishes: false,
            awaitingApproval: false,
            discountGrosze: 0,
            reservedBonusGrosze: 0,
            paidBonusGrosze: 0,
          };
          const coupon = {
            id: 'one',
            code: 'TEST10',
            name: 'Test 10%',
            kind: 'discount_percent',
            discountPercent: 10,
            version: 1,
            discountGrosze: 800,
          };
          const current = () => ({
            ...visit,
            coupons: visit.discountGrosze ? [coupon] : [],
            availableBonusGrosze: past || visit.reservedBonusGrosze ? 0 : 2000,
          });
          const client = '**/v1/client/';
          const path = client + 'appointments/visit';
          const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
          await reply(client + 'me', { email: 'anna@example.test', locale });
          await reply(client + 'me/summary', {
            completed: 1,
            salons: 1,
            firstVisitAt: null,
            spent: [],
          });
          await reply(client + 'waitlist', { items: [] });
          await page.route(client + 'appointments?*', (r) =>
            r.fulfill({
              json: {
                items: r
                  .request()
                  .url()
                  .endsWith(past ? 'past' : 'upcoming')
                  ? [current()]
                  : [],
              },
            }),
          );
          await page.route(path, (r) => r.fulfill({ json: current() }));
          await reply(path + '/photos', { items: [] });
          await reply(path + '/products', {
            canChange: !past,
            currency: 'PLN',
            totalGrosze: 0,
            reservations: [],
            available: [],
          });
          await reply(path + '/review', { canReview: false, review: null });
          const item = {
            id: 'cream',
            name: 'Krem',
            priceGrosze: 2500,
            available: true,
            photoId: null,
            pickupStatus: null as string | null,
            reservedForNext: false,
          };
          const used = {
            currency: 'PLN',
            products: [item],
            nextVisit: { date: '2027-01-02', time: '10:00' },
          };
          await reply(path + '/products/used', used);
          await page.route(path + '/products/pickup', (r) => {
            item.pickupStatus = 'reserved';
            return r.fulfill({ json: used });
          });
          await page.route(path + '/products/next', (r) => {
            item.reservedForNext = true;
            return r.fulfill({ json: used });
          });
          await page.route(path + '/coupons', (r) => {
            if (r.request().method() === 'GET')
              return r.fulfill({
                json: {
                  tier: null,
                  applied: current().coupons,
                  available: visit.discountGrosze
                    ? []
                    : [{ ...coupon, expiresAt: null, problem: null }],
                },
              });
            visit.discountGrosze = coupon.discountGrosze;
            return r.fulfill({ json: current() });
          });
          await page.route(path + '/coupons/one/remove', (r) => {
            visit.discountGrosze = 0;
            return r.fulfill({ json: current() });
          });
          await page.route(path + '/bonus', (r) => {
            visit.reservedBonusGrosze = r.request().postDataJSON().amountGrosze;
            return r.fulfill({ json: current() });
          });
          await page.goto(app.url);
          await openClientTab(page, 'visits');
          if (past)
            await page.getByRole('tab', { name: visitCopy[locale].pastTab, exact: true }).click();
          await page.getByRole('button', { name: /^12:00 / }).click();
          if (past) {
            const pickup = button(page, checkoutCopy[locale].order + ': ' + item.name);
            const next = button(page, t.visitProducts.saveForNext + ': ' + item.name);
            await putAside(page, item.name, locale).click();
            const first = await twice(pickup, path + '/products/pickup');
            expect(first.postDataJSON()).toEqual({ productId: item.id, quantity: 1 });
            await expect(pickup).toHaveCount(0);
            // Putting a product aside closes its ways; the other one is still open to the client.
            if (!(await next.isVisible())) await putAside(page, item.name, locale).click();
            const second = await twice(next, path + '/products/next');
            expect(second.postDataJSON()).toEqual({ productId: item.id, quantity: 1 });
            await expect(next).toHaveCount(0);
          } else {
            const offer = page.getByRole('switch', { name: new RegExp('^' + t.visit.couponUsed) });
            const bonus = page.getByRole('switch', { name: new RegExp('^' + t.bonuses.mine) });
            await twice(offer, path + '/coupons');
            await expect(offer).toBeChecked();
            for (const amount of [2000, 0]) {
              await twice(bonus, path + '/bonus', 'PUT');
              await expect(bonus).toBeChecked({ checked: amount > 0 });
              expect(visit.reservedBonusGrosze).toBe(amount);
            }
            await twice(offer, path + '/coupons/one/remove');
            await expect(offer).not.toBeChecked();
            expect(visit.discountGrosze).toBe(0);
          }
        } finally {
          app.server.close();
        }
      },
    );
  }
}
