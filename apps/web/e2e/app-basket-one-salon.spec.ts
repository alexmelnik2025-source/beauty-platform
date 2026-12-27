import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { openClientTab } from './client-tabs';
import {
  cartTime,
  chooseCartSlot,
  mockCartSchedule,
  recentMarketSalons,
  salonStock,
} from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const t = DICTIONARIES.pl;
const words = basketParts.pl;
const salon = { slug: 'one', name: 'Studio', city: 'Warszawa', addressLine: 'Prosta 1' };
const email = 'anna@example.test';
const contact = { name: 'Anna Nowak', phone: '+48500100200', email };
const earlier = {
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
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function open(page: Page, orders: object[]) {
  await recentMarketSalons(page, salon);
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'one'));
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/me', (r) => r.fulfill({ json: { email, locale: 'pl' } }));
  await page.route('**/v1/client/me/contact', (r) => r.fulfill({ json: contact }));
  await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders } }));
  for (const path of ['favorites', 'waitlist', 'appointments?*'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  const product = { id: 'oil', name: 'Olejek', category: 'beard', available: true };
  await page.route('**/v1/public/locations/one/products*', (r) =>
    r.fulfill({
      json: {
        ...salonStock([{ ...product, priceGrosze: 4000 }]),
        fulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1500,
        freeShippingFromGrosze: 20000,
      },
    }),
  );
  await mockCartSchedule(page, salon.slug);
  const sent: object[] = [];
  await page.route('**/v1/client/locations/one/shop/orders', (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ status: 201, json: { ...earlier, id: 'new' } });
  });
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await button(page, marketText.pl.add + ': Olejek, Studio').click();
  await button(page, marketText.pl.cart + ', 1').click();
  return sent;
}

for (const width of [320, 390])
  test.describe('basket of one salon at ' + width + 'px', () => {
    test.use({ viewport: { width, height: 700 }, locale: 'pl-PL', isMobile: true });

    test('a known address is one line and is ordered with it', async ({ page }) => {
      const sent = await open(page, [earlier]);
      await button(page, marketWords.pl.courier).click();
      const sheet = page.getByRole('dialog');
      await expect(sheet.getByText('Anna Nowak, Miła 8, +48 500 100 200')).toBeVisible();
      await expect(sheet.getByRole('textbox')).toHaveCount(0);
      const line = sheet.getByRole('button', { name: new RegExp('^' + cartText.pl.address) });
      await expect(line).toHaveAttribute('aria-expanded', 'false');
      await line.click();
      await sheet.getByRole('textbox', { name: t.shipping.street }).fill('Miła 9');
      await line.click();
      await expect(sheet.getByText('Anna Nowak, Miła 9, +48 500 100 200')).toBeVisible();
      await button(page, words.order).dblclick();
      await expect(sheet.getByRole('status')).toContainText(t.shipping.done);
      expect(sent).toEqual([
        expect.objectContaining({ street: 'Miła 9', phone: contact.phone, city: 'Warszawa' }),
      ]);
    });

    test('each way to receive keeps its own answers and names what is missing', async ({
      page,
    }) => {
      await open(page, []);
      const sheet = page.getByRole('dialog');
      await expect(button(page, words.chooseTime)).toBeDisabled();
      await button(page, marketWords.pl.courier).click();
      await expect(button(page, words.chooseTime)).toHaveCount(0);
      await expect(button(page, words.addAddress)).toBeDisabled();
      await expect(button(page, words.addAddress)).toBeInViewport({ ratio: 1 });
      await sheet.getByRole('textbox', { name: t.shipping.street }).fill('Miła 8');
      await button(page, cartText.pl.pickup).click();
      await chooseCartSlot(page);
      await expect(button(page, words.order)).toBeEnabled();
      await button(page, marketWords.pl.courier).click();
      await expect(sheet.getByRole('textbox', { name: t.shipping.street })).toHaveValue('Miła 8');
      await expect(button(page, words.addAddress)).toBeDisabled();
      await button(page, cartText.pl.pickup).click();
      await expect(cartTime(page)).toContainText('10:15');
      const fits = await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(fits).toBe(true);
    });
  });
