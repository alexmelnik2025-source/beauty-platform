import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIResponse } from '@playwright/test';
import { addDays, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

async function json(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}
async function salon(page: Page) {
  const request = page.request;
  const email = 'owner-f026-' + randomUUID() + '@example.com',
    password = randomUUID();
  await json(
    await request.post('/v1/auth/register', { data: { email, password, name: 'Salon Owner' } }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  const login = await json(
    await request.post('/v1/auth/login', { data: { email, password, clientType: 'web' } }),
  );
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const post = async (path: string, data: object) =>
    json(await request.post(path, { headers, data }));
  const org = await post('/v1/organizations', { name: 'Studio F026' });
  const locations = '/v1/organizations/' + org.id + '/locations';
  const location = await post(locations, {
    name: 'Studio F026',
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
  });
  const base = locations + '/' + location.id;
  const service = await post(base + '/services', {
    name: 'Cut',
    durationMinutes: 30,
    priceGrosze: 7000,
  });
  const staff = await post(base + '/staff', { displayName: 'Ola', serviceIds: [service.id] });
  await expect(
    await request.put(base + '/staff/' + staff.id + '/working-hours', {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '18:00' }],
        })),
      },
    }),
  ).toBeOK();
  const day = addDays(todayIn(location.timezone), 2);
  const visit = await post(base + '/appointments', {
    serviceId: service.id,
    staffId: staff.id,
    start: new Date(zonedToInstant(day, 600, location.timezone)).toISOString(),
    customer: {
      name: 'Jan F026',
      phone: '+48600000560',
      email: 'client-' + randomUUID() + '@example.com',
    },
  });
  return { base, day, visit, staff, headers };
}

test.use({ viewport: { width: 320, height: 800 }, extraHTTPHeaders: freshAddress() });

test('owner invites a specialist, delegates the team schedule and keeps the visit after removal', async ({
  page,
  browser,
}) => {
  const { base, day, visit, staff, headers } = await salon(page);
  const email = 'ola-' + randomUUID() + '@example.com';
  const team = '/pl/app/team';
  const calendar = '/pl/app/calendar?date=' + day;
  await page.goto(team);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const profile = page.getByRole('button', { name: /Ola/ });
  const dialog = page.getByRole('dialog');
  const invite = dialog.getByRole('button', { name: 'Zaproś', exact: true });
  await profile.click();
  await invite.click();
  await dialog.locator('#invite-email').fill(email);
  await dialog.getByLabel('Telefon').fill('+48600100226');
  await invite.click();
  await expect(
    page.getByText('Zaproszenie wysłane na ' + email + '.', { exact: true }),
  ).toBeVisible();

  const mail = await waitForEmail(email, /Zaproszenie/);
  const ola = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  try {
    await ola.goto(/\/pl\/invite\/\S+/.exec(mail.text)![0]);
    await ola.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(email, /Kod logowania/);
    await ola.getByLabel('Kod z e-maila').fill(/Kod: (\d{6})/.exec(code.text)![1]!);
    await ola.getByRole('button', { name: 'Dołącz do zespołu' }).click();
    await expect(ola.getByText('Jesteś w zespole.')).toBeVisible();
    await ola.goto(calendar);
    await expect(ola.getByRole('button', { name: /Jan F026/ })).toBeVisible();
    await ola.goto(team);
    await expect(ola).toHaveURL(/\/app\/calendar/);

    await page.reload();
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    await expect(profile).toContainText(email);
    const access = { name: 'Dostęp i uprawnienia' };
    await page.getByRole('button', access).click();
    const member = page.getByRole('button', { name: /Specjalista/ });
    await member.click();
    await expect(dialog).toContainText(email);
    await dialog.getByLabel('Poziom dostępu').selectOption('specialist_pro');
    await dialog.getByRole('checkbox', { name: 'Zespół i grafik' }).check();
    await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await expect(member).toContainText('Specjalista Pro');
    await ola.goto(team);
    await expect(ola.getByRole('button', { name: /Ola/ })).toBeVisible();
    await expect(ola.getByRole('button', access)).toHaveCount(0);

    await member.click();
    await expect(dialog.getByRole('checkbox', { name: 'Zespół i grafik' })).toBeChecked();
    await dialog.getByLabel('Poziom dostępu').selectOption('specialist');
    await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await expect(member).not.toContainText('Specjalista Pro');
    await ola.reload();
    await expect(ola).toHaveURL(/\/app\/calendar/);
    await ola.goto(calendar);
    await expect(ola.getByRole('button', { name: /Jan F026/ })).toBeVisible();

    await member.click();
    await dialog.getByRole('button', { name: 'Usuń z zespołu' }).click();
    await expect(member).toHaveCount(0);
    await ola.goto(calendar);
    await expect(ola).toHaveURL(/\/app\/onboarding/);
    await page.getByRole('button', { name: 'Specjaliści', exact: true }).click();
    await expect(profile).toContainText('Bez konta');
    const saved = await json(
      await page.request.get(base + '/appointments/' + visit.id, { headers }),
    );
    expect(saved).toMatchObject({
      id: visit.id,
      staff: { id: staff.id },
      start: visit.start,
      status: visit.status,
    });
    await page.goto(calendar);
    await expect(page.getByRole('button', { name: /Jan F026/ })).toContainText('10:00–10:30');
  } finally {
    await ola.close();
  }
});
