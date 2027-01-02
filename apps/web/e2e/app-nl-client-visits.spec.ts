import { openClientTab, putAside } from './client-tabs';
import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test(`Wizyty: products, drink, QR and orders at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const visit = {
      id: 'visit-nl',
      status: 'confirmed',
      date: '2099-12-01',
      time: '10:00',
      start: '2099-12-01T09:00:00Z',
      end: '2099-12-01T10:00:00Z',
      canChange: true,
      salon: { name: 'Salon NL', slug: 'nl', city: 'Warszawa', addressLine: 'Prosta 1' },
      service: { name: 'Strzyżenie', priceGrosze: 5000, durationMinutes: 60 },
      staff: { displayName: 'Anna' },
      wishes: { drinkName: 'Espresso' },
      currency: 'PLN',
      timezone: 'Europe/Warsaw',
      coupons: [],
      discountGrosze: 0,
    };
    const past = {
      ...visit,
      id: 'past-nl',
      status: 'completed',
      date: '2025-01-10',
      start: '2025-01-10T09:00:00Z',
      end: '2025-01-10T10:00:00Z',
      canChange: false,
      canRate: true,
      bookAgain: { slug: 'nl', serviceId: 'cut', staffId: 'anna' },
    };
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'nl'));
    const reply = (path: string, json: unknown) =>
      page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
    await reply('me', { id: 'client', email: 'nl@example.test', locale: 'pl' });
    await reply('appointments?scope=upcoming', { items: [visit] });
    await reply('appointments?scope=past', { items: [past] });
    await reply('me/summary', { completed: 1, salons: 1, spent: [], firstVisitAt: past.start });
    await reply('appointments/past-nl', past);
    await reply('appointments/past-nl/products', {
      reservations: [],
      available: [],
      canChange: false,
    });
    await reply('appointments/past-nl/photos', { items: [] });
    await reply('appointments/past-nl/review', { canReview: true, review: null });
    await reply('appointments/past-nl/products/used', {
      products: [{ id: 'oil', name: 'Olejek', available: true, priceGrosze: 1200 }],
      currency: 'PLN',
      nextVisit: null,
      rebook: past.bookAgain,
    });
    await reply('waitlist', { items: [] });
    await reply('appointments/visit-nl', visit);
    await reply('appointments/visit-nl/photos', { items: [] });
    await reply('appointments/visit-nl/coupons', { available: [], applied: [] });
    await reply('appointments/visit-nl/products', {
      currency: 'PLN',
      totalGrosze: 2000,
      available: [],
      reservations: [
        {
          id: 'item',
          productId: 'pomade',
          status: 'reserved',
          name: 'Pomada',
          quantity: 2,
          unitPriceGrosze: 1000,
          totalGrosze: 2000,
        },
      ],
    });
    await reply('shop/orders', {
      orders: [
        {
          id: 'one',
          currency: 'PLN',
          totalGrosze: 2000,
          status: 'new',
          items: [{ name: 'Szampon', quantity: 1 }],
        },
      ],
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await expect(page.getByText('Nadchodzące', { exact: true })).toBeVisible();
    await page.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const property of ['font-size', 'line-height']) {
            const value = rule.style.getPropertyValue(property);
            if (value.endsWith('px'))
              rule.style.setProperty(property, parseFloat(value) * 1.3 + 'px');
          }
        }
    });
    await expect(page.getByText('Minione', { exact: true })).toBeVisible();
    await expect(page.getByText('Espresso')).toHaveCount(0);
    await page.getByRole('button', { name: '10:00 Strzyżenie, Salon NL' }).click();
    await expect(page.getByText('Espresso', { exact: true })).toBeVisible();
    await expect(page.getByText(/Pomada × 2/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zmień termin' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Kod QR', exact: true })).toHaveCount(0);
    await expect(page.getByRole('img', { name: /Kod QR.*Salon NL/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole('button', { name: '‹ Wróć' }).click();
    await page.getByText('Zamówienia', { exact: true }).click();
    // The card names its products to a screen reader; on screen they are inside the order.
    const order = page.getByRole('button', { name: /Szampon × 1, / });
    await expect(order).toBeVisible();
    await expect(page.getByText('Szampon × 1')).toHaveCount(0);
    await order.click();
    await expect(page.getByText('Szampon × 1')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole('button', { name: 'Zamówienia', exact: true }).click();
    await expect(order).toBeVisible();
    await expect(page.getByText('Espresso')).toHaveCount(0);
    await page.getByText('Minione', { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Powtórz', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '10:00 Strzyżenie, Salon NL' }).click();
    await expect(page.getByRole('region', { name: 'Twoja opinia', exact: true })).toBeVisible();
    const used = page.getByTestId('used-products');
    await expect(used.getByRole('heading', { name: 'Czym Cię stylizowaliśmy' })).toBeVisible();
    await putAside(used, 'Olejek').click();
    await expect(
      used.getByRole('button', { name: 'Odłóż na następną wizytę: Olejek', exact: true }),
    ).toBeVisible();
    // The next visit is offered here only for a product that waits for it.
    await expect(
      used.getByRole('button', { name: 'Umów kolejną wizytę', exact: true }),
    ).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
