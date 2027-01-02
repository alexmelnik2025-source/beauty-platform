import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { finishWords } from '../../mobile-business/src/screens/finishWords';
import { saleProductsWords } from '../../mobile-business/src/screens/saleProductsWords';
import { installAuditSession } from './audit-business';
import { counterSalon, NAMES } from './counter-sale-fixture';
import { visitCheckout } from './visit-checkout';
import { salonVisit, visitCalendar } from './visit-fixture';
import { base, button, date, twice } from './n122-doubletap';

export function visitScenarios(locale: 'pl' | 'de', url: () => string) {
  const t = DICTIONARIES[locale];
  test('salon creates a visit and records attendance', async ({ page }) => {
    await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
    await installAuditSession(page, 'owner');
    const visit = salonVisit(date);
    const staff = { ...visit.staff, active: true, serviceIds: ['cut'], sortOrder: 0 };
    const service = {
      ...visit.service,
      active: true,
      durationMinutes: 30,
      priceGrosze: 8000,
      staffIds: ['staff'],
      sortOrder: 0,
    };
    await page.route(base + '/staff', (r) => r.fulfill({ json: [staff] }));
    await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
    await page.route('**/org/customers?*', (r) => r.fulfill({ json: [visit.customer] }));
    await page.route(base + '/availability?*', (r) =>
      r.fulfill({
        json: {
          durationMinutes: 30,
          slots: [{ date, time: visit.time, start: visit.start, staffIds: ['staff'] }],
        },
      }),
    );
    await page.route(base + '/appointments', (r) => r.fulfill({ status: 201, json: visit }));
    await page.route(base + '/appointments/visit', (r) =>
      r.fulfill({ json: { ...visit, history: [] } }),
    );
    await page.goto(url());
    await button(page, t.day.actions).click();
    await button(page, t.newVisit.title).click();
    await page.getByRole('button', { name: /^Strzyżenie/ }).click();
    await button(page, visit.time).click();
    await page.getByRole('textbox', { name: t.newVisit.search }).fill('Ewa');
    await button(page, 'Ewa Testowa').click();
    const write = await twice(
      page.getByRole('button', { name: new RegExp('^' + t.newVisit.save) }),
      base + '/appointments',
    );
    expect(write.postDataJSON()).toMatchObject({
      customerId: 'ewa',
      staffId: 'staff',
      serviceId: 'cut',
      start: visit.start,
    });
    await page.clock.setFixedTime(new Date(date + 'T11:40:00Z'));
    await page.route(base + '/calendar?*', (r) => r.fulfill({ json: visitCalendar(visit) }));
    await page.route(base + '/appointments/visit/status', (r) =>
      r.fulfill({ json: { ...visit, history: [], version: 2, status: 'completed' } }),
    );
    await page.reload();
    await page
      .getByRole('button', { name: /Ewa Testowa/ })
      .first()
      .press('Enter');
    const status = await twice(button(page, t.visit.markCame), base + '/appointments/visit/status');
    expect(status.postDataJSON()).toEqual({ version: 1, status: 'completed' });
    await expect(page.getByText(t.visit.status.completed, { exact: true }).first()).toBeVisible();
  });

  for (const action of ['cancel', 'reschedule', 'status', 'payment'] as const)
    test('salon visit ' + action, async ({ page }) => {
      const started = action === 'status' || action === 'payment';
      await page.clock.setFixedTime(new Date(date + (started ? 'T11:40:00Z' : 'T08:00:00Z')));
      await installAuditSession(page, 'owner');
      const visit = salonVisit(date);
      visit.priceGrosze = 8000;
      if (action === 'payment') visit.status = 'completed';
      const path = base + '/appointments/visit';
      await page.route(base + '/calendar?*', (r) => r.fulfill({ json: visitCalendar(visit) }));
      await page.route(path, (r) => r.fulfill({ json: { ...visit, history: [] } }));
      await page.route(path + '/products', (r) =>
        r.fulfill({ json: { sales: [], totalGrosze: 0 } }),
      );
      await page.route(path + '/reservations', (r) =>
        r.fulfill({ json: { reservations: [], toHandGrosze: 0 } }),
      );
      await page.route(path + '/gift-voucher-payments', (r) =>
        r.fulfill({ json: { payments: [], totalGrosze: 0 } }),
      );
      await page.route('**/availability?*', (r) =>
        r.fulfill({
          json: {
            timezone: 'Europe/Warsaw',
            serviceId: 'cut',
            durationMinutes: 30,
            slots: [
              {
                date,
                time: '15:00',
                start: date + 'T14:00:00Z',
                staffIds: ['staff'],
                discountPercent: null,
              },
            ],
          },
        }),
      );
      await page.route(path + '/' + action, (r) => {
        visit.version++;
        if (action === 'payment') {
          visit.paidAt = date + 'T11:40:00Z';
          visit.paymentMethod = 'cash';
        }
        if (action === 'status') visit.status = 'no_show';
        if (action === 'cancel') visit.status = 'cancelled';
        if (action === 'reschedule')
          Object.assign(visit, {
            time: '15:00',
            start: date + 'T14:00:00Z',
            end: date + 'T14:30:00Z',
            blockedUntil: date + 'T14:30:00Z',
          });
        return r.fulfill({ json: { ...visit, history: [] } });
      });
      await page.goto(url());
      await page
        .getByRole('button', { name: /Ewa Testowa/ })
        .first()
        .press('Enter');
      const v = t.visit;
      let save: Locator;
      if (action === 'cancel') {
        await button(page, v.cancel).click();
        await page.getByRole('textbox', { name: v.reason }).fill('Test');
        await button(page, v.cancel).click();
        save = button(page, v.cancelYes);
      } else if (action === 'reschedule') {
        await button(page, v.move).click();
        await button(page, '15:00').click();
        save = button(page, v.yes);
      } else if (action === 'payment') {
        const checkout = visitCheckout(page, locale);
        await checkout.open.click();
        await checkout.method('cash').click();
        save = checkout.pay;
      } else save = button(page, v.markNoShow);
      const write = await twice(save, path + '/' + action, 'POST');
      expect(write.postDataJSON()).toMatchObject({ version: 1 });
      expect(visit.version).toBe(2);
      if (action === 'payment') {
        expect(write.postDataJSON()).toMatchObject({ paid: true });
        // The note and the photos after the payment are optional (N10).
        await button(page, finishWords[locale].skip).click();
        await button(page, v.edit).click();
        const tip = page.getByTestId('tip-field').getByRole('textbox');
        await tip.fill('12,50');
        await page.route(path + '/tip', (r) =>
          r.fulfill({ json: { ...visit, version: 3, tipGrosze: 1250, history: [] } }),
        );
        const change = await twice(button(page, v.tipSave), path + '/tip', 'PUT');
        expect(change.postDataJSON()).toEqual({ version: 2, tipGrosze: 1250 });
        await expect(button(page, v.tipSave)).toBeDisabled();
        await page.route(path + '/payment', (r) =>
          r.fulfill({
            json: { ...visit, paidAt: null, paymentMethod: null, version: 4, history: [] },
          }),
        );
        await button(page, v.unmarkPaid).click();
        const refund = await twice(button(page, v.unpayYes), path + '/payment');
        expect(refund.postDataJSON()).toMatchObject({ version: 3, paid: false });
      }
    });

  test('add and remove a product on the bill', async ({ page }) => {
    const salon = await counterSalon(page, 'staff');
    await page.goto(url());
    await page
      .getByRole('button', { name: /Adam · Strzyżenie( · .+)?$/ })
      .first()
      .press('Enter');
    const w = saleProductsWords[locale];
    await button(page, w.sale).click();
    await button(page, fill(counterSaleWords[locale].more, { name: NAMES.pl.paste })).click();
    const path = base + '/appointments/visit/products';
    await twice(button(page, fill(w.addSum, { amount: '120 zł' })), path);
    const row = page.getByTestId('bill-sale');
    await expect(row).toContainText(NAMES.pl.paste);
    expect(salon.atVisit).toEqual([{ productId: 'paste', quantity: 1 }]);
    expect(salon.products[1]!.available).toBe(3);
    await row.getByRole('button').first().click();
    await twice(
      button(page, fill(t.products.removeSaleFor, { name: NAMES.pl.paste })),
      path + '/visit-0',
      'DELETE',
    );
    await expect(row).toHaveCount(0);
    expect(salon.undone).toEqual(['visit-0']);
    expect(salon.products[1]!.available).toBe(4);
  });

  for (const action of ['hand-over', 'cancel'] as const)
    test('reserved item ' + action, async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
      const visit = salonVisit(date);
      visit.status = 'completed';
      visit.priceGrosze = 8000;
      const path = base + '/appointments/visit';
      await page.route(base + '/calendar?*', (r) => r.fulfill({ json: visitCalendar(visit) }));
      await page.route(path, (r) => r.fulfill({ json: { ...visit, history: [] } }));
      const item = {
        id: 'reserved',
        name: 'Maska',
        quantity: 1,
        totalGrosze: 2500,
        status: 'reserved',
      };
      const read = () => ({
        reservations: [item],
        toHandGrosze: item.status === 'reserved' ? 2500 : 0,
      });
      await page.route(path + '/reservations', (r) => r.fulfill({ json: read() }));
      const endpoint = path + '/reservations/reserved/' + action;
      await page.route(endpoint, (r) => {
        item.status = action === 'cancel' ? 'cancelled' : 'handed';
        return r.fulfill({ json: read() });
      });
      await page.goto(url());
      await page
        .getByRole('button', { name: /Ewa Testowa/ })
        .first()
        .press('Enter');
      const give = button(page, fill(t.products.toHandGiveFor, { name: item.name }));
      await give.click();
      const o = t.businessMenu.orders;
      if (action === 'cancel') await button(page, o.cancel).click();
      await twice(button(page, action === 'cancel' ? o.cancel : o.confirmHand), endpoint);
      await expect(give).toHaveCount(0);
      if (action === 'hand-over')
        await expect(page.getByText(t.products.toHandHanded, { exact: true })).toBeVisible();
    });

  test('apply and remove visit discounts', async ({ page }) => {
    await installAuditSession(page, 'owner');
    await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
    const visit = salonVisit(date);
    visit.status = 'completed';
    visit.priceGrosze = 8000;
    const path = base + '/appointments/visit';
    await page.route(base + '/calendar?*', (r) => r.fulfill({ json: visitCalendar(visit) }));
    await page.route(path, (r) => r.fulfill({ json: { ...visit, history: [] } }));
    const coupon = {
      id: 'offer',
      code: 'TEST99',
      name: 'Test',
      discountGrosze: 1000,
      problem: null,
    };
    const tier = {
      name: 'Test',
      applied: false,
      discountPercent: 10,
      discountGrosze: 800,
      problem: null,
    };
    let applied = false;
    const coupons = path + '/coupons';
    const discount = path + '/tier-discount';
    await page.route(coupons, (r) =>
      r.fulfill({
        json: { tier, applied: applied ? [coupon] : [], available: applied ? [] : [coupon] },
      }),
    );
    for (const endpoint of [coupons, coupons + '/offer/remove', discount, discount + '/remove']) {
      await page.route(endpoint, (r) => {
        if (r.request().method() === 'GET') return r.fallback();
        if (endpoint.startsWith(coupons)) applied = endpoint === coupons;
        else tier.applied = endpoint === discount;
        visit.version++;
        visit.discountGrosze = applied ? 1000 : tier.applied ? 800 : 0;
        return r.fulfill({ json: { ...visit, history: [] } });
      });
    }
    await page.goto(url());
    await page
      .getByRole('button', { name: /Ewa Testowa/ })
      .first()
      .press('Enter');
    const c = t.visit.coupons;
    const remove = button(page, fill(c.removeOne, { code: coupon.code }));
    const offer = button(page, fill(c.useOne, { code: coupon.code }));
    await twice(offer, coupons);
    await twice(remove, coupons + '/offer/remove');
    await page.getByRole('textbox', { name: c.code }).fill(coupon.code);
    const write = await twice(button(page, c.useCode), coupons);
    expect(write.postDataJSON()).toMatchObject({ code: coupon.code });
    await twice(remove, coupons + '/offer/remove');
    await twice(button(page, c.useTier), discount);
    await twice(button(page, c.removeTier), discount + '/remove');
    await expect(button(page, c.useTier)).toBeVisible();
    expect(visit.version).toBe(7);
    expect(visit.discountGrosze).toBe(0);
  });
}
