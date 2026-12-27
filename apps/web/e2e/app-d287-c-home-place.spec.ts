import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

test('home offers districts without postal address noise and filters by the chosen district', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    const items = [
      { city: 'Warszawa', addressLine: 'Aleje Jerozolimskie, 12, Śródmieście, Polska' },
      { city: 'Kraków (Podgórze) ', addressLine: 'Rynek 2' },
    ].map((place, i) => ({
      ...place,
      name: 'Salon ' + i,
      slug: 'salon-' + i,
      reviewCount: 0,
      rating: null,
      specialties: [],
    }));
    await page.route('**/v1/public/locations?*', (route) =>
      route.fulfill({ json: { items, pageCount: 1, total: items.length, openNowCount: 0 } }),
    );
    await page.goto(app.url);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('Lokalizacja: Warszawa, zmień').click();
    const field = page.getByRole('textbox', { name: 'Inne miasto lub dzielnica' });
    await field.fill('warszawa');
    await expect(button('Warszawa, Śródmieście')).toBeVisible();
    await expect(button('Warszawa, Polska')).toHaveCount(0);
    await expect(button('Warszawa, Aleje Jerozolimskie')).toHaveCount(0);
    await field.fill('podgorze');
    await button('Kraków, Podgórze').click();
    await expect(button('Salon 1')).toBeVisible();
    await expect(button('Salon 0')).toHaveCount(0);
  } finally {
    app.server.close();
  }
});
