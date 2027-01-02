import { expect, test, type Page } from '@playwright/test';
import { openClientTab, putAside } from './client-tabs';
import { serveApp } from './mobile-app';

const detail = '**/v1/client/appointments/visit';

async function mockVisit(page: Page) {
  const salon = { slug: 'studio', name: 'Studio', addressLine: 'Prosta 1', city: 'Warszawa' };
  const visit = {
    id: 'visit',
    salon,
    status: 'completed',
    date: '2026-10-02',
    time: '10:00',
    start: '2026-10-02T08:00:00Z',
    end: '2026-10-02T08:30:00Z',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    service: { id: 'cut', name: 'Classic', durationMinutes: 30, priceGrosze: 8000 },
    staff: { id: 'aleks', displayName: 'Aleks' },
    coupons: [],
    discountGrosze: 0,
    canChange: false,
    canChangeWishes: false,
  };
  const replies: Record<string, unknown> = {
    '**/v1/client/me': { email: 'client@example.test', locale: 'pl' },
    '**/v1/client/me/summary': { completed: 0, salons: 0, firstVisitAt: null, spent: [] },
    '**/v1/client/waitlist': { items: [] },
    '**/v1/client/appointments?scope=upcoming': { items: [] },
    '**/v1/client/appointments?scope=past': { items: [visit] },
    [detail]: visit,
    [detail + '/photos']: { items: [] },
  };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'e2e-client'));
  for (const [url, json] of Object.entries(replies)) {
    await page.route(url, (route) => route.fulfill({ json }));
  }
}

for (const width of [320, 390]) {
  test(`used products and salon pickup on a completed visit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const app = await serveApp('mobile-client');
    try {
      await mockVisit(page);
      await page.route('**/v1/public/photos/photo', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="green"/></svg>',
        }),
      );
      const product = {
        id: 'cream',
        checkoutSeller: {
          legalName: 'Pracownia Próbna sp. z o.o.',
          registrationCountry: 'PL',
          registrationNumber: 'TEST-451',
          legalAddress: 'Przykładowa 54, 00-001 Warszawa',
        },
        name: 'Krem',
        photoId: 'photo',
        priceGrosze: 2500,
        available: true,
      };
      const list = {
        currency: 'PLN',
        products: [product],
        nextVisit: { date: '2027-01-02', time: '10:00' },
      };
      let empty = false;
      await page.route(detail + '/products', (r) =>
        r.fulfill({ json: { reservations: [], available: [], canChange: false } }),
      );
      await page.route(detail + '/review', (r) =>
        r.fulfill({ json: { canReview: true, review: null } }),
      );
      await page.route(detail + '/products/used', (r) =>
        r.fulfill({ json: empty ? { ...list, products: [] } : list }),
      );
      const orders: unknown[] = [];
      await page.route(detail + '/products/pickup', (r) => {
        orders.push(r.request().postDataJSON());
        return r.fulfill({
          json: { ...list, products: [{ ...product, pickupStatus: 'reserved' }] },
        });
      });
      async function openVisit() {
        await page.goto(app.url);
        await openClientTab(page, 'visits');
        await page.getByRole('tab', { name: 'Minione' }).click();
        await page.getByRole('button', { name: '10:00 Classic, Studio' }).click();
      }
      await openVisit();
      const card = page.getByTestId('used-products');
      await expect(card.getByRole('heading', { name: 'Czym Cię stylizowaliśmy' })).toBeVisible();
      await expect(card.getByRole('img', { name: product.name })).toBeVisible();
      const price = page.getByText('Czas', { exact: true });
      await expect(price).toBeVisible();
      expect((await card.boundingBox())!.y).toBeLessThan((await price.boundingBox())!.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await putAside(card, product.name).click();
      await expect(card.getByText(/Pracownia Próbna/)).toBeVisible();
      await expect(card.getByText(/TEST-451/)).toBeVisible();
      await expect(card.getByText(/Przykładowa 54/)).toBeVisible();
      const returns = card.getByRole('button', { name: 'Zwrot w 14 dni' });
      await returns.click();
      await expect(returns).toHaveAttribute('aria-expanded', 'true');
      await expect(card.getByText(/po zdjęciu plomby/)).toBeVisible();
      await card.getByRole('button', { name: 'Regulamin Market' }).click();
      await expect(card.getByText(/VIBNI pośredniczy/)).toBeVisible();
      expect(orders).toHaveLength(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await card.getByRole('button', { name: 'Zamawiam i płacę przy odbiorze: Krem' }).click();
      await expect(card.getByRole('status')).toHaveText('Zamówiono. Odbiór i płatność w salonie.');
      expect(orders).toEqual([{ productId: product.id, quantity: 1 }]);
      empty = true;
      const read = page.waitForResponse(detail + '/products/used');
      await openVisit();
      await (await read).finished();
      await expect(card).toHaveCount(0);
    } finally {
      app.server.close();
    }
  });
}
