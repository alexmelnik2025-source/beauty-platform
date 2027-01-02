import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/**
 * Automation (owner 08.12.2026, AU-C1/C2/C6/C7/C9): the salon's own alerts in «Powiadomienia»
 * and their switches («Ustawienia powiadomień»). The alerts are made by a timer on the server
 * (tested in apps/api/test/staff-alerts.spec.ts); here the feed rows are stand-ins, the
 * settings are the real API.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `staff-alerts-${run}@example.com`;
const PHONE = { width: 390, height: 844 };

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

test.use({ viewport: PHONE });

test('alerts in the feed and their switches', async ({ page, request }) => {
  await json(
    await request.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, name: 'Aleksander Owner' },
    }),
  );
  const mail = await waitForEmail(OWNER, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await request.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', {
      headers: owner,
      data: { name: `Alerty ${run}` },
    }),
  );
  const location = await json<{ id: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: `Alerty ${run}`,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );

  const visitId = '0193b7a0-0000-7000-8000-000000000001';
  const row = (
    type: string,
    data: Record<string, unknown>,
    appointmentId: string | null = null,
  ) => ({
    id: `0193b7a0-0000-7000-8000-${String(Math.random()).slice(2, 14).padEnd(12, '0')}`,
    organizationId: org.id,
    type,
    appointmentId,
    read: false,
    createdAt: new Date().toISOString(),
    data: { locationId: location.id, date: '2026-12-10', time: '08:30', ...data },
  });
  await page.route('**/v1/me/notifications?**', (route) =>
    route.fulfill({
      json: [
        row('summary.morning', {
          summary: {
            visits: 3,
            byStaff: [
              { staffName: 'Kasia', visits: 2 },
              { staffName: 'Ola', visits: 1 },
            ],
            newClients: 1,
            wishes: [
              {
                time: '10:00',
                staffName: 'Kasia',
                customerName: 'Jan Nowak',
                mood: 'quiet',
                drink: 'coffee',
              },
            ],
          },
          products: ['Pomada ×2'],
        }),
        row('visits.unclosed', {
          time: '22:00',
          visits: [
            {
              appointmentId: visitId,
              time: '14:00',
              staffName: 'Kasia',
              serviceName: 'Strzyżenie',
              customerName: 'Jan Nowak',
            },
          ],
        }),
        row('shop.low_stock', {
          productId: visitId,
          productName: 'Pomada Matowa',
          stock: 1,
          threshold: 2,
        }),
        row('shop.order_new', {
          order: {
            id: visitId,
            number: '#1A2B3C4D',
            pickup: { date: '2026-12-11', time: '14:30' },
          },
        }),
        row('review.new', {}),
        row('review.private', {}),
        row('shop.sync_failed', { errorCode: 'BASE_ERROR', failures: 2 }),
        row(
          'appointment.awaiting_approval',
          {
            start: '2026-12-10T09:00:00.000Z',
            time: '10:00',
            serviceName: 'Strzyżenie',
            staffName: 'Kasia',
            customerName: 'Anna',
            by: 'client',
            waitingHours: 2,
          },
          visitId,
        ),
      ],
    }),
  );

  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(OWNER);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app(?!\/onboarding)/);
  await page.goto('/pl/app/notifications');

  const list = page.locator('ul.list');
  await expect(list.getByText('Plan dnia')).toBeVisible();
  await expect(
    list.getByText('Wizyty: 3 (Kasia 2, Ola 1) · Nowi klienci: 1', { exact: false }),
  ).toBeVisible();
  await expect(list.getByText('Woli ciszę, Kawa', { exact: false })).toBeVisible();
  await expect(list.getByText('Przygotuj: Pomada ×2')).toBeVisible();
  await expect(list.getByText('Niezamknięte wizyty: 1')).toBeVisible();
  await expect(list.getByRole('link', { name: /14:00 · Jan Nowak/ })).toHaveAttribute(
    'href',
    `/pl/app/calendar?date=2026-12-10&visit=${visitId}`,
  );
  await expect(list.getByText('Pomada Matowa · zostało 1 szt. (próg 2)')).toBeVisible();
  await expect(list.getByText('2 nieudane próby z rzędu · błąd BASE_ERROR')).toBeVisible();
  await expect(list.getByRole('link', { name: 'Ustawienia sklepu' })).toHaveAttribute(
    'href',
    '/pl/app/shop/settings',
  );
  await expect(list.getByText('Nowe zamówienie')).toBeVisible();
  await expect(list.getByText(/#1A2B3C4D · Odbiór: .*14:30/)).toBeVisible();
  await expect(list.getByRole('link', { name: 'Zamówienia' })).toHaveAttribute(
    'href',
    '/pl/app/shop/orders',
  );
  await expect(list.getByText('Rezerwacja czeka na akceptację')).toBeVisible();
  for (const title of ['Nowa opinia', 'Nowa prywatna wiadomość']) {
    const alert = list.getByRole('listitem').filter({ hasText: title });
    await expect(alert.getByRole('link', { name: 'Opinie klientów' })).toHaveAttribute(
      'href',
      '/pl/app/reviews',
    );
  }
  await shot(page, 'automation-feed');

  // «Ustawienia powiadomień»: folded; everything on; a switch saved stays after a reload.
  await page.getByText('Ustawienia powiadomień').click();
  const morning = page.getByRole('checkbox', { name: /Plan dnia o 8:30/ });
  await expect(morning).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /O 22:00/ })).toBeChecked();
  await page.getByLabel('Przypomnij po').selectOption('4');
  await morning.uncheck();
  const reviews = page.getByRole('checkbox', { name: /Nowe opinie i prywatne wiadomości/ });
  await expect(reviews).toBeChecked();
  await reviews.uncheck();
  await page.getByRole('button', { name: 'Zapisz' }).click();
  await expect(page.getByText('Zapisano.')).toBeVisible();
  await shot(page, 'automation-settings');
  const saved = await json<{
    morningSummary: boolean;
    newReviews: boolean;
    awaitingApprovalHours: number;
  }>(
    await request.get(`/v1/organizations/${org.id}/locations/${location.id}/staff-alert-settings`, {
      headers: owner,
    }),
  );
  expect(saved).toMatchObject({
    morningSummary: false,
    newReviews: false,
    awaitingApprovalHours: 4,
  });
});
