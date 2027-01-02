import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { formatPrice } from '../../mobile-business/src/day';
import { pl } from '../../mobile-business/src/locales/pl';
import { pickupDesk } from '../../mobile-business/src/pickupWords';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { seedBusinessLocale } from './business-locale';
import { waitForEmail } from './mailpit';
import { ordersTab } from './shop-screens';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 800 },
  isMobile: true,
});
const url = useAuditPreview();

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test('J023: owner hands over a guest pickup and ships a courier order at 200%', async ({
  page,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<{ id: string; slug: string; version: number }[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const shop = '/v1/public/locations/' + location!.slug + '/shop';
  await expect(
    await request.patch(base, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji studia J023.',
        privacyPolicy: 'Administratorem danych jest studio J023.',
        shopFulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1500,
      },
    }),
  ).toBeOK();
  async function product(name: string, priceGrosze: number, stockQuantity: number) {
    return json<{ id: string }>(
      await request.post(base + '/products', {
        headers,
        data: { name, priceGrosze, stockQuantity, inSalonShop: true },
      }),
    );
  }
  async function order(path: 'pickups' | 'orders', data: object) {
    const email = 'j023-' + randomUUID() + '@example.com';
    await expect(
      await request.post(shop + '/orders/code', { data: { email, locale: 'pl' } }),
    ).toBeOK();
    const mail = await waitForEmail(email, /Kod potwierdzenia zamówienia/);
    const code = /\b\d{6}\b/.exec(mail.text)![0];
    return json<{ id: string }>(
      await request.post(shop + '/' + path, {
        headers: { accept: 'application/vnd.beauty.ticket+json' },
        data: { ...data, email, code },
      }),
    );
  }
  const name = 'Zestaw ' + 'Regeneracja'.repeat(6);
  const kit = await product(name, 10_000_000, 10);
  const wax = await product('Wosk J023', 2999, 1);
  const sampleProduct = await product('Próbka J023', 0, 1);
  const { days } = await json<{ days: { slots: { pickupAt: string }[] }[] }>(
    await request.get(shop + '/pickups'),
  );
  const slots = days.flatMap((day) => day.slots);
  expect(slots.length).toBeGreaterThan(1);
  const pickupAt = slots.at(-1)!.pickupAt;
  const free = await order('pickups', {
    pickupAt: slots.at(-2)!.pickupAt,
    items: [{ productId: sampleProduct.id, quantity: 1 }],
  });
  const pickup = await order('pickups', { pickupAt, items: [{ productId: kit.id, quantity: 10 }] });
  const delivery = await order('orders', {
    name: 'Anna J023',
    phone: '+48600100200',
    street: 'Polna 2',
    postalCode: '00-001',
    city: 'Warszawa',
    country: 'PL',
    items: [{ productId: wax.id, quantity: 1 }],
  });

  await seedBusinessLocale(page);
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    owner.refreshToken,
  );
  await page.goto(url());
  const o = pl.businessMenu.orders;
  const s = pl.shipping;
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(o.title).click();
  const pickupById = (id: string) =>
    page.getByRole('group', { name: new RegExp('#' + id.slice(0, 8), 'i') });
  const pickupCard = pickupById(pickup.id);
  const freeCard = pickupById(free.id);
  const courierCard = page.getByRole('group', { name: /Anna J023/ });
  const sheet = page.getByTestId('order-sheet');
  const amount = /1\s000\s000\szł/;
  const total = formatPrice(4499, 'PLN', 'pl');
  await expect(pickupCard).toContainText(amount);
  await expect(courierCard).toContainText(total);
  const sample = courierCard.getByText('Anna J023', { exact: true });
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await expectAuditTextFits(pickupCard);
  await expectAuditTextFits(courierCard);
  await expect(freeCard.getByText(/^0\szł$/)).toBeVisible();
  await freeCard.getByRole('button').click();
  await expect(sheet).toContainText('Próbka J023');
  await button(o.cancel).click();
  await expect(sheet.getByRole('alert')).toHaveText(s.confirm);
  await button(o.cancel).click();
  await expect(sheet).toBeHidden();
  await expect(freeCard).toHaveCount(0);

  await pickupCard.getByRole('button').click();
  await expect(sheet).toContainText(name);
  await expect(sheet).toContainText(amount);
  await expectAuditTextFits(sheet);
  await button(new RegExp(pickupDesk.pl.ready)).click();
  await expect(sheet).toBeHidden();
  await pickupCard.getByRole('button').click();
  await expect(sheet.getByRole('status')).toHaveText(pickupDesk.pl.ready);
  await sheet.getByRole('radio', { name: pl.visit.paymentMethods.blik, exact: true }).click();
  await button(o.confirmHand).click();
  await expect(sheet).toBeHidden();
  await expect(pickupCard).toHaveCount(0);

  await courierCard.getByRole('button').click();
  await expect(sheet).toContainText('Polna 2');
  await expect(sheet).toContainText(total);
  await expectAuditTextFits(sheet);
  await button(s.accept).click();
  await button(s.ship).click();
  await button('DPD').click();
  const trackingNumber = 'J023123456789';
  await page.getByRole('textbox', { name: s.tracking }).fill(trackingNumber);
  await button(s.ship).click();
  await expect(sheet).toContainText(trackingNumber);
  await expectAuditTextFits(sheet);
  await button(s.deliver).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(o.emptyOpen, { exact: true })).toBeVisible();
  await ordersTab(page, 'given').click();
  await expect(freeCard).toContainText(o.cancelled);
  await expect(pickupCard).toContainText(o.handed);
  await expect(courierCard).toContainText(s.delivered);
  const { orders } = await json<{ orders: unknown[] }>(
    await request.get(base + '/shop/orders', { headers }),
  );
  expect(orders).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: free.id, status: 'cancelled', totalGrosze: 0 }),
      expect.objectContaining({
        id: pickup.id,
        status: 'delivered',
        pickupPaymentMethod: 'blik',
        totalGrosze: 100_000_000,
      }),
      expect.objectContaining({
        id: delivery.id,
        status: 'delivered',
        carrier: 'dpd',
        trackingNumber,
        shippingGrosze: 1500,
        totalGrosze: 4499,
      }),
    ]),
  );
});
