import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

async function json(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}

async function setup(api: APIRequestContext) {
  const email = 'owner-' + randomUUID() + '@example.com';
  const password = randomUUID();
  await expect(
    await api.post('/v1/auth/register', { data: { email, password, name: 'Owner H042' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await expect(await api.post('/v1/auth/verify-email', { data: { token } })).toBeOK();
  const login = await json(
    await api.post('/v1/auth/login', { data: { email, password, clientType: 'mobile' } }),
  );
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const post = async (path: string, data: object) => json(await api.post(path, { headers, data }));
  const org = await post('/v1/organizations', { name: 'Studio H042' });
  const root = '/v1/organizations/' + org.id;
  const location = await post(root + '/locations', {
    name: 'Studio H042',
    city: 'Warszawa',
    addressLine: 'Testowa 1',
    postalCode: '00-001',
  });
  const base = root + '/locations/' + location.id;
  const service = await post(base + '/services', {
    name: 'Broda',
    durationMinutes: 30,
    priceGrosze: 12000,
  });
  const staff = await post(base + '/staff', { displayName: 'Marek', serviceIds: [service.id] });
  await expect(
    await api.put(base + '/staff/' + staff.id + '/working-hours', {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '20:00' }],
        })),
      },
    }),
  ).toBeOK();
  await expect(
    await api.patch(base, {
      headers,
      data: {
        version: location.version,
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna.',
        privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest Salon.',
      },
    }),
  ).toBeOK();
  const referral = root + '/loyalty/referral';
  for (const [path, settings] of [
    [root + '/loyalty/program', { cashbackPercent: 5 }],
    [referral, { friendPercent: 15, rewardGrosze: 2000 }],
  ] as const) {
    const { version } = await json(await api.get(path, { headers }));
    await expect(
      await api.put(path, { headers, data: { version, enabled: true, ...settings } }),
    ).toBeOK();
  }

  const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  async function book(name: string, hour: number, code?: string) {
    const email = name.toLowerCase() + '-' + randomUUID() + '@example.com';
    const phone = '+486001002' + hour;
    const { holdId, holdToken } = await json(
      await api.post('/v1/public/locations/' + location.slug + '/holds', {
        data: {
          serviceId: service.id,
          staffId: staff.id,
          start: day + 'T' + hour + ':00:00Z',
        },
      }),
    );
    const hold = '/v1/public/holds/' + holdId;
    if (code) {
      const quote = await json(await api.post(hold + '/promo-code', { data: { holdToken, code } }));
      expect(quote).toMatchObject({
        code,
        referral: true,
        percent: 15,
        priceGrosze: 12000,
        discountGrosze: 1800,
        totalGrosze: 10200,
      });
    }
    await expect(
      await api.post(hold + '/code', {
        data: { holdToken, name, email, phone, locale: 'pl', acceptTerms: true },
      }),
    ).toBeOK();
    const confirmation = await waitForEmail(email, /Kod potwierdzenia/);
    const { appointment, manageToken } = await json(
      await api.post(hold + '/confirm', {
        data: {
          holdToken,
          code: /\b(\d{6})\b/.exec(confirmation.text)![1],
          ...(code ? { promoCode: { code } } : {}),
        },
      }),
    );
    if (code)
      expect(appointment).toMatchObject({
        discountGrosze: 1800,
        promoCode: { code, referral: true, percent: 15 },
      });
    return { email, id: appointment.id as string, manageToken };
  }

  async function complete(id: string) {
    // Public bookings must be in the future, but the salon can only complete a started visit.
    const url = (process.env.DATABASE_URL ?? '').split('?')[0]!;
    if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
    execFileSync('psql', [url, '-X', '-v', 'ON_ERROR_STOP=1', '-v', 'visit=' + id], {
      input: `UPDATE appointment SET start_at=start_at-interval '4 days', end_at=end_at-interval '4 days',
        blocked_until=blocked_until-interval '4 days' WHERE id=:'visit';`,
    });
    const path = base + '/appointments/' + id;
    const { version } = await json(await api.get(path, { headers }));
    const completed = await post(path + '/status', { version, status: 'completed' });
    return () => post(path + '/payment', { version: completed.version, paid: true });
  }
  async function totals(count: number) {
    expect(await json(await api.get(referral, { headers }))).toMatchObject({
      friendsCame: count,
      bonusesGivenGrosze: count * 2000,
    });
  }
  return { book, complete, totals };
}

test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

test('H042: a friend gets a discount and only a completed paid visit rewards the inviter', async ({
  page,
  request,
}) => {
  const salon = await setup(request);
  const anna = await salon.book('Anna', 10);
  await salon.complete(anna.id);
  const app = await serveApp('mobile-client');
  try {
    await page.goto(app.url);
    await openVisitsSignIn(page);
    await page.getByLabel('E-mail', { exact: true }).fill(anna.email);
    await page.getByRole('button', { name: 'Wyślij kod' }).click();
    const mail = await waitForEmail(anna.email, /Kod logowania/);
    await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(page.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    async function openWallet() {
      await openClientTab(page, 'profile');
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await page.getByRole('tab', { name: 'Portfel' }).click();
    }
    const card = page.getByRole('region', { name: 'Studio H042' });
    const friends = card.getByTestId('referral-friends').getByRole('listitem');
    const codeLabel = card.getByTestId('referral-code');
    await openWallet();
    await expect(codeLabel).toHaveText(/^[A-Z0-9]+$/);
    await expect(card.getByTestId('referral-card')).toContainText(/−15%.*20\s*zł/s);
    const code = await codeLabel.innerText();
    async function refresh() {
      // Quick tab switches reuse the last balance for 30 seconds. Reopen with the same session.
      await page.reload();
      await openWallet();
      await expect(codeLabel).toHaveText(code);
    }
    const zero = card.getByText(/^0\s*zł$/);
    const cancelled = await salon.book('Oleg', 11, code);
    await refresh();
    await expect(friends).toContainText(['Oleg']);
    await expect(
      await request.post('/v1/public/appointments/' + cancelled.manageToken + '/cancel', {
        data: {},
      }),
    ).toBeOK();
    await refresh();
    await expect(friends).toHaveCount(0);
    await expect(zero).toBeVisible();
    await salon.totals(0);

    const marta = await salon.book('Marta', 12, code);
    await refresh();
    await expect(friends).toContainText([/Marta.*czekamy na wizytę/s]);
    await expect(zero).toBeVisible();
    const pay = await salon.complete(marta.id);
    await refresh();
    await expect(zero).toBeVisible();
    await salon.totals(0);
    await pay();
    await refresh();
    await expect(friends).toHaveCount(1);
    await expect(friends).toContainText([/Marta.*\+20\s*zł/s]);
    await expect(card.getByText(/^20\s*zł$/).first()).toBeVisible();
    await salon.totals(1);
  } finally {
    app.server.close();
  }
});
