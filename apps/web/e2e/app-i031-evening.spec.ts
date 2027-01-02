import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIResponse } from '@playwright/test';
import { addDays, todayIn } from '../../mobile-business/src/day';
import { freshAddress } from './addresses';
import { stepCalendarDay } from './calendar-day-navigation';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { setPaymentOnVisitDay } from './till-fixture';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const line = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..');
const amount = (grosze: number) => (grosze / 100).toFixed(2).replace('.', ',');
const money = (grosze: number) => new RegExp(`(?<!\\d)${amount(grosze)}\\s*zł`);

test('I031: two specialists settle, the owner covers the third and balances the day', async ({
  browser,
  request,
}) => {
  const suffix = randomUUID();
  const emailFor = (name: string) => `i031-${name.toLowerCase()}-${suffix}@example.com`;
  async function account(name: string) {
    const email = emailFor(name);
    const password = randomUUID();
    const post = (path: string, data: object) =>
      request.post('/v1/auth/' + path, { headers: freshAddress(), data });
    await expect(await post('register', { email, password, name })).toBeOK();
    const mail = await waitForEmail(email, /Potwierdź adres/);
    const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
    await expect(await post('verify-email', { token: decodeURIComponent(token) })).toBeOK();
    const login = await json<{ accessToken: string; refreshToken: string }>(
      await post('login', { email, password, clientType: 'mobile' }),
    );
    return {
      headers: { Authorization: 'Bearer ' + login.accessToken },
      refresh: login.refreshToken,
    };
  }
  const owner = await account('Aleksander');
  const headers = owner.headers;
  const create = (path: string, data: object) =>
    request.post(path, { headers, data }).then(json<{ id: string; version: number }>);
  const org = await create('/v1/organizations', { name: 'Studio I031' });
  const root = '/v1/organizations/' + org.id;
  const location = await create(root + '/locations', {
    name: 'Studio I031',
    city: 'Warszawa',
    addressLine: 'Testowa 31',
    postalCode: '00-001',
  });
  const base = root + '/locations/' + location.id;
  await expect(
    await request.patch(base, {
      headers,
      data: { version: location.version, settlementMode: 'reminder', countCash: true },
    }),
  ).toBeOK();
  // Use the last fully elapsed Warsaw day so every shift is ready even in a morning run.
  const date = addDays(todayIn(), -1);
  const email = emailFor('client');
  const visits = [
    { name: 'Anna', service: 'Strzyżenie', price: 8075, method: 'Gotówka' },
    { name: 'Marek', service: 'Broda', price: 4238, method: 'Karta' },
    { name: 'Kasia', service: 'Stylizacja', price: 3099, method: 'Gotówka' },
  ];
  const total = visits.reduce((sum, v) => sum + v.price, 0);
  const cash = visits.filter((v) => v.method === 'Gotówka').reduce((sum, v) => sum + v.price, 0);
  const team = [];
  for (const [index, v] of visits.entries()) {
    const service = await create(base + '/services', {
      name: v.service,
      priceGrosze: v.price,
      durationMinutes: 30,
    });
    const profile = await create(base + '/staff', {
      displayName: v.name,
      serviceIds: [service.id],
    });
    const address = emailFor(v.name);
    await expect(
      await request.post(root + '/invitations', {
        headers,
        data: {
          email: address,
          role: 'staff',
          locationIds: [location.id],
          staffMemberId: profile.id,
        },
      }),
    ).toBeOK();
    const invite = await waitForEmail(address, /Zaproszenie/);
    const token = /\/invite\/(\S+)/.exec(invite.text)![1]!;
    const user = await account(v.name);
    await expect(
      await request.post('/v1/invitations/' + token + '/accept', { headers: user.headers }),
    ).toBeOK();
    const visit = await create(base + '/appointments', {
      serviceId: service.id,
      staffId: profile.id,
      start: date + 'T' + (10 + index) + ':00:00Z',
      alreadyHappened: true,
      customer: { name: 'Jan Kowalski', phone: '+48600000031', email },
    });
    team.push({ ...v, id: profile.id, visitId: visit.id, refresh: user.refresh });
  }
  const business = await serveApp('mobile-business');
  const clientApp = await serveApp('mobile-client');
  const pages: Page[] = [];
  async function phone(refresh?: string) {
    const page = await browser.newPage({
      viewport: { width: 320, height: 844 },
      isMobile: true,
      locale: 'pl-PL',
      extraHTTPHeaders: freshAddress(),
    });
    pages.push(page);
    if (refresh)
      await page.addInitScript(
        (token) => localStorage.setItem('beauty.business.refreshToken', token),
        refresh,
      );
    await page.goto(refresh ? business.url : clientApp.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    return page;
  }
  try {
    const client = await phone();
    await openVisitsSignIn(client);
    await client.getByLabel('E-mail', { exact: true }).fill(email);
    await button(client, 'Wyślij kod').click();
    const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
    await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await button(client, 'Zaloguj się').click();
    await client.getByRole('tab', { name: 'Minione' }).click();
    async function checkVisit(v: (typeof visits)[number]) {
      const row = button(client, new RegExp(v.service + ', Studio I031'));
      await expect(row).toContainText('Odbyła się');
      await expect(row).toContainText(v.name);
      await row.click();
      await expect(client.getByText(money(v.price)).first()).toBeVisible();
      await button(client, '‹ Wróć').click();
    }
    for (const v of visits) await checkVisit(v);
    const boss = await phone(owner.refresh);
    await stepCalendarDay(boss, -1);
    await boss.getByTestId('calendar-summary-action').click();
    await button(boss, 'Zamknij kasę').click();
    const done = boss.getByText('✓ rozliczył', { exact: true });
    const pending = boss.getByText('✕ nie rozliczył', { exact: true });
    await expect(pending).toHaveCount(3);
    let cashReceived = 0;
    for (const [index, v] of team.entries()) {
      const staff = await phone(v.refresh);
      await button(staff, 'Rozlicz teraz').click();
      const covered = v.name === 'Kasia';
      if (covered) await button(boss, 'Rozlicz za ' + v.name + ' ›').click();
      const payer = covered ? boss : staff;
      await button(payer, v.method).first().click();
      await button(payer, new RegExp('^Rozlicz · ' + amount(v.price))).click();
      if (!covered) await button(staff, 'Zakończ zmianę').click();
      await expect(button(payer, 'Zmiana zakończona')).toBeDisabled();
      await expect(line(payer, 'Razem')).toContainText(money(v.price));
      // The test settles yesterday: as if they had paid on the day.
      setPaymentOnVisitDay(v.visitId);
      if (covered) {
        await button(boss, /Wróć/).click();
        await button(boss, 'Odśwież').click();
        await button(staff, 'Odśwież').click();
        await expect(button(staff, 'Zmiana zakończona')).toBeDisabled();
        await expect(line(staff, 'Razem')).toContainText(money(v.price));
      } else await button(boss, 'Odśwież').click();
      await expect(done).toHaveCount(index + 1);
      await expect(pending).toHaveCount(team.length - index - 1);
      await expect(line(boss, v.name).filter({ has: done })).toContainText('✓ rozliczył');
      if (v.method === 'Gotówka') cashReceived += v.price;
      await expect(line(boss, 'Powinno być')).toContainText(money(cashReceived));
      await checkVisit(v);
      if (!covered) await expect(button(boss, /^Zamknij kasę · czekamy/)).toBeDisabled();
    }
    await expect(line(boss, 'Według wizyt')).toContainText(money(total));
    await expect(line(boss, 'Powinno być')).toContainText(money(cash));
    await boss.getByLabel('Ile gotówki jest w kasie?').fill(amount(cash));
    await boss.getByLabel('Kwota raportu dobowego').fill(amount(total));
    await expect(boss.getByText('Zgadza się ✓', { exact: true })).toHaveCount(2);
    await button(boss, 'Zamknij kasę').click();
    await expect(button(boss, 'Kasa zamknięta')).toBeDisabled();
    await button(boss, 'Odśwież').click();
    await expect(boss.getByText('Kasa zamknięta · Aleksander')).toBeVisible();
    await expect(button(boss, 'Kasa zamknięta')).toBeDisabled();
    await button(boss, /Wróć/).click();
    const top = boss.getByTestId('day-top');
    await expect(top).toContainText(money(total));
    const breakdown = boss.getByTestId('day-money');
    await expect(breakdown).toContainText(/Gotówka\s*111,74\s*zł/);
    await expect(breakdown).toContainText(/Karta\s*42,38\s*zł/);
    await top.click();
    for (const v of team) {
      const person = boss.getByTestId('day-staff-' + v.id);
      await expect(person).toContainText('✓ rozliczył');
      await expect(person).toContainText(money(v.price));
    }
    await client.reload();
    await client.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await openClientTab(client, 'visits');
    await client.getByRole('tab', { name: 'Minione' }).click();
    for (const v of visits) await checkVisit(v);
  } finally {
    await Promise.all(pages.map((page) => page.close()));
    business.server.close();
    clientApp.server.close();
  }
});
