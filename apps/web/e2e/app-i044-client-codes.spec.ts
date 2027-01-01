import { expect, test } from '@playwright/test';
import type { ClientPerson, ShippingOrder } from '../../mobile-client/src/api';
import { DICTIONARIES, LOCALES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { expectAuditTextFits } from './audit-business';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 800 }, isMobile: true });

const order: ShippingOrder = {
  id: '00000000-0000-4000-8000-000000000044',
  locationId: '00000000-0000-4000-8000-000000000045',
  createdAt: '2026-12-30T12:00:00Z',
  status: 'shipped',
  salonName: 'Studio I044',
  name: 'Jan Test',
  email: 'i044@example.test',
  phone: null,
  street: 'Testowa 1',
  postalCode: '00-001',
  city: 'Warszawa',
  country: 'PL',
  currency: 'PLN',
  paymentMethod: 'cod',
  shippingGrosze: 500,
  totalGrosze: 4000,
  carrier: 'regional_courier',
  trackingNumber: 'PL044',
  items: [{ productId: null, name: 'Serum', quantity: 1, unitPriceGrosze: 3500 }],
};

for (const locale of LOCALES) {
  test(`orders in visits and market hide internal carrier codes in ${locale} at 200%`, async ({
    page,
  }) => {
    const app = await serveApp('mobile-client');
    try {
      const t = DICTIONARIES[locale];
      const orders = visitCopy[locale].ordersTab;
      const person: ClientPerson = {
        id: 'i044',
        email: 'i044@example.test',
        locale: locale as ClientPerson['locale'],
        birthday: null,
        receiveVisitSummary: false,
      };
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'i044'));
      await page.route('**/v1/client/me', (r) => r.fulfill({ json: person }));
      for (const path of ['favorites', 'appointments?*'])
        await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
      await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [order] } }));
      await page.goto(app.url);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await openClientTab(page, 'visits');
      await page.getByRole('tab', { name: orders, exact: true }).click();
      const carrier = page.getByText(/PL044/).filter({ visible: true });
      const size = () => carrier.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const original = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      expect(await size()).toBeCloseTo(original * 2, 1);
      await expectAuditTextFits(carrier);
      expect.soft(await carrier.innerText()).toBe(t.shipping.other + ' PL044');
      await openClientTab(page, 'market');
      await page.getByRole('button', { name: orders + ' (1)', exact: true }).click();
      await page.getByRole('button', { name: /^Studio I044,/ }).click();
      await expectAuditTextFits(carrier);
      expect(await carrier.innerText()).toBe(t.shipping.other + ' PL044');
    } finally {
      app.server.close();
    }
  });
}
