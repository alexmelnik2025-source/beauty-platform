import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe('Location at ' + width, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, locale: 'pl-PL' });
    test('one denied request, dismissal and address selection at 130%', async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'geolocation', {
          value: {
            getCurrentPosition(_: unknown, fail: (reason: unknown) => void) {
              localStorage.setItem('calls', String(Number(localStorage.getItem('calls')) + 1));
              fail({ code: 1 });
            },
          },
        });
      });
      const salons = ['Warszawa', 'Kraków'].map((city, i) => ({
        city,
        name: 'Salon ' + i,
        slug: 'salon-' + i,
        addressLine: i ? 'Rynek 2' : 'Łopuszańska 57, Włochy',
        reviewCount: 0,
        rating: null,
        specialties: [],
      }));
      await page.route('**/v1/public/locations?*', (route) => {
        const items = salons;
        return route.fulfill({
          json: { items, pageCount: 1, openNowCount: 0, total: items.length },
        });
      });
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const pill = button('Lokalizacja: Warszawa, zmień');
      await expect(pill).toBeVisible();
      await expect.poll(() => page.evaluate(() => localStorage.getItem('calls'))).toBe('1');
      await page.reload();
      await enlargeText(page.getByText('Szukaj salonów i usług', { exact: true }), width);
      await expect(page.getByText('Moja lokalizacja')).toHaveCount(0);
      await expect(page.getByText('Kiedy?')).toHaveCount(0);
      await expect(button('Salon 0')).toBeVisible();
      await expect(button('Salon 1')).toHaveCount(0);
      await expect(pill).toBeInViewport({ ratio: 1 });
      const field = page.getByRole('textbox', { name: 'Inne miasto lub dzielnica' });
      await pill.click();
      await expect(field).toBeInViewport({ ratio: 1 });
      await page.mouse.click(10, 600);
      await expect(field).toHaveCount(0);
      await pill.click();
      await expect(field).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(field).toHaveCount(0);
      await pill.click();
      await expect(page.getByText('W pobliżu mnie')).toBeVisible();
      await field.fill('krakow');
      await button('Kraków').click();
      await expect(field).toHaveCount(0);
      await expect(button('Salon 1')).toBeVisible();
      await expect(button('Salon 0')).toHaveCount(0);
      await button('Lokalizacja: Kraków, zmień').click();
      await expect(page.getByText('Ostatnie')).toBeVisible();
      await expect(button('Kraków')).toBeVisible();
      await field.fill('wlochy');
      await button('Warszawa, Włochy').click();
      await expect(button('Salon 0')).toBeVisible();
      await expect(button('Salon 1')).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem('calls'))).toBe('1');
    });
  });
}

test('GPS shows distance, selected place and dismisses on downward swipe', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation'], { origin: app.url });
  await context.setGeolocation({ latitude: 52.2, longitude: 21 });
  await page.setViewportSize({ width: 390, height: 740 });
  await page.route('**/v1/public/locations?*', (route) => {
    const items = new URL(route.request().url()).searchParams.has('near')
      ? [
          {
            slug: 'near',
            name: 'Nearby salon',
            city: 'Warszawa',
            addressLine: 'Prosta 2',
            distanceKm: 0.8,
            specialties: [],
          },
        ]
      : [];
    return route.fulfill({ json: { items, pageCount: 1, total: items.length, openNowCount: 0 } });
  });
  await page.goto(app.url);
  await expect(page.getByText(/0,8 km/)).toBeVisible();
  await page.getByRole('button', { name: 'Lokalizacja: Warszawa, zmień' }).click();
  const gps = page.getByText('Warszawa · GPS');
  await expect(gps).toBeVisible();
  const box = (await gps.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + 10, box.y + 85, { steps: 10 });
  await page.mouse.up();
  await expect(gps).toHaveCount(0);
});
