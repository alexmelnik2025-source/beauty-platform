import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { freshAddress } from './addresses';
import { closeWallet, openClientTab, openVisitsSignIn } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

const PASSWORD = randomUUID();
const run = Date.now().toString(36);
const OWNER = `h039-owner-${run}@example.com`;

async function json<T>(res: APIResponse): Promise<T> {
  await expect(res).toBeOK();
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

const clientEmail = `h039-client-${run}@example.com`;

async function openWallet(phone: Page) {
  await phone.getByRole('tab', { name: 'Portfel' }).click();
  await phone.getByRole('tab', { name: 'Karty podarunkowe', exact: true }).click();
}

test('H039: a salon gift card keeps the same balance in the client wallet and the report after a partial visit payment', async ({
  browser,
  page,
  request,
}) => {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: 'GESTALT' } }),
  );
  const location = await json<{ id: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: 'Gestalt Barbershop',
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = await json<{ id: string }>(
    await request.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000, bufferMinutes: 0 },
    }),
  );
  const staff = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Ilian', serviceIds: [service.id] },
    }),
  );
  // Visits can't be booked in the past: book tomorrow at 10:00 UTC and move it two days back.
  const tomorrow = new Date(Date.now() + 86_400_000);
  const booked = await json<{ id: string; version: number }>(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: service.id,
        staffId: staff.id,
        start: new Date(
          Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate(), 10),
        ).toISOString(),
        allowOutsideHours: true,
        customer: { name: 'Jan Kowalski', phone: '+48600000541', email: clientEmail },
      },
    }),
  );
  execFileSync('psql', [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE appointment SET start_at = start_at - interval '2 days', end_at = end_at - interval '2 days', blocked_until = blocked_until - interval '2 days' WHERE id = '${booked.id}'`,
  ]);
  const visit = await json<{ date: string; version: number }>(
    await request.post(`${base}/appointments/${booked.id}/status`, {
      headers: owner,
      data: { version: booked.version, status: 'completed' },
    }),
  );
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(OWNER);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app/);
  await page.goto('/pl/app/vouchers');
  const sell = page.getByRole('region', { name: 'Nowa karta podarunkowa' });
  await sell.getByLabel('Kwota karty podarunkowej').fill('120,75');
  await sell.getByLabel(/^Dla kogo/).fill('Jan Kowalski');
  await sell.getByRole('combobox').selectOption('cash');
  await sell.getByRole('button', { name: 'Sprzedaj kartę podarunkową' }).click();
  const receipt = sell.getByRole('status');
  const pattern = /Kod do wpisania na karcie: ([A-Z0-9]{8})/;
  await expect(receipt).toContainText(pattern);
  const code = pattern.exec(await receipt.innerText())![1]!;

  const app = await serveApp('mobile-client');
  const phone = await browser.newPage({
    viewport: { width: 320, height: 844 },
    isMobile: true,
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  try {
    await phone.goto(app.url);
    await openVisitsSignIn(phone);
    await phone.getByLabel('E-mail', { exact: true }).fill(clientEmail);
    await phone.getByRole('button', { name: 'Wyślij kod' }).click();
    const mail = await waitForEmail(clientEmail, /Kod logowania/);
    await phone.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await phone.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(phone.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await openClientTab(phone, 'profile');
    await phone.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await openWallet(phone);
    await phone.getByRole('button', { name: 'Dodaj kartę podarunkową po kodzie' }).click();
    await phone.getByRole('textbox', { name: 'Kod karty podarunkowej' }).fill(code);
    await phone.getByRole('button', { name: 'Dodaj', exact: true }).click();
    const mine = phone.getByRole('region', { name: `Gestalt Barbershop · ${code.slice(4)}` });
    await expect(mine.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    await expect(mine.getByRole('listitem')).toContainText(/Karta podarunkowa kupiona120,75\s*zł/);
    await mine.getByRole('button', { name: /^Pokaż kod/ }).click();
    const shown = mine.getByText(`${code.slice(0, 4)} ${code.slice(4)}`, { exact: true });
    await expect(shown).toBeVisible();
    const presented = await shown.innerText();
    await closeWallet(phone, 'pl');
    await page.goto(`/pl/app/calendar?date=${visit.date}`);
    await page.getByRole('button', { name: /Jan Kowalski/ }).click();

    const card = page.getByRole('dialog').getByTestId('visit-vouchers');
    await card.getByRole('button', { name: 'Klient płaci kartą podarunkową?' }).click();
    await card.getByTestId('visit-voucher-code').fill(presented);
    await card.getByTestId('visit-voucher-amount').fill('50,90');
    await card.getByRole('button', { name: 'Zapłać kartą podarunkową' }).click();
    await expect(card.getByRole('status')).toHaveText(
      /Zapłacono kartą podarunkową 50,90\s?zł\. Zostało 69,85\s?zł\./,
    );
    await expect(card.getByTestId('visit-voucher-left')).toHaveText(
      /Do dopłaty za wizytę: 39,10\s?zł/,
    );

    await openWallet(phone);
    await expect(mine.getByText(/^69,85\s*zł$/)).toBeVisible();
    await expect(mine.getByRole('listitem')).toHaveCount(2);
    await expect(mine.getByRole('listitem').first()).toContainText(/Strzyżenie męskie−50,90\s*zł/);
    await page.goto('/pl/app/reports');
    await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
    const section = page.getByTestId('report-gift-vouchers');
    await expect(section.getByText(/Sprzedane karty podarunkowe: 1 \(120,75\s?zł\)/)).toBeVisible();
    await expect(
      section.getByText(/Zapłacono kartami podarunkowymi: 50,90\s?zł \(płatności: 1\)/),
    ).toBeVisible();
    await expect(
      section.getByText(/Do wykorzystania na ważnych kartach podarunkowych dziś: 69,85\s?zł/),
    ).toBeVisible();
  } finally {
    await phone.close();
    app.server.close();
  }
});
