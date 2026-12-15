import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 390, height: 844 }, locale: 'pl-PL' });

test('home shows recommended, recent and permitted nearby salons and opens a filtered catalog', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation'], { origin: app.url });
  await context.setGeolocation({ latitude: 52.23, longitude: 21.01 });
  await page.addInitScript(() =>
    localStorage.setItem(
      'beauty.catalog.recent',
      JSON.stringify([{ slug: 'recent', name: 'Studio Recent' }]),
    ),
  );
  const salon = {
    slug: 'rated',
    name: 'Studio Rated',
    city: 'Warszawa',
    addressLine: 'Długa 2',
    postalCode: '',
    rating: 4.7,
    reviewCount: 3,
    bookable: true,
    languages: ['pl'],
    specialties: ['barber'],
    currency: 'PLN',
    timezone: 'Europe/Warsaw',
    priceFromGrosze: 5000,
    todayHours: [],
  };
  await page.route('**/v1/public/locations?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const items = params.has('near')
      ? [{ ...salon, slug: 'near', name: 'Studio Near', distanceKm: 1 }]
      : [salon];
    return route.fulfill({
      json: {
        items,
        total: 1,
        page: 1,
        pageCount: 1,
        openNowCount: 0,
        languageCounts: { pl: 1 },
        specialtyCounts: { barber: 1 },
      },
    });
  });
  await page.goto(app.url);
  const recommended = page.getByRole('group', { name: pl.discovery.recommended, exact: true });
  await expect(recommended.getByRole('button', { name: salon.name })).toContainText('Długa 2');
  await expect(
    page
      .getByRole('group', { name: pl.catalog.recent })
      .getByRole('button', { name: 'Studio Recent' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: pl.catalog.near, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Studio Near' })).toBeVisible();
  const request = page.waitForRequest(
    (r) => new URL(r.url()).searchParams.get('specialty') === 'barber',
  );
  await page.getByRole('button', { name: pl.specialty.barber, exact: true }).click();
  await request;
  await expect(page.getByRole('article', { name: salon.name })).toBeVisible();
  await expect(page.getByRole('tab', { name: pl.navigation.home })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

for (const action of ['confirm', 'decline'] as const) {
  test('responds to a held waitlist time: ' + action, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-01-05T12:45:00Z'));
    const offer = {
      date: '2027-01-05',
      time: '13:45',
      staffName: 'Ola',
      needsPhone: true,
      durationMinutes: 30,
      expiresAt: '2027-01-05T13:00:00Z',
    };
    const entry = {
      id: 'offer',
      date: offer.date,
      serviceName: 'Cięcie',
      salon: { name: 'Studio', slug: 'studio', timezone: 'Europe/Warsaw' },
      status: 'offered',
      offer,
    };
    let waiting = true;
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'qy-test'));
    await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], openNowCount: 0 } }));
    await page.route('**/v1/client/me', (r) =>
      r.fulfill({ json: { id: 'qy', email: 'qy@example.test', locale: 'pl' } }),
    );
    await page.route('**/v1/client/waitlist', (r) =>
      r.fulfill({ json: { items: waiting ? [entry] : [] } }),
    );
    await page.route('**/v1/client/waitlist/offer/' + action, (r) => {
      expect(r.request().method()).toBe('POST');
      expect(r.request().postDataJSON()).toEqual(
        action === 'confirm' ? { phone: '+48600111222' } : {},
      );
      waiting = false;
      return r.fulfill({
        json: { ...entry, status: action === 'confirm' ? 'booked' : 'waiting', offer: null },
      });
    });
    await page.goto(app.url);
    await page.getByRole('tab', { name: pl.appTitle, exact: true }).click();
    await expect(page.getByText(/13:45 — potwierdź do 14:00/)).toBeVisible();
    await expect(page.getByText('Zostało 15 min · Ola')).toBeVisible();
    if (action === 'confirm')
      await page.getByRole('textbox', { name: pl.book.phone }).fill('600111222');
    const respond = page.getByRole('button', { name: pl.discovery[action], exact: true });
    await respond.click();
    await expect(respond).toHaveCount(0);
    expect(waiting).toBe(false);
  });
}
