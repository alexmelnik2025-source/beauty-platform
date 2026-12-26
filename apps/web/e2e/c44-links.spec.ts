import { expect, test } from '@playwright/test';

test.use({
  viewport: { width: 320, height: 740 },
  timezoneId: 'America/New_York',
  locale: 'en-US',
});
const offer = {
  salon: { name: 'Studio', slug: 'studio' },
  serviceName: 'Strzyżenie',
  serviceId: 'cut',
  date: '2031-01-08',
  time: '15:00',
  durationMinutes: 30,
  priceGrosze: 9000,
  currency: 'PLN',
  expiresAt: '2031-01-07T10:15:00Z',
  status: 'offered',
  needsPhone: true,
};
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2031-01-07T10:00:00Z') });
  await page.route('**/v1/public/locations/studio', (route) =>
    route.fulfill({ json: { timezone: 'Europe/Warsaw' } }),
  );
  await page.route('**/v1/public/waitlist-offers/link', (route) => route.fulfill({ json: offer }));
});
test('the hold ends on salon time even abroad', async ({ page }) => {
  await page.goto('/pl/wo/link');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await expect(page.locator('#offer-phone')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.locator('main [role=status]')).toContainText('11:15');
});
test('an expired offer cannot be taken from an open tab', async ({ page }) => {
  await page.goto('/pl/wo/link');
  await expect(page.locator('#offer-phone')).toBeVisible();
  await page.clock.fastForward(16 * 60000);
  await expect(page.locator('main [role=status]')).toContainText('Czas na odpowiedź minął');
  await expect(page.locator('main button')).toHaveCount(0);
});
test('returning after booking on another device shows the booking', async ({ page }) => {
  await page.goto('/pl/wo/link');
  await expect(page.locator('#offer-phone')).toBeVisible();
  await page.route('**/v1/public/waitlist-offers/link', (route) =>
    route.fulfill({ json: { ...offer, status: 'booked' } }),
  );
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('main [role=status]')).toContainText('Wizyta zarezerwowana');
});
test('a revoked order link no longer shows the pickup code on return', async ({ page }) => {
  const url = '**/v1/public/shop/orders/ticket';
  await page.route(url, (route) =>
    route.fulfill({
      json: {
        id: 'abcd1234',
        status: 'accepted',
        pickupAt: '2031-01-08T12:00:00Z',
        pickupTimezone: 'Europe/Warsaw',
        items: [],
        currency: 'PLN',
        totalGrosze: 1000,
      },
    }),
  );
  await page.goto('/pl/order/ticket');
  await expect(page.getByText('ABCD 1234')).toBeVisible();
  await page.route(url, (route) =>
    route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('ABCD 1234')).toHaveCount(0);
  await expect(page.locator('main button')).toBeVisible();
});
test('opening mail links does not cancel or unsubscribe', async ({ page }) => {
  const writes: string[] = [];
  await page.route('**/v1/public/**', (route) => {
    if (route.request().method() !== 'GET') writes.push(route.request().url());
    return route.fulfill({ json: { ...offer, status: 'waiting' } });
  });
  for (const path of ['w', 'u']) {
    await page.goto('/pl/' + path + '/link');
    await expect(page.locator('main button')).toBeVisible();
  }
  expect(writes).toEqual([]);
});
test('a double click accepts the offer once', async ({ page }) => {
  let accepts = 0;
  await page.route('**/v1/public/waitlist-offers/link/accept', async (route) => {
    accepts++;
    await route.fulfill({ json: { ...offer, status: 'booked' } });
  });
  await page.goto('/pl/wo/link');
  await page.locator('#offer-phone').fill('+48600111222');
  await page.getByRole('button', { name: 'Biorę ten termin' }).dblclick();
  await expect(page.locator('main [role=status]')).toContainText('Wizyta zarezerwowana');
  expect(accepts).toBe(1);
});
test('a slot lost during confirmation is no longer actionable', async ({ page }) => {
  await page.goto('/pl/wo/link');
  await page.locator('#offer-phone').fill('+48600111222');
  await page.route('**/v1/public/waitlist-offers/link', (route) =>
    route.fulfill({ json: { ...offer, status: 'missed' } }),
  );
  await page.route('**/v1/public/waitlist-offers/link/accept', (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } }),
  );
  await page.getByRole('button', { name: 'Biorę ten termin' }).click();
  await expect(page.locator('main [role=status]')).toContainText('Czas na odpowiedź minął');
  await expect(page.locator('main button')).toHaveCount(0);
});
