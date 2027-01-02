import { enlargeText } from './app-audit-client-fixture';
import { expect, test, type Route } from '@playwright/test';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

test.use({ isMobile: true, locale: 'pl-PL', viewport: { width: 320, height: 820 } });

for (const scale of [130, 200]) {
  test(`a catalog arriving during a contact edit press keeps the tap at ${scale}%`, async ({
    page,
  }) => {
    const { path } = await mockBookingSteps(page, '11:00', {
      mood: false,
      note: false,
      drinks: [],
    });
    await page.route('**/v1/client/me/contact', (route) =>
      route.fulfill({
        json: { email: 'anna@example.com', name: 'Anna Nowak', phone: '+48600100200' },
      }),
    );
    let resolveCatalog!: (route: Route) => void;
    const catalog = new Promise<Route>((resolve) => {
      resolveCatalog = resolve;
    });
    const wax = { id: 'wax', name: 'Wosk', priceGrosze: 4200, available: true };
    await page.route('**/v1/client/appointments?scope=past', (r) =>
      r.fulfill({
        json: {
          items: [
            {
              id: 'past',
              start: '2026-01-03T09:00:00Z',
              status: 'completed',
              salon: { slug: 'studio-nz' },
            },
          ],
        },
      }),
    );
    await page.route('**/v1/client/appointments/past/products/used', (r) =>
      r.fulfill({ json: { products: [{ ...wax, reservedForNext: false }] } }),
    );
    await page.route('**/v1/public/locations/studio-nz/products', (route) => resolveCatalog(route));
    const client = await serveApp('mobile-client');
    try {
      await page.goto(client.url + path);
      const heading = page.getByRole('heading', { name: 'Wybierz specjalistę', exact: true });
      if (scale === 130) await enlargeText(heading);
      else {
        const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const original = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        await expect.poll(size).toBeCloseTo(original * 2, 1);
      }
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('Dalej').click();
      await button('11:00').click();
      const route = await catalog;
      // The products row comes in above this one.
      const edit = page.getByTestId('summary-contact');
      await expect(edit).toHaveAccessibleName(/^Zmień, Anna Nowak, /);
      await edit.hover();
      await page.mouse.down();
      await page.mouse.move(10, 10);
      await page.mouse.up();
      await expect(edit).toBeVisible();

      await edit.hover();
      const place = await edit.boundingBox();
      const arrived = page.waitForResponse('**/v1/public/locations/studio-nz/products');
      await page.mouse.down();
      await expect(edit).toHaveCSS('opacity', '0.6');
      await route.fulfill({
        json: {
          currency: 'PLN',
          fulfillment: ['pickup_at_salon'],
          products: [wax],
        },
      });
      await (await arrived).finished();
      await page.waitForTimeout(500);
      // Nothing moves under the finger; the products come in when it is lifted.
      expect(await edit.boundingBox()).toEqual(place);
      await page.mouse.up();
      await expect(page.getByLabel('Imię i nazwisko', { exact: true })).toHaveValue('Anna Nowak');
      await button('Dalej').click();
      await expect(page.getByTestId('summary-products')).toBeVisible();
    } finally {
      client.server.close();
    }
  });
}
