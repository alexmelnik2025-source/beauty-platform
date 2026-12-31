import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return (response.status() === 204 ? undefined : await response.json()) as T;
}

async function createSalons(api: APIRequestContext, query: string, near: string, far: string) {
  const email = `owner-${query}@example.com`;
  const password = randomUUID();
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name: 'Anna Nowak' },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await json(await api.post('/v1/auth/verify-email', { data: { token } }));
  const { accessToken } = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: `Bearer ${accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers, data: { name: query } }),
  );
  const locations = `/v1/organizations/${org.id}/locations`;
  for (const [name, latitude, priceGrosze, language] of [
    [far, 51.2, 5000, 'pl'],
    [near, 52.231, 0, 'uk'],
    [`Bez zespołu ${query}`, 52.23, 5000, null],
  ] as const) {
    const { id } = await json<{ id: string }>(
      await api.post(locations, {
        headers,
        data: {
          name,
          latitude,
          longitude: 21.0122,
          addressLine: 'Mapowa 1',
          city: 'Warszawa',
          postalCode: '00-001',
          onlineBookingEnabled: true,
          bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
          privacyPolicy: `# Prywatność\n\nAdministratorem danych jest ${name}.`,
        },
      }),
    );
    const base = `${locations}/${id}`;
    const service = await json<{ id: string }>(
      await api.post(`${base}/services`, {
        headers,
        data: {
          name: 'Strzyżenie',
          durationMinutes: 30,
          priceGrosze,
        },
      }),
    );
    if (language) {
      await json(
        await api.post(`${base}/staff`, {
          headers,
          data: {
            displayName: 'Ola',
            languages: [language],
            serviceIds: [service.id],
          },
        }),
      );
    }
  }
}

async function signIn(api: APIRequestContext, email: string) {
  await json(
    await api.post('/v1/client/auth/code', {
      headers: freshAddress(),
      data: { email, locale: 'pl' },
    }),
  );
  const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
  const code = /\b(\d{6})\b/.exec(mail.text)![1]!;
  return json<{ token: string }>(
    await api.post('/v1/client/auth/verify', {
      headers: freshAddress(),
      data: { email, code, clientType: 'mobile' },
    }),
  );
}

test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  geolocation: { latitude: 52.2297, longitude: 21.0122 },
  permissions: ['geolocation'],
});

test('client filters nearby salons, opens a free service salon from the map and manages favorites at 200%', async ({
  page,
  request,
}) => {
  const query = 'j026' + Date.now().toString(36);
  const near = `Zielony ${query} ${'Studio urody '.repeat(6).trim()}`;
  const far = `Aroma ${query}`;
  await createSalons(request, query, near, far);
  const { token } = await signIn(request, `client-${query}@example.com`);
  await page.addInitScript((value) => localStorage.setItem('beauty.client.session', value), token);
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  const app = await serveApp('mobile-client');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(app.url);
    const start = button('Szukaj salonów i usług');
    const label = page.getByText('Szukaj salonów i usług', { exact: true });
    const fontSize = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    await expect(label).toBeVisible();
    const normal = await fontSize();
    const doubleText = async () => {
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await expect(label).toBeVisible();
      expect(await fontSize()).toBeCloseTo(normal * 2, 1);
    };
    await doubleText();
    await start.click();
    const search = page.getByRole('searchbox');
    await search.fill(query + 'xyz');
    await expect(page.getByText('Nic nie znaleziono. Zmień wyszukiwanie.')).toBeVisible();
    await search.fill(query);
    const cards = page.getByRole('article');
    await expect(page.getByText('Znalezione salony: 2')).toBeVisible();
    await expect(cards.first()).toHaveAccessibleName(far);
    await expect(cards.first()).toContainText('Usługi od 50 zł');
    await expect(cards.nth(1)).toHaveAccessibleName(near);
    await page.getByTestId('catalog-filters').click();
    await button('W pobliżu').click();
    await expect(button('W pobliżu')).toHaveAttribute('aria-pressed', 'true');
    await button('Pokaż wyniki').click();
    await expect(cards.first()).toHaveAccessibleName(near);
    await expect(cards.first()).toContainText('0,1 km od Ciebie');
    await expect(cards.nth(1)).toHaveAccessibleName(far);
    await page.getByTestId('catalog-filters').click();
    await button('ukraiński (1)').click();
    await button('Pokaż wyniki').click();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAccessibleName(near);
    await button('Mapa').click();
    await page.getByRole('button', { name: `Salon na mapie: ${near}` }).click();
    await button(`Umów wizytę: ${near}`).click();
    await button('♡ Dodaj do ulubionych').click();
    await expect(button('Usuń z ulubionych')).toBeEnabled();
    await page.goto(app.url);
    await doubleText();
    await openClientTab(page, 'profile');
    await page.getByRole('tab', { name: 'Ulubione' }).click();
    await page
      .getByRole('article', { name: near })
      .getByRole('button', { name: 'Pokaż więcej' })
      .click();
    await button(`Usuń z ulubionych: ${near}`).click();
    await expect(page.getByText('Nie masz jeszcze ulubionych salonów.')).toBeVisible();
    const saved = await json<{ items: unknown[] }>(
      await request.get('/v1/client/favorites', { headers: { Authorization: `Bearer ${token}` } }),
    );
    expect(saved.items).toEqual([]);
  } finally {
    app.server.close();
  }
});
