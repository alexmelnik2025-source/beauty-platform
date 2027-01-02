import type { PublicSalon, PublicSalonDirectory } from '@beauty/api-client';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

/**
 * Task 160: the client app's "Znajdź salon" opens on a map (OpenStreetMap tiles). Language chips
 * carry the number of places ("🇺🇦 UA (1)"), the kind of place is the second filter; a marker
 * opens a small card (how many specialists speak the language, "Umów") → the salon's page.
 * Screenshots 160–160d.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const PHONE = { width: 390, height: 844 };
const BARBER = `Mapa Barber ${run}`;
const NAILS = `Mapa Paznokcie ${run}`;

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function owner(api: APIRequestContext): Promise<Record<string, string>> {
  const email = `map-${run}@example.com`;
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name: 'Aleksander Owner' },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    // Logins too are limited per address (30 in 15 minutes): one of its own.
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

async function salon(
  api: APIRequestContext,
  auth: Record<string, string>,
  name: string,
  place: { latitude: number; longitude: number },
  team: { name: string; languages: string[]; specialties: string[] }[],
): Promise<string> {
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers: auth, data: { name } }),
  );
  const location = await json<{ id: string; slug: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: auth,
      data: {
        name,
        addressLine: 'ul. Mapowa 1',
        city: 'Aleksandrów Kujawski',
        postalCode: '87-700',
        state: null,
        ...place,
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: `# Prywatność\n\nAdministratorem danych jest ${name}.`,
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = await json<{ id: string }>(
    await api.post(`${base}/services`, {
      headers: auth,
      data: { name: 'Usługa', durationMinutes: 30, priceGrosze: 5000 },
    }),
  );
  for (const member of team) {
    await json(
      await api.post(`${base}/staff`, {
        headers: auth,
        data: {
          displayName: member.name,
          languages: member.languages,
          specialties: member.specialties,
          serviceIds: [service.id],
        },
      }),
    );
  }
  return location.slug;
}

test('the client app switches from the catalogue list to a map with language and kind-of-place chips', async ({
  browser,
  request,
}) => {
  const auth = await owner(request);
  const barberSlug = await salon(request, auth, BARBER, { latitude: 52.8669, longitude: 18.6958 }, [
    { name: 'Taras', languages: ['uk', 'pl'], specialties: ['barber'] },
    { name: 'Oksana', languages: ['uk'], specialties: ['barber'] },
    { name: 'Piotr', languages: ['pl'], specialties: ['barber'] },
  ]);
  await salon(request, auth, NAILS, { latitude: 52.8742, longitude: 18.7031 }, [
    { name: 'Ania', languages: ['pl'], specialties: ['nails'] },
  ]);

  const clientApp = await serveApp('mobile-client');
  const phone = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
  });
  try {
    const app = await phone.newPage();
    await app.goto(clientApp.url);
    await app.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).click();
    await expect(app.getByRole('heading', { name: 'Znajdź salon' })).toBeVisible();
    await expect(app.getByRole('article', { name: BARBER })).toBeVisible();
    await app.getByRole('button', { name: 'Mapa', exact: true }).click();
    await expect(app.getByRole('region', { name: 'Mapa salonów' })).toBeVisible();
    await expect(app.getByRole('button', { name: 'Lista', exact: true })).toBeVisible();
    await expect(app.getByRole('button', { name: `Salon na mapie: ${BARBER}` })).toBeVisible();
    await expect(app.getByRole('button', { name: `Salon na mapie: ${NAILS}` })).toBeVisible();
    await app.getByTestId('catalog-filters').click();
    await expect(app.getByRole('button', { name: /^ukraiński \(\d+\)$/ })).toContainText('UA (');
    await shot(app, '160-client-app-catalogue-map');

    // Ukrainian: the nail salon leaves the map; the barber's marker says 2 specialists speak it.
    await app.getByRole('button', { name: /^ukraiński \(\d+\)$/ }).click();
    await app.getByRole('button', { name: /^Pokaż wyniki/ }).click();
    await expect(app.getByRole('button', { name: `Salon na mapie: ${NAILS}` })).toHaveCount(0);
    const marker = app.getByRole('button', { name: `Salon na mapie: ${BARBER}` });
    await expect(marker).toHaveText('2');
    await marker.click();
    const card = app.getByRole('region', { name: BARBER });
    await expect(card).toContainText('Specjaliści mówiący — ukraiński: 2');
    await expect(card).toContainText(/Usługi od 50\s*zł/);
    await expect(card).toContainText(/Dziś (są wolne terminy|brak wolnych terminów)/);
    await shot(app, '160a-client-app-map-card');

    // Task 192: Ukrainian or Polish - both salons; a specialist counts once.
    await app.getByTestId('catalog-filters').click();
    await app.getByRole('button', { name: /^polski \(\d+\)$/ }).click();
    await expect(app.getByRole('button', { name: /^polski \(\d+\)$/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await app.getByRole('button', { name: /^Pokaż wyniki/ }).click();
    await expect(app.getByRole('button', { name: `Salon na mapie: ${NAILS}` })).toHaveText('1');
    await expect(app.getByRole('button', { name: `Salon na mapie: ${BARBER}` })).toHaveText('3');
    await shot(app, '192a-client-app-languages-or');
    await app.getByTestId('catalog-filters').click();
    await app.getByRole('button', { name: 'Wyczyść' }).click();
    await expect(app.getByRole('button', { name: /^Wszystkie języki/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // The kind of place: nails only (with every language).
    await app.getByRole('button', { name: /^Manicure i pedicure \(\d+\)$/ }).click();
    await app.getByRole('button', { name: /^Pokaż wyniki/ }).click();
    await expect(app.getByRole('button', { name: `Salon na mapie: ${NAILS}` })).toBeVisible();
    await expect(app.getByRole('button', { name: `Salon na mapie: ${BARBER}` })).toHaveCount(0);
    await shot(app, '160b-client-app-map-nails');

    // The list view, and "Umów" on the card opens the salon's page.
    await app.getByRole('button', { name: 'Lista', exact: true }).click();
    await expect(app.getByRole('region', { name: 'Mapa salonów' })).toHaveCount(0);
    await expect(app.getByRole('article', { name: NAILS })).toBeVisible();
    await shot(app, '160c-client-app-list');
    await app.getByRole('button', { name: 'Mapa', exact: true }).click();
    await app.getByRole('button', { name: `Salon na mapie: ${NAILS}` }).click();
    await app
      .getByRole('region', { name: NAILS })
      .getByRole('button', { name: 'Umów wizytę' })
      .click();
    await expect(app.getByRole('heading', { name: NAILS })).toBeVisible();

    // Task 160c: the site's catalogue has the kind-of-place chips too, with their numbers.
    const site = await phone.newPage();
    await site.goto('/pl/salons');
    // Task Q5: the kinds are folded into "Kategoria ▾" in the one row of filters.
    const kindMenu = site.getByTestId('filter-kind').locator(':scope > summary');
    const kinds = site.getByRole('group', { name: 'Rodzaj salonu' });
    await kindMenu.click();
    await kinds.getByRole('button', { name: /^Manicure i pedicure \(\d+\)$/ }).click();
    // One kind at a time: the list folds back, the row names the chosen kind.
    await expect(kindMenu).toHaveText('Manicure i pedicure ▾');
    await expect(site.getByRole('article', { name: NAILS })).toBeVisible();
    await expect(site.getByRole('article', { name: BARBER })).toHaveCount(0);
    await shot(site, '160d-catalogue-kinds');
    await kindMenu.click();
    await expect(
      kinds.getByRole('button', { name: /^Manicure i pedicure \(\d+\)$/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    await shot(site, 'q5-catalogue-kind-menu');
    await kinds.getByRole('button', { name: 'Wszystkie', exact: true }).click();
    await expect(kindMenu).toHaveText('Kategoria ▾');

    // Task 160c: Polish chosen in the catalogue - on the salon's page Polish speakers come first
    // (the salon's order is Taras, Oksana, Piotr; Oksana speaks only Ukrainian).
    await site.getByTestId('filter-language').locator(':scope > summary').click();
    await site.getByRole('button', { name: /^polski \(\d+\)$/ }).click();
    await site.goto(`/pl/b/${barberSlug}`);
    await site
      .getByRole('button', { name: /Usługa/ })
      .first()
      .click();
    await expect(site.getByRole('button', { name: /^Piotr/ })).toBeVisible();
    const top = async (name: RegExp) => (await site.getByRole('button', { name }).boundingBox())!.y;
    expect(await top(/^Piotr/)).toBeLessThan(await top(/^Oksana/));
    expect(await top(/^Taras/)).toBeLessThan(await top(/^Piotr/));
    await shot(site, '160e-booking-speakers-first');
  } finally {
    await phone.close();
    clientApp.server.close();
  }
});

test('both salons at the same address can be selected on the 320px app map', async ({
  browser,
}) => {
  const address = {
    addressLine: 'ul. Mapowa 1',
    city: 'Aleksandrów Kujawski',
    postalCode: '87-700',
    state: null,
    latitude: 52.8669,
    longitude: 18.6958,
    languages: ['pl'],
    currency: 'PLN',
    priceFromGrosze: 5000,
    staffSpeaking: null,
    specialties: ['barber'],
    photoUrl: null,
    distanceKm: null,
    priceServiceName: null,
    rating: null,
    reviewCount: 0,
    timezone: 'Europe/Warsaw',
    todayHours: [],
  } satisfies Omit<PublicSalon, 'name' | 'slug'>;
  const items = [
    { ...address, name: 'Salon Parter', slug: 'wspolny-adres-parter' },
    { ...address, name: 'Salon Piętro', slug: 'wspolny-adres-pietro' },
  ];
  const directory: PublicSalonDirectory = {
    items,
    languageCounts: { pl: 2 },
    specialtyCounts: { barber: 2 },
    openNowCount: 0,
    page: 1,
    pageSize: items.length,
    total: items.length,
    pageCount: 1,
    correctedQuery: null,
  };

  const preview = await serveApp('mobile-client');
  const phone = await browser.newContext({
    viewport: { width: 320, height: 700 },
    isMobile: true,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
  });
  try {
    const app = await phone.newPage();
    await app.route('**/v1/public/locations?*', (route) => route.fulfill({ json: directory }));
    await app.route('**/v1/public/locations/wspolny-adres-*/free-today', (route) =>
      route.fulfill({ json: { date: new Date().toISOString().slice(0, 10), staffIds: [] } }),
    );
    await app.goto(preview.url);
    await app.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).click();
    await app.getByRole('button', { name: 'Mapa', exact: true }).click();
    await expect(app.getByRole('button', { name: /^Salon na mapie: Salon / })).toHaveCount(2);
    for (const { name } of items) {
      await app.getByRole('button', { name: `Salon na mapie: ${name}`, exact: true }).click();
      await expect(app.getByRole('region', { name, exact: true })).toBeVisible();
    }
  } finally {
    await phone.close();
    preview.server.close();
  }
});
