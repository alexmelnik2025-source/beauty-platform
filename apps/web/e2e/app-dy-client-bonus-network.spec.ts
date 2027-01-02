import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { mockBookingSteps } from './booking-steps-fixture';
import { openClientTab } from './client-tabs';
import { salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 800 }, locale: 'pl-PL' });
test('retry a stalled bonus quote and reconcile a lost reservation after a double tap', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    await page.clock.install();
    const wishQuestions = { note: false, mood: false, drinks: [] };
    const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', wishQuestions);
    const salon = {
      slug: 'studio-nz',
      name: 'Studio NZ',
      currency: 'PLN',
      timezone: 'Europe/Warsaw',
      city: 'Warszawa',
      addressLine: 'Prosta 1',
    };
    await page.route('**/locations/studio-nz', (r) =>
      r.fulfill({
        json: {
          ...salon,
          services: [service],
          categories: [],
          staff: [staff, { ...staff, id: 'Jan', displayName: 'Jan' }],
          wishQuestions,
          loyaltyEnabled: true,
        },
      }),
    );
    await page.route('**/client/me/contact', (r) =>
      r.fulfill({ json: { name: 'Anna Nowak', phone: '+48600100200', email: 'anna@example.com' } }),
    );
    const product = {
      id: 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaab',
      name: 'Wosk',
      brand: null,
      priceGrosze: 4200,
      available: true,
      catalogProductId: null,
      category: null,
      description: null,
      photoId: null,
    };
    await page.route('**/v1/public/locations/studio-nz/products', (r) =>
      r.fulfill({ json: salonStock([product]) }),
    );
    let reads = 0;
    await page.route('**/client/holds/nz/bonus', (r) => {
      if (++reads > 1) return r.fulfill({ json: { availableGrosze: 2400 } });
    });
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const pay = button(/Zapłać bonusami 24\s*zł/);
    const error = page.getByRole('alert').filter({ hasText: DICTIONARIES.pl.error.network });
    await page.goto(app.url + path);
    await button(/^Ola,/).click();
    await button(slot.time).click();
    await expect.poll(() => reads).toBe(1);
    // The catalog shares the bonus timeout. Let it render before expiring only the quote.
    await page.getByTestId('summary-products').click();
    await expect(button('Kup więcej produktów')).toBeVisible();
    await page.getByTestId('summary-code').click();
    await page.clock.fastForward(30001);
    await expect(error).toBeVisible();
    await expect(button('Umów wizytę')).toBeEnabled();
    await button(DICTIONARIES.pl.retry).click();
    await expect(pay).toBeVisible();

    const visit = {
      ...slot,
      salon,
      service,
      staff,
      id: 'dy',
      currency: 'PLN',
      timezone: salon.timezone,
      status: 'confirmed',
      priceGrosze: 8000,
      discountGrosze: 0,
      coupons: [],
      availableBonusGrosze: 2400,
      reservedBonusGrosze: 0,
    };
    await page.route('**/client/appointments?scope=upcoming', (r) =>
      r.fulfill({ json: { items: [visit] } }),
    );
    await page.route('**/client/appointments/dy', (r) => r.fulfill({ json: visit }));
    await page.route('**/client/appointments/dy/products', (r) =>
      r.fulfill({ json: { reservations: [], available: [] } }),
    );
    const writes: number[] = [];
    await page.route('**/client/appointments/dy/bonus', (r) => {
      visit.reservedBonusGrosze = r.request().postDataJSON().amountGrosze;
      writes.push(visit.reservedBonusGrosze);
      return r.abort();
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await button(/11:00 Strzyżenie, Studio NZ/).click();
    const bonus = page.getByRole('switch', { name: /^Moje bonusy.*24\s*zł/ });
    await bonus.evaluate((el) => {
      (el as HTMLElement).click();
      (el as HTMLElement).click();
    });
    await expect(error).toBeVisible();
    await bonus.click();
    await expect(bonus).toBeChecked();
    expect(writes).toEqual([2400]);
  } finally {
    app.server.close();
  }
});
