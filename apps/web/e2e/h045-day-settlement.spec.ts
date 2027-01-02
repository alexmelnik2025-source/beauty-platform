import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { addDays, todayIn } from '../../mobile-business/src/day';
import { stepCalendarDay } from './calendar-day-navigation';
import { serveApp } from './mobile-app';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { openWeek } from './calendar-panel';
import { setPaymentsOnVisitDay } from './till-fixture';

const PASSWORD = randomUUID();
const run = Date.now().toString(36);
const OWNER = `h045-owner-${run}@example.com`;
const KASIA = `h045-kasia-${run}@example.com`;
const cash = /(?<!\d)80,75\s*zł/;
const card = /(?<!\d)42,38\s*zł/;
const total = /(?<!\d)123,13\s*zł/;

async function json<T>(res: APIResponse): Promise<T> {
  if (!res.ok()) throw new Error(`HTTP ${res.status()}: ${await res.text()}`);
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
    await api.post('/v1/auth/verify-email', {
      headers: freshAddress(),
      data: { token: decodeURIComponent(token!) },
    }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const line = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..');

async function signIn(page: Page, url: string, email: string) {
  await page.goto(url);
  await page.getByLabel('E-mail lub telefon').fill(email);
  await button(page, 'Wyślij kod').click();
  const mail = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
  await page.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  await button(page, 'Zaloguj się').click();
}
async function yesterday(page: Page, date: string) {
  await openWeek(page);
  await expect(page.getByTestId('week-' + addDays(date, 1))).toBeVisible();
  await stepCalendarDay(page, -1);
  await openWeek(page);
  await expect(page.getByTestId('week-' + date)).toBeVisible();
  await page.getByTestId('calendar-summary-action').click();
}

test('H045: specialist and owner settle the same shift in cash and by card', async ({
  browser,
  request,
}) => {
  const database = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(database).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: `Salon ${run}` } }),
  );
  const location = await json<{ id: string; version: number }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: `Salon ${run}`,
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
      data: { version: location.version, settlementMode: 'reminder', countCash: true },
    }),
  );
  const services: { id: string }[] = [];
  for (const priceGrosze of [8075, 4238]) {
    services.push(
      await json<{ id: string }>(
        await request.post(base + '/services', {
          headers: owner,
          data: {
            name: 'Service ' + priceGrosze,
            priceGrosze,
            durationMinutes: 30,
            bufferMinutes: 0,
          },
        }),
      ),
    );
  }
  const profile = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: services.map((s) => s.id) },
    }),
  );
  await json(
    await request.post(`/v1/organizations/${org.id}/invitations`, {
      headers: owner,
      data: { email: KASIA, role: 'staff', locationIds: [location.id], staffMemberId: profile.id },
    }),
  );
  const invitation = await waitForEmail(KASIA, /Zaproszenie/);
  const inviteToken = /\/invite\/(\S+)/.exec(invitation.text)![1]!;
  const kasia = await verifiedUser(request, KASIA, 'Kasia');
  await json(await request.post(`/v1/invitations/${inviteToken}/accept`, { headers: kasia }));

  const today = todayIn();
  const date = addDays(today, -1);
  for (const [index, service] of services.entries()) {
    const visit = await json<{ id: string; version: number }>(
      await request.post(base + '/appointments', {
        headers: owner,
        data: {
          serviceId: service.id,
          staffId: profile.id,
          start: `${addDays(today, 1)}T${10 + index}:00:00Z`,
          allowOutsideHours: true,
          customer: { name: index ? 'Jan Nowak' : 'Adam Kowalski', phone: '+4860000045' + index },
        },
      }),
    );
    // Book tomorrow, then place just these fixtures on a fully elapsed salon day.
    execFileSync('psql', [database, '-v', 'ON_ERROR_STOP=1', '-v', 'visit=' + visit.id], {
      input: `UPDATE appointment SET start_at=start_at-interval '48 hours',end_at=end_at-interval '48 hours',blocked_until=blocked_until-interval '48 hours' WHERE id=:'visit';`,
    });
    await json(
      await request.post(base + '/appointments/' + visit.id + '/status', {
        headers: owner,
        data: { version: visit.version, status: 'completed' },
      }),
    );
  }
  const app = await serveApp('mobile-business');
  const phone = () =>
    browser.newPage({
      viewport: { width: 320, height: 844 },
      isMobile: true,
      locale: 'pl-PL',
      extraHTTPHeaders: freshAddress(),
    });
  const staff = await phone();
  const boss = await phone();
  try {
    await signIn(staff, app.url, KASIA);
    await button(staff, 'Rozlicz teraz').click();
    await button(staff, 'Gotówka').first().click();
    await button(staff, /^Rozlicz · 80,75/).click();
    await expect(line(staff, 'Razem')).toContainText(cash);
    await signIn(boss, app.url, OWNER);
    await yesterday(boss, date);
    await button(boss, 'Zamknij kasę').click();
    await button(boss, 'Rozlicz za Kasia ›').click();
    await expect(line(boss, 'Razem')).toContainText(cash);
    await button(boss, 'Karta').last().click();
    await button(boss, /^Rozlicz · 42,38/).click();
    await expect(line(boss, 'Razem')).toContainText(total);
    await expect(button(boss, 'Zmiana zakończona')).toBeDisabled();
    await button(boss, /Wróć/).click();
    await expect(boss.getByText('✓ rozliczył', { exact: true })).toBeVisible();
    // The test settles yesterday: as if they had paid on the day.
    setPaymentsOnVisitDay(location.id);
    await button(boss, 'Odśwież').click();
    await expect(line(boss, 'Według wizyt')).toContainText(total);
    await expect(line(boss, 'Powinno być')).toContainText(cash);
    await button(staff, 'Odśwież').click();
    await expect(line(staff, 'Razem')).toContainText(total);
    await expect(button(staff, 'Zmiana zakończona')).toBeDisabled();
    for (const page of [staff, boss]) {
      await expect(line(page, 'Karta / BLIK')).toContainText(card);
    }
    await button(boss, /Wróć/).click();
    const top = boss.getByTestId('day-top');
    await expect(top).toContainText(total);
    const money = boss.getByTestId('day-money');
    await expect(money).toContainText(/Gotówka\s*80,75\s*zł/);
    await expect(money).toContainText(/Karta\s*42,38\s*zł/);
    await top.click();
    const person = boss.getByTestId('day-staff-' + profile.id);
    await expect(person).toContainText('✓ rozliczył');
    await expect(person).toContainText(total);
    await person.click();
    const details = boss.getByTestId('day-person-screen');
    await expect(details).toContainText(total);
    await expect(details).toContainText(/Gotówka\s*80,75\s*zł/);
    await expect(details).toContainText(/Karta\s*42,38\s*zł/);
  } finally {
    await staff.close();
    await boss.close();
    app.server.close();
  }
});
