import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const PASSWORD = 'jz-test-password-2026';
const OWNER = 'jz-' + crypto.randomUUID() + '@example.com';
const OWNER_IP = freshAddress();
const SALON = 'Salon JZ ' + crypto.randomUUID();
async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: OWNER_IP,
      data: { email, password: PASSWORD, name },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
  await json(
    await api.post('/v1/auth/verify-email', {
      headers: OWNER_IP,
      data: { token: decodeURIComponent(token!) },
    }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: OWNER_IP,
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

/** A small photo drawn in the browser (like the one a phone would send after shrinking). */
async function drawnPhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 400;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createLinearGradient(0, 0, 320, 400);
    gradient.addColorStop(0, '#c8a46a');
    gradient.addColorStop(1, '#1d1d1b');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 320, 400);
    ctx.fillStyle = '#ffffff';
    ctx.font = '40px sans-serif';
    ctx.fillText('FADE', 100, 210);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!;
  });
  return Buffer.from(base64, 'base64');
}

test('profile reaches 100% and the client sees the cover, service photo and portfolio', async ({
  page,
  request,
}) => {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: 'GESTALT' } }),
  );
  const location = await json<{ id: string; slug: string; version: number }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: SALON,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  await json(
    await request.patch(base, {
      headers: owner,
      data: {
        version: location.version,
        description: 'Studio fryzur',
        latitude: 52.23,
        longitude: 21.01,
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna.',
        privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest GESTALT.',
      },
    }),
  );
  const service = await json<{ id: string }>(
    await request.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie fade', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  const staff = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  await json(
    await request.put(`${base}/staff/${staff.id}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      },
    }),
  );

  const buffer = await drawnPhoto(page);
  const photo = { name: 'salon.jpg', mimeType: 'image/jpeg', buffer };
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addInitScript(() => {
    document.addEventListener(
      'DOMContentLoaded',
      () => (document.documentElement.style.fontSize = '130%'),
    );
  });
  await page.setExtraHTTPHeaders(OWNER_IP);
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(OWNER);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/app\/calendar/);
  const card = page.getByRole('region', { name: 'Uzupełnij profil' });
  await expect(card.getByRole('progressbar')).toHaveAttribute('value', '44');
  await page.goto('/pl/app/settings?s=salon');
  await expect(card.getByRole('heading', { name: 'Profil salonu: 44 %' })).toBeVisible();
  await expect(card.getByRole('link')).toHaveCount(5);
  const done = card.locator('details');
  await expect(done.getByText('Opis salonu')).toBeHidden();
  await expect(done.locator('summary')).toContainText('Gotowe: 4');
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await card.scrollIntoViewIfNeeded();
    const bounds = await card.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `e2e/screenshots/lb-profile-${width}.png` });
  }
  await done.locator('summary').click();
  await expect(done.getByText('Opis salonu')).toBeVisible();
  await expect(done.getByRole('listitem')).toHaveCount(4);
  await expect(done.getByRole('link')).toHaveCount(0);
  await page.goto('/pl/app/calendar');
  const imagesLink = card.getByRole('link', { name: 'Zdjęcia usług Dodaj' });
  await expect(imagesLink).toBeHidden();
  await card.locator('summary').first().click();
  await imagesLink.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Dodaj zdjęcie', { exact: true }).setInputFiles(photo);
  await expect(dialog.getByAltText('Strzyżenie fade')).toBeVisible();
  await page.goto('/pl/app/team');
  await page.getByRole('button', { name: /Kasia/ }).first().click();
  await dialog.getByLabel('Dodaj zdjęcie').setInputFiles(photo);
  await expect(dialog.locator('.staff-photo img')).toBeVisible();
  const portfolio = dialog
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Przykłady prac' }) });
  await portfolio.getByLabel('Podpis').fill('Fade JZ');
  await portfolio.getByLabel('Dodaj pracę').setInputFiles(photo);
  await expect(portfolio.getByText('Fade JZ · Strzyżenie fade')).toBeVisible();
  await page.goto('/pl/app/settings?s=salon');
  const gallery = page.locator('#salon-photos');
  await expect(gallery.getByLabel('Dodaj zdjęcia')).toBeEnabled();
  const files = await page.evaluateHandle(
    (bytes) => {
      const transfer = new DataTransfer();
      for (const name of ['front.jpg', 'inside.jpg', 'desk.jpg']) {
        transfer.items.add(new File([Uint8Array.from(bytes)], name, { type: 'image/jpeg' }));
      }
      return transfer;
    },
    [...buffer],
  );
  await gallery.dispatchEvent('drop', { dataTransfer: files });
  await files.dispose();
  await expect(gallery.locator('li')).toHaveCount(3);
  const cover = await gallery.locator('li img').nth(1).getAttribute('src');
  await gallery.getByRole('button', { name: 'Ustaw jako okładkę' }).first().click();
  await expect(gallery.locator('li img').first()).toHaveAttribute('src', cover!);
  const profile = await json<Record<string, boolean>>(
    await request.get(base + '/photos/profile', { headers: owner }),
  );
  expect(Object.values(profile)).toEqual(Array(9).fill(true));
  await expect(card).toHaveCount(0);
  const refreshed = page.waitForResponse(
    (response) => response.url().endsWith(base + '/photos/profile') && response.ok(),
  );
  await page.goto('/pl/app/calendar');
  await refreshed;
  await expect(card).toHaveCount(0);
  await page.goto('/pl/b/' + location.slug);
  await expect(page.locator('.service-card img').first()).toBeVisible();
  await page.getByTestId('salon-more').locator('summary').first().click();
  await expect(page.locator('.salon-photos img').first()).toHaveAttribute('src', cover!);
  await page.getByRole('button', { name: 'Fade JZ' }).click();
  await expect(page.getByRole('dialog')).toContainText('Strzyżenie fade');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
