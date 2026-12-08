import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/**
 * Automation, part 2 (owner 08.12.2026, AU-C4/C8/C10): «Podsumowanie miesiąca» and «Twoje
 * rozliczenie» in the feed, the «Moje rozliczenie» page, and the switch of «Wyślij propozycję
 * nowego terminu» (off by default). The monthly rows are made by a timer on the server (tested
 * in apps/api/test/monthly-reports.spec.ts); here they are stand-ins, the settings are real.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `automation-b-${run}@example.com`;
const PHONE = { width: 390, height: 844 };

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

test.use({ viewport: PHONE });

test('monthly summary, statement and the no-show e-mail switch', async ({ page, request }) => {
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
    await request.post('/v1/organizations', { headers: owner, data: { name: `Miesiąc ${run}` } }),
  );
  const location = await json<{ id: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: `Miesiąc ${run}`,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  await json(
    await request.post(`${base}/staff`, { headers: owner, data: { displayName: 'Kasia' } }),
  );

  const statement = {
    month: '2026-11',
    currency: 'PLN',
    staffName: 'Kasia',
    visits: 12,
    revenueGrosze: 120000,
    commissionPercent: 40,
    commissionGrosze: 48000,
    productsGrosze: 0,
    productCommissionPercent: 0,
    productCommissionGrosze: 0,
    tipsGrosze: 2000,
    payoutGrosze: 50000,
  };
  const row = (type: string, data: Record<string, unknown>, n: number) => ({
    id: `0193b7a0-0000-7000-8000-00000000000${n}`,
    organizationId: org.id,
    type,
    appointmentId: null,
    read: false,
    createdAt: new Date().toISOString(),
    data: { locationId: location.id, date: '2026-12-01', time: '09:00', ...data },
  });
  await page.route('**/v1/me/notifications?**', (route) =>
    route.fulfill({
      json: [
        row(
          'summary.monthly',
          {
            monthly: {
              month: '2026-11',
              currency: 'PLN',
              revenueGrosze: 1234500,
              ownerEarningsGrosze: 800000,
              visits: 140,
              noShows: 3,
              payouts: [{ staffName: 'Kasia', payoutGrosze: 50000 }],
              topServices: [{ name: 'Strzyżenie', completed: 90 }],
            },
          },
          1,
        ),
        row('statement.monthly', { statement }, 2),
      ],
    }),
  );
  await page.route('**/my-statement?**', (route) => route.fulfill({ json: statement }));

  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(OWNER);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app(?!\/onboarding)/);
  await page.goto('/pl/app/notifications');

  const list = page.locator('ul.list');
  await expect(list.getByText('Podsumowanie miesiąca 11.2026')).toBeVisible();
  await expect(list.getByText('Nie przyszli: 3', { exact: false })).toBeVisible();
  await expect(list.getByRole('link', { name: 'Otwórz raport miesiąca' })).toHaveAttribute(
    'href',
    '/pl/app/reports?from=2026-11-01&to=2026-11-30',
  );
  await expect(list.getByText('Twoje rozliczenie za 11.2026')).toBeVisible();
  await expect(list.getByRole('link', { name: 'Otwórz rozliczenie' })).toHaveAttribute(
    'href',
    '/pl/app/statement?month=2026-11',
  );
  await shot(page, 'automation-monthly-feed');

  // «Wyślij propozycję nowego terminu»: off until the owner switches it on.
  await page.getByText('Ustawienia powiadomień').click();
  const rebook = page.getByRole('checkbox', { name: /Wyślij propozycję nowego terminu/ });
  await expect(rebook).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Podsumowanie miesiąca/ })).toBeChecked();
  await page.getByLabel(/Zamknij kasę/).selectOption('2000');
  await page.getByRole('button', { name: 'Zapisz' }).click();
  await expect(page.getByText('Zapisano.')).toBeVisible();
  const saved = await json<{ noShowRebookOffer: boolean; tillDifferenceGrosze: number }>(
    await request.get(`${base}/staff-alert-settings`, { headers: owner }),
  );
  expect(saved).toMatchObject({ noShowRebookOffer: false, tillDifferenceGrosze: 2000 });

  // «Moje rozliczenie»: the month from the link.
  await page.goto('/pl/app/statement?month=2026-11');
  await expect(page.getByRole('heading', { name: 'Moje rozliczenie' })).toBeVisible();
  await expect(page.getByTestId('statement-month')).toHaveValue('2026-11');
  await expect(page.getByTestId('statement-payout')).toHaveText(/500,00\s*zł/);
  await expect(page.getByText('Prowizja (40%)')).toBeVisible();
  await shot(page, 'automation-statement');
});
