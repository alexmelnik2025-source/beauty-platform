import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const PASSWORD = 'e2e-password-123';

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

async function signIn(page: Page, email: string) {
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);
}

type Auth = { Authorization: string };

async function salon(api: APIRequestContext, owner: Auth, org: string, name: string) {
  const { id } = await json<{ id: string }>(
    await api.post(org + '/locations', {
      headers: owner,
      data: { name, addressLine: 'ul. Testowa 1', city: 'Warszawa', postalCode: '01-233' },
    }),
  );
  const base = org + '/locations/' + id;
  async function specialist(displayName: string, priceGrosze: number) {
    const service = await json<{ id: string }>(
      await api.post(base + '/services', {
        headers: owner,
        data: { name: 'Usługa ' + displayName, durationMinutes: 30, priceGrosze, bufferMinutes: 0 },
      }),
    );
    const staff = await json<{ id: string }>(
      await api.post(base + '/staff', {
        headers: owner,
        data: { displayName, serviceIds: [service.id] },
      }),
    );
    return { staffId: staff.id, serviceId: service.id };
  }
  return { id, base, specialist };
}

// The API only books future slots. Move just this fixture to Warsaw time before checkout.
async function checkout(
  api: APIRequestContext,
  headers: Auth,
  base: string,
  specialist: { staffId: string; serviceId: string },
  localTime: string,
) {
  const url = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  const start = new Date(Date.now() + 2 * 86400000);
  start.setUTCHours(10, 0, 0, 0);
  const visit = await json<{ id: string; version: number }>(
    await api.post(base + '/appointments', {
      headers,
      data: {
        ...specialist,
        start: start.toISOString(),
        allowOutsideHours: true,
        customer: { name: 'Jan Test', phone: '+48600000101' },
      },
    }),
  );
  execFileSync(
    'psql',
    [url, '-X', '-v', 'ON_ERROR_STOP=1', '-v', 'id=' + visit.id, '-v', 'local_time=' + localTime],
    {
      input: `WITH slot AS (SELECT :'local_time'::timestamp AT TIME ZONE 'Europe/Warsaw' AS t)
    UPDATE appointment SET start_at=t, end_at=t+interval '30 minutes', blocked_until=t+interval '30 minutes'
    FROM slot WHERE id=:'id'`,
    },
  );
  const path = base + '/appointments/' + visit.id;
  const marked = await json<{ version: number }>(
    await api.post(path + '/status', {
      headers,
      data: { version: visit.version, status: 'completed' },
    }),
  );
  await json(
    await api.post(path + '/payment', { headers, data: { version: marked.version, paid: true } }),
  );
}

test('H047: the owner sees monthly revenue and visits by day and specialist for the selected salon', async ({
  request,
  page,
}) => {
  const run = Date.now();
  const email = `owner-h047-${run}@example.com`;
  const owner = await verifiedUser(request, email, 'Anna Test');
  const { id } = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: 'H047' } }),
  );
  const org = '/v1/organizations/' + id;
  const a = await salon(request, owner, org, 'Salon A');
  const b = await salon(request, owner, org, 'Salon B');
  const ola = await a.specialist('Ola', 6037);
  const jan = await a.specialist('Jan', 9081);
  const ewa = await b.specialist('Ewa', 4213);

  const managerEmail = `manager-h047-${run}@example.com`;
  await json(
    await request.post(org + '/invitations', {
      headers: owner,
      data: { email: managerEmail, role: 'manager', locationIds: [a.id] },
    }),
  );
  const mail = await waitForEmail(managerEmail, /Zaproszenie/);
  const token = /\/invite\/(\S+)/.exec(mail.text)![1]!;
  const manager = await verifiedUser(request, managerEmail, 'Maria Test');
  await json(await request.post('/v1/invitations/' + token + '/accept', { headers: manager }));

  await checkout(request, manager, a.base, jan, '2024-01-31 22:00');
  await checkout(request, manager, a.base, ola, '2024-02-01 00:15');
  await checkout(request, manager, a.base, jan, '2024-02-01 12:00');
  await checkout(request, manager, a.base, ola, '2024-02-29 23:15');
  await checkout(request, manager, a.base, jan, '2024-03-01 00:15');
  await checkout(request, owner, b.base, ewa, '2024-02-01 12:00');

  const month = '?from=2024-02-01&to=2024-02-29';
  const forbidden = await request.get(b.base + '/reports' + month, { headers: manager });
  expect(forbidden.status()).toBe(404);

  await signIn(page, email);
  const select = page.getByRole('combobox', { name: 'Salon', exact: true });
  await select.selectOption(a.id);
  const reports = '/pl/app/reports';
  const rows = page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: /^(Miesiąc po miesiącu|Dzień po dniu)$/ }),
    })
    .getByRole('listitem');
  await page.goto(reports + '?from=2024-01-01&to=2024-03-31');
  await expect(rows).toHaveText([
    /styczeń 2024.*90,81\s*zł.*wizyty: 1/,
    /luty 2024.*211,55\s*zł.*wizyty: 3/,
    /marzec 2024.*90,81\s*zł.*wizyty: 1/,
  ]);

  await page.goto(reports + month);
  const staff = page.getByTestId('report-byStaff').locator('tbody tr');
  const totals = page.getByTestId('report-totals');
  // 151.18 + 60.37 by day and 120.74 + 90.81 by specialist both give 211.55 PLN.
  async function checkA() {
    await expect(totals.locator('.stat').first()).toContainText(/211,55\s*zł.*opłacone wizyty: 3/);
    await expect(rows).toHaveCount(29);
    await expect(rows.first()).toContainText(/1 lut.*151,18\s*zł.*wizyty: 2/);
    await expect(rows.last()).toContainText(/29 lut.*60,37\s*zł.*wizyty: 1/);
    await expect(rows.filter({ hasText: /—.*wizyty: 0/ })).toHaveCount(27);
    await expect(staff).toHaveCount(2);
    await expect(staff.filter({ hasText: 'Ola' }).locator('td')).toHaveText([
      '2',
      '0',
      '0',
      /^120,74\s*zł$/,
    ]);
    await expect(staff.filter({ hasText: 'Jan' }).locator('td')).toHaveText([
      '1',
      '0',
      '0',
      /^90,81\s*zł$/,
    ]);
  }
  await checkA();
  await select.selectOption(b.id);
  await expect(totals.locator('.stat').first()).toContainText(/42,13\s*zł.*opłacone wizyty: 1/);
  await expect(staff).toHaveText([/Ewa.*42,13\s*zł/]);
  await expect(rows.first()).toContainText(/1 lut.*42,13\s*zł.*wizyty: 1/);
  await expect(rows.filter({ hasText: /—.*wizyty: 0/ })).toHaveCount(28);
  await select.selectOption(a.id);
  await page.setViewportSize({ width: 320, height: 780 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await checkA();
});
