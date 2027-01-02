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
import { searchFor } from './salon-search';

/**
 * Task 400: "Inne salony w pobliżu" at the end of a salon page. Four salons of one owner in
 * Gdańsk, Sopot and Zakopane: the Gdańsk salon's page lists Wrzeszcz (2,3 km) and Sopot, not
 * itself and not Zakopane (farther than 30 km); a name opens that salon's page (screenshot 400).
 * Tasks 402–403: "Ostatnio oglądane" on the client app's start screen (screenshot 402) and on
 * the home page (403) — the salons opened last on this device.
 * Task 401: the same at the end of a salon page in the client app; a tap opens that salon
 * (screenshot 401). The file name sorts after the specs that count every salon in the catalogue.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const PHONE = { width: 390, height: 844 };
const PREFIX = `Sąsiedzi ${run}`;

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function owner(api: APIRequestContext): Promise<Record<string, string>> {
  const email = `nearby-${run}@example.com`;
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
        addressLine: 'ul. Długa 1',
        city: 'Gdynia',
        postalCode: '80-001',
        latitude: place.latitude,
        // Repetitions share the catalogue. Move each set together to preserve its distances.
        longitude: place.longitude + test.info().repeatEachIndex,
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

test('a salon page lists the other salons nearby, nearest first', async ({ browser, request }) => {
  const auth = await owner(request);
  const team = [{ name: 'Kasia', languages: ['pl'], specialties: ['barber'] }];
  const main = await salon(
    request,
    auth,
    `${PREFIX} Główny`,
    { latitude: 54.352, longitude: 18.6466 },
    team,
  );
  await salon(request, auth, `${PREFIX} Wrzeszcz`, { latitude: 54.3722, longitude: 18.6383 }, team);
  await salon(request, auth, `${PREFIX} Sopot`, { latitude: 54.4416, longitude: 18.5601 }, team);
  await salon(request, auth, `${PREFIX} Zakopane`, { latitude: 49.2992, longitude: 19.9496 }, team);

  const phone = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
  });
  try {
    const page = await phone.newPage();
    await page.goto(`/pl/b/${main}`);
    const section = page.getByRole('region', { name: 'Inne salony w pobliżu' });
    await expect(section).toBeVisible();
    const cards = section.getByRole('article');
    const wrzeszcz = section.getByRole('article', { name: `${PREFIX} Wrzeszcz` });
    await expect(wrzeszcz).toContainText('2,3 km stąd');
    await expect(section.getByRole('article', { name: `${PREFIX} Sopot` })).toBeVisible();
    await expect(section.getByRole('article', { name: `${PREFIX} Zakopane` })).toHaveCount(0);
    await expect(section.getByRole('article', { name: `${PREFIX} Główny` })).toHaveCount(0);
    expect(await cards.count()).toBeLessThanOrEqual(3);
    await section.scrollIntoViewIfNeeded();
    await shot(page, '400-salon-nearby');

    await wrzeszcz.getByRole('link', { name: `${PREFIX} Wrzeszcz` }).click();
    await expect(page.getByRole('heading', { level: 1, name: `${PREFIX} Wrzeszcz` })).toBeVisible();
    // From Wrzeszcz, Główny is the nearest.
    await expect(
      page
        .getByRole('region', { name: 'Inne salony w pobliżu' })
        .getByRole('article', { name: `${PREFIX} Główny` }),
    ).toContainText('2,3 km stąd');

    // On the salon's own site (embed) the client stays with this salon.
    await page.goto(`/pl/b/${main}?embed=1`);
    await expect(page.getByRole('heading', { level: 1, name: `${PREFIX} Główny` })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Inne salony w pobliżu' })).toHaveCount(0);

    // Task 403: "Ostatnio oglądane" on the home page — newest first, not the embed window.
    await page.goto('/pl');
    const recent = page.getByRole('region', { name: 'Ostatnio oglądane' });
    await expect(recent.getByRole('link')).toHaveText([`${PREFIX} Wrzeszcz`, `${PREFIX} Główny`]);
    await recent.scrollIntoViewIfNeeded();
    await shot(page, '403-home-recent');
    // Task 414: "Wyczyść listę" forgets them on this device.
    await recent.getByRole('button', { name: 'Wyczyść listę' }).click();
    await expect(recent).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('region', { name: 'Ostatnio oglądane' })).toHaveCount(0);
    await page.goto(`/pl/b/${main}`);
    await expect(page.getByRole('heading', { level: 1, name: `${PREFIX} Główny` })).toBeVisible();

    // Task 401: the client app.
    const clientApp = await serveApp('mobile-client');
    try {
      const app = await phone.newPage();
      await app.goto(clientApp.url);
      await app.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).click();
      await searchFor(
        app.getByLabel('Czego szukasz? Usługa, salon, miasto lub ulica'),
        `${PREFIX} Główny`,
      );
      await app
        .getByRole('article', { name: `${PREFIX} Główny` })
        .getByRole('button', { name: 'Zobacz salon' })
        .click();
      await expect(app.getByRole('heading', { name: `${PREFIX} Główny` })).toBeVisible();
      const title = app.getByRole('heading', { name: 'Inne salony w pobliżu' });
      await title.scrollIntoViewIfNeeded();
      await expect(title).toBeVisible();
      const near = app.getByRole('link', { name: `${PREFIX} Wrzeszcz` });
      await expect(near).toContainText('2,3 km stąd');
      await expect(app.getByRole('link', { name: `${PREFIX} Sopot` })).toBeVisible();
      await expect(app.getByRole('link', { name: `${PREFIX} Zakopane` })).toHaveCount(0);
      await shot(app, '401-client-app-salon-nearby');
      await near.click();
      await expect(app.getByRole('heading', { name: `${PREFIX} Wrzeszcz` })).toBeVisible();
      // The heading shows the name before the salon has loaded; the salon is remembered only
      // once it has — wait for that before reloading (the reload raced it on CI).
      await expect
        .poll(() => app.evaluate(() => localStorage.getItem('beauty.catalog.recent') ?? ''))
        .toContain(`${PREFIX} Wrzeszcz`);

      // Task 402: the start screen remembers the salons opened on this device, newest first.
      await app.reload();
      const recentApp = app.getByRole('group', { name: 'Ostatnio oglądane' });
      const cards = recentApp.getByRole('button', { name: new RegExp(PREFIX) });
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0)).toHaveAccessibleName(`${PREFIX} Wrzeszcz`);
      await expect(cards.nth(0)).toContainText(`${PREFIX} Wrzeszcz`);
      await expect(cards.nth(1)).toHaveAccessibleName(`${PREFIX} Główny`);
      await expect(cards.nth(1)).toContainText(`${PREFIX} Główny`);
      await shot(app, '402-client-app-recent');
      await recentApp.getByRole('button', { name: `${PREFIX} Główny` }).click();
      await expect(app.getByRole('heading', { name: `${PREFIX} Główny` })).toBeVisible();
      // The title can appear before this revisit moves Główny to the front of storage.
      await expect
        .poll(() =>
          app.evaluate(
            () => JSON.parse(localStorage.getItem('beauty.catalog.recent') ?? '[]')[0]?.slug,
          ),
        )
        .toBe(main);

      // Task 414: the directory response can insert "Otwarte teraz" above the clear button.
      // Główna reads the count with its "recommended" (best rated) salons.
      const directory = app.waitForResponse('**/v1/public/locations?page=1&pageSize=6&sort=rating');
      await app.reload();
      const response = await directory;
      expect(response.ok()).toBeTruthy();
      const { openNowCount } = (await response.json()) as { openNowCount: number };
      if (openNowCount > 0) {
        await expect(
          app.getByRole('button', { name: `Otwarte teraz (${openNowCount})`, exact: true }),
        ).toBeVisible();
      }
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0)).toHaveAccessibleName(`${PREFIX} Główny`);
      await expect(cards.nth(0)).toContainText(`${PREFIX} Główny`);
      await expect(cards.nth(1)).toHaveAccessibleName(`${PREFIX} Wrzeszcz`);
      await expect(cards.nth(1)).toContainText(`${PREFIX} Wrzeszcz`);
      await recentApp.getByRole('button', { name: 'Wyczyść', exact: true }).click();
      await expect(recentApp).toHaveCount(0);
      await expect
        .poll(() => app.evaluate(() => localStorage.getItem('beauty.catalog.recent')))
        .toBe('[]');
      await app.reload();
      await expect(
        app.getByRole('button', { name: 'Szukaj salonów i usług', exact: true }).first(),
      ).toBeVisible();
      await expect(recentApp).toHaveCount(0);
      await app.close();
    } finally {
      clientApp.server.close();
    }
  } finally {
    await phone.close();
  }
});
