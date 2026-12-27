import { expect, test, type Page } from '@playwright/test';

test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 320, height: 740 } });

const open = (until: string) => 'Otwarte · do ' + until;
const later = (at: string) => 'Zamknięte · otwarcie o ' + at;
const closed = 'Zamknięte';
type Hours = { start: string; end: string }[];

async function visit(
  page: Page,
  path: string,
  time: string,
  timezone: string,
  date: string,
  intervals: Hours,
  tomorrow?: Hours,
) {
  const salon = {
    slug: 'e096',
    name: 'E096',
    timezone,
    languages: [],
    latitude: null,
    longitude: null,
    distanceKm: null,
    rating: null,
    reviewCount: 0,
    priceFromGrosze: null,
    currency: 'PLN',
    city: 'City',
    addressLine: 'Street',
    postalCode: '123',
  };
  await page.clock.install({ time: new Date(time) });
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  const midnight = Date.parse(date + 'T15:00:00Z'); // Tokyo
  async function today() {
    if (tomorrow && (await page.evaluate(() => Date.now())) >= midnight)
      return { date: '2026-01-06', intervals: tomorrow };
    return { date, intervals };
  }
  await page.route('**/v1/public/locations?*', async (r) =>
    r.fulfill({
      json: {
        items: [{ ...salon, todayHours: (await today()).intervals }],
        total: 1,
        openNowCount: 0,
        specialtyCounts: {},
        languageCounts: {},
        pageCount: 1,
      },
    }),
  );
  await page.route('**/v1/public/locations/e096', async (r) =>
    r.fulfill({
      json: {
        ...salon,
        staff: [],
        services: [],
        categories: [],
        photos: [],
        todayHours: await today(),
        openingHours: tomorrow ? [{ weekday: 2, intervals: tomorrow }] : [],
      },
    }),
  );
  await page.goto(path);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const status = page.locator('.open-status').first();
  if (!intervals.length && !tomorrow && path.includes('/b/')) {
    await expect(page.getByTestId('salon-more')).toBeVisible();
  } else await expect(status).toBeVisible();
  return status;
}

for (const path of ['/pl/salons', '/pl/b/e096', '/pl']) {
  test(path + ' Warsaw skips nonexistent opening times', async ({ page }) => {
    const status = await visit(page, path, '2026-03-29T00:59:00Z', 'Europe/Warsaw', '2026-03-29', [
      { start: '02:05', end: '02:15' },
      { start: '02:30', end: '04:00' },
    ]);
    await expect(status).toHaveText(later('03:00'));
    await page.clock.fastForward(60000);
    await expect(status).toHaveText(open('04:00'));
  });
  test(path + ' Warsaw repeats the 02 hour', async ({ page }) => {
    const status = await visit(page, path, '2026-10-25T00:59:00Z', 'Europe/Warsaw', '2026-10-25', [
      { start: '02:30', end: '04:00' },
    ]);
    await expect(status).toHaveText(open('04:00'));
    await page.clock.fastForward(60000);
    await expect(status).toHaveText(later('02:30'));
    await page.clock.fastForward(30 * 60000);
    await expect(status).toHaveText(open('04:00'));
  });
  test(path + ' Tokyo overnight shift on two local dates', async ({ page }) => {
    const status = await visit(
      page,
      path,
      '2026-01-05T14:59:00Z',
      'Asia/Tokyo',
      '2026-01-05',
      [{ start: '22:00', end: '24:00' }],
      [{ start: '00:00', end: '02:00' }],
    );
    await expect(status).toHaveText(open('północy'));
    await page.clock.fastForward(60000);
    await expect(status).toHaveText(open('02:00'));
  });
  test(path + ' New York closes while the page stays open', async ({ page }) => {
    const status = await visit(
      page,
      path,
      '2026-01-05T21:59:00Z',
      'America/New_York',
      '2026-01-05',
      [{ start: '09:00', end: '17:00' }],
    );
    await expect(status).toHaveText(open('17:00'));
    await page.clock.fastForward(60000);
    await expect(status).toHaveText(closed);
  });

  test(path + ' no working hours', async ({ page }) => {
    const status = await visit(
      page,
      path,
      '2026-01-05T12:00:00Z',
      'Europe/Warsaw',
      '2026-01-05',
      [],
    );
    if (path.includes('/b/')) await expect(status).toHaveCount(0);
    else await expect(status).toHaveText(closed);
  });
  test(path + ' closed all day with hours tomorrow', async ({ page }) => {
    const status = await visit(
      page,
      path,
      '2026-01-05T12:00:00Z',
      'Asia/Tokyo',
      '2026-01-05',
      [],
      [{ start: '09:00', end: '17:00' }],
    );
    await expect(status).toHaveText(
      path.includes('/b/') ? 'Zamknięte · otwarcie: jutro, 09:00' : closed,
    );
  });
}
