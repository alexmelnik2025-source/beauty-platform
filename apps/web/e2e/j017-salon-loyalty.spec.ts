import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { expectAuditTextFits } from './audit-business';
import { waitForEmail } from './mailpit';
import { openBusinessMenu, serveApp } from './mobile-app';

async function json<T = unknown>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ viewport: { width: 320, height: 800 }, isMobile: true });

test('J017: salon owner saves bonuses, spend tiers, referrals and service promo codes', async ({
  page,
  request,
}) => {
  const headers = freshAddress();
  const email = `j017-${randomUUID()}@example.com`;
  const password = randomUUID();
  await expect(
    await request.post('/v1/auth/register', {
      headers,
      data: { email, password, name: 'Jan Nowak' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await expect(await request.post('/v1/auth/verify-email', { headers, data: { token } })).toBeOK();
  const { accessToken } = await json<{ accessToken: string }>(
    await request.post('/v1/auth/login', {
      headers,
      data: { email, password, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${accessToken}` };
  const create = async (path: string, data: object) =>
    json<{ id: string }>(await request.post(path, { headers: owner, data }));
  const read = async (path: string) => json(await request.get(path, { headers: owner }));
  const org = await create('/v1/organizations', { name: 'Studio J017' });
  const base = `/v1/organizations/${org.id}`;
  const location = await create(base + '/locations', {
    name: 'Studio',
    addressLine: 'Bema 1',
    city: 'Warszawa',
    postalCode: '01-233',
  });
  const salon = base + '/locations/' + location.id;
  const loyalty = base + '/loyalty';
  const service = await create(salon + '/services', {
    name: 'Broda',
    durationMinutes: 30,
    priceGrosze: 500,
  });
  const tier = 'VIP' + 'A'.repeat(37);
  await expect(
    await request.put(loyalty + '/tiers', {
      headers: owner,
      data: {
        basis: 'spend',
        periodDays: 365,
        tiers: [
          { name: 'Start', threshold: 0, discountPercent: 0 },
          { name: tier, threshold: 100_000_000, discountPercent: 10 },
        ],
      },
    }),
  ).toBeOK();

  const app = await serveApp('mobile-business');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  try {
    await page.setExtraHTTPHeaders(headers);
    await page.goto(app.url);
    await page.getByLabel('E-mail lub telefon').fill(email);
    await button('Wyślij kod').click();
    const code = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
    await page.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await button('Zaloguj się').click();
    await expect(page.getByTestId('calendar-date')).toBeVisible();
    await openBusinessMenu(page, 'Program lojalnościowy');
    const heading = page.getByRole('heading', { name: 'Program lojalnościowy' });
    const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await fontSize()).toBeCloseTo(normal * 2, 1);
    await page.getByRole('switch', { name: 'Program wyłączony' }).click();
    await button('Zapisz zasady').click();
    await expect(page.getByText('Zasady programu zapisane.')).toBeVisible();
    expect(await read(loyalty + '/program')).toMatchObject({ enabled: true });
    const name = 'Anna ' + 'K'.repeat(95);
    const client = await create(base + '/customers', { name, phone: '+48600100200' });
    await expect(
      await request.post(loyalty + '/accounts/' + client.id + '/adjustments', {
        headers: owner,
        data: { points: 2.01, reason: 'Karta papierowa' },
      }),
    ).toBeOK();
    await button('‹ Wróć').click();
    await openBusinessMenu(page, 'Program lojalnościowy');
    await expectAuditTextFits(page.getByText('Ręczna zmiana · ' + name));
    await expect(page.getByText(/^\+2,01\s*zł · saldo: 2,01\s*zł/)).toBeVisible();

    await page.getByRole('button', { name: 'Poziomy klientów' }).click();
    const vip = page.getByRole('button', { name: new RegExp(tier) });
    await expectAuditTextFits(vip);
    await vip.click();
    await page.getByLabel('Rabat % (poziom 2)').fill('15');
    await button('Zapisz poziomy').click();
    await expect(page.getByText('Poziomy zapisane.')).toBeVisible();
    expect(await read(loyalty + '/tiers')).toMatchObject({
      basis: 'spend',
      tiers: [
        { name: 'Start', threshold: 0, discountPercent: 0 },
        { name: tier, threshold: 100_000_000, discountPercent: 15 },
      ],
    });

    await button('‹ Program lojalnościowy').click();
    await page.getByRole('button', { name: 'Akcje: więcej bonusów' }).click();
    await expect(page.getByText('Brak dodatkowych zasad.')).toBeVisible();
    await button('Zmień zasady dodatkowe').click();
    await button('+ Dodaj zasadę').click();
    await page.getByLabel('Nazwa zasady 1').fill('Poniedziałki');
    await page.getByLabel('Mnożnik × (zasada 1)').fill('2');
    await button('pon.').click();
    await button('Zapisz zasady dodatkowe').click();
    await expect(page.getByText('Zasady dodatkowe zapisane.')).toBeVisible();
    expect(await read(loyalty + '/bonus-rules')).toMatchObject({
      rules: [{ name: 'Poniedziałki', multiplier: 2, weekdays: [1], staff: [] }],
    });

    await button('‹ Program lojalnościowy').click();
    await button('‹ Wróć').click();
    await openBusinessMenu(page, 'Promocje');
    await button('Poleć znajomego').click();
    await expectAuditTextFits(page.getByTestId('referral-counters'));
    await page.getByRole('switch', { name: 'Klienci zapraszają znajomych' }).click();
    await page.getByRole('radio', { name: '20%', exact: true }).click();
    await page.getByRole('radio', { name: '30 zł', exact: true }).click();
    await button('Zapisz').click();
    await expect(page.getByRole('status')).toHaveText('Zapisano.');
    expect(await read(loyalty + '/referral')).toMatchObject({
      enabled: true,
      friendPercent: 20,
      rewardGrosze: 3000,
      friendsCame: 0,
      bonusesGivenGrosze: 0,
    });

    await button('‹ Promocje').click();
    await button('Kody promocyjne').click();
    await expect(page.getByText('Nie masz jeszcze kodów.')).toBeVisible();
    await button('+ Nowy kod').click();
    await page.getByRole('textbox', { name: 'Kod', exact: true }).fill('broda10');
    await button('zł').click();
    await page.getByRole('textbox', { name: 'Rabat', exact: true }).fill('10');
    await button('Wszystkie usługi').click();
    await page.getByRole('checkbox', { name: 'Broda' }).click();
    await button('Zapisz').click();
    const row = page.getByRole('button', { name: /BRODA10/ });
    await expectAuditTextFits(row);
    await expect(row).toContainText('−10 zł');
    expect(await read(salon + '/promo-codes')).toMatchObject([
      {
        code: 'BRODA10',
        amountGrosze: 1000,
        percent: null,
        serviceIds: [service.id],
        status: 'active',
      },
    ]);

    // The code must remain manageable after its service leaves the online catalog.
    await button('‹ Promocje').click();
    await button('‹ Wróć').click();
    const servicePath = salon + '/services/' + service.id;
    const { version } = await json<{ version: number }>(
      await request.get(servicePath, { headers: owner }),
    );
    await expect(
      await request.patch(servicePath, {
        headers: owner,
        data: { version, active: false, priceGrosze: 0 },
      }),
    ).toBeOK();
    // Reopen after the one-minute catalog cache expires, without waiting in real time.
    await page.clock.setFixedTime(new Date(Date.now() + 65_000));
    const catalog = page.waitForResponse(
      (response) => response.url().endsWith(salon + '/services') && response.ok(),
    );
    await openBusinessMenu(page, 'Promocje');
    await catalog;
    await button('Kody promocyjne').click();
    await expect(row).toContainText('Broda · Niedostępna online');
    await expectAuditTextFits(row);
    await row.click();
    await button('Zatrzymaj kod').click();
    await expect(page.getByText('Zatrzymać kod?')).toBeVisible();
    await button('Zatrzymaj kod').click();
    await expect(row).toBeDisabled();
    expect(await read(salon + '/promo-codes')).toMatchObject([
      { code: 'BRODA10', status: 'stopped' },
    ]);
  } finally {
    app.server.close();
  }
});
