import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';

/**
 * RP (08.12, owner): "Raporty" in the cabinet — "Utarg", "Zarobek właściciela", "Wypłaty dla
 * zespołu" on top; revenue as columns by day or, for "Ten rok", by month; "Najlepsze / Najsłabsze
 * usługi"; what each specialist is paid out. "Podsumowanie dnia" in the calendar: commission,
 * payout and "Zostaje w salonie". On phones of 320 and 390 px, without sideways scrolling.
 * Screenshots: e2e/screenshots/reports-payouts-*.png.
 */

const PASSWORD = 'e2e-password-123';
const OWNER = `reports-payouts-${randomUUID()}@example.com`;

test.use({ extraHTTPHeaders: freshAddress(), locale: 'pl-PL', timezoneId: 'Europe/Warsaw' });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** The address is confirmed straight in the database: this check is not about e-mails. */
function verify(email: string) {
  const url = (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '');
  execFileSync('psql', [
    url,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE app_user SET email_verified_at = now() WHERE email = '${email}'`,
  ]);
}

async function salon(api: APIRequestContext, owner = OWNER) {
  await json(
    await api.post('/v1/auth/register', {
      data: { email: owner, password: PASSWORD, name: 'Aleksander Owner' },
    }),
  );
  verify(owner);
  const login = await json<{ accessToken: string; refreshToken: string }>(
    await api.post('/v1/auth/login', {
      data: { email: owner, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers, data: { name: 'GESTALT' } }),
  );
  const location = await json<{ id: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers,
      data: {
        name: 'Gestalt RP',
        addressLine: 'ul. Łopuszańska 57',
        city: 'Warszawa',
        postalCode: '02-232',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = async (name: string, priceGrosze: number) =>
    (
      await json<{ id: string }>(
        await api.post(`${base}/services`, {
          headers,
          data: { name, durationMinutes: 30, priceGrosze },
        }),
      )
    ).id;
  const haircut = await service('Strzyżenie', 8000);
  const beard = await service('Broda', 5000);
  await service('Koloryzacja', 20000);
  const staff = async (displayName: string) =>
    (
      await json<{ id: string }>(
        await api.post(`${base}/staff`, {
          headers,
          data: { displayName, serviceIds: [haircut, beard] },
        }),
      )
    ).id;
  const kasia = await staff('Kasia');
  const ola = await staff('Ola');
  await json(
    await api.put(`${base}/reports/commissions/${kasia}`, {
      headers,
      data: { commissionPercent: 45.5 },
    }),
  );
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const day = addDays(today, -1);
  const visit = async (
    staffId: string,
    serviceId: string,
    hour: number,
    paymentMethod: string,
    tipGrosze = 0,
  ) => {
    const booked = await json<{ id: string; version: number }>(
      await api.post(`${base}/appointments`, {
        headers,
        data: {
          staffId,
          serviceId,
          start: `${day}T${String(hour).padStart(2, '0')}:00:00Z`,
          alreadyHappened: true,
          allowOutsideHours: true,
          paid: true,
          paymentMethod,
          customer: { name: `Klient ${hour}`, phone: `+4850060${String(hour).padStart(4, '0')}` },
        },
      }),
    );
    if (tipGrosze) {
      await json(
        await api.put(`${base}/appointments/${booked.id}/tip`, {
          headers,
          data: { version: booked.version, tipGrosze },
        }),
      );
    }
    return booked.id;
  };
  const first = await visit(kasia, haircut, 8, 'cash', 1000);
  await visit(kasia, haircut, 9, 'card');
  await visit(ola, beard, 10, 'blik', 250);
  const pomade = await json<{ id: string }>(
    await api.post(`${base}/products`, {
      headers,
      data: { name: 'Pomada', priceGrosze: 4500, stockQuantity: 5 },
    }),
  );
  await json(
    await api.post(`${base}/appointments/${first}/products`, {
      headers,
      data: { productId: pomade.id },
    }),
  );
  return { refreshToken: login.refreshToken, today, day, base, headers, kasia, haircut };
}

async function signIn(page: Page, refreshToken: string) {
  await json(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + refreshToken },
      data: {},
    }),
  );
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('the owner sees earnings, payouts, the best and weakest services and the day summary on a phone', async ({
  page,
  request,
}) => {
  const { refreshToken, today, day } = await salon(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, refreshToken);
  await page.goto('/pl/app/reports');
  const tabs = page.getByRole('group', { name: 'Okres' });
  for (const name of [
    'Dziś',
    'Ten miesiąc',
    'Poprzedni miesiąc',
    'Ostatnie 30 dni',
    'Ten rok',
    'Własny okres',
  ]) {
    await expect(tabs.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await tabs.getByRole('button', { name: 'Ostatnie 30 dni' }).click();

  // Services 210 zł + the pomade 45 zł; Kasia's commission: 160 zł × 45,5% = 72,80 zł.
  const earnings = page.getByTestId('report-earnings');
  await expect(earnings.getByTestId('report-turnover')).toHaveText(/255,00\s*zł/);
  await expect(earnings).toContainText(/usługi 210,00\s*zł · produkty 45,00\s*zł/);
  await expect(earnings.getByTestId('report-owner-earnings')).toHaveText(/182,20\s*zł/);
  // 72,80 zł commission + 10 zł and 2,50 zł tips.
  await expect(earnings.getByTestId('report-team-payouts')).toHaveText(/85,30\s*zł/);

  const payouts = page.getByTestId('report-payouts');
  await expect(payouts.getByRole('listitem')).toHaveCount(2);
  await expect(payouts.getByRole('listitem').first()).toContainText('Kasia');
  await expect(payouts.getByRole('listitem').first()).toContainText(/82,80\s*zł/);
  await expect(payouts.getByRole('listitem').first()).toContainText(/45,5% = 72,80\s*zł/);
  await expect(payouts.getByRole('listitem').nth(1)).toContainText(/Ola\s*2,50\s*zł/);
  await expect(payouts.getByRole('listitem').nth(1)).toContainText('prowizja brak');

  const ranking = page.getByTestId('report-ranking');
  await expect(ranking.getByTestId('report-ranking-best').getByRole('listitem')).toHaveText([
    /Strzyżenie.*wizyty: 2/,
    /Broda.*wizyty: 1/,
  ]);
  await expect(ranking.getByTestId('report-ranking-unsold')).toHaveText(
    'Nikt nie skorzystał: Koloryzacja',
  );
  await expect(page.getByTestId('report-chart').locator('.report-chart__col')).toHaveCount(30);
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.screenshot({ path: 'e2e/screenshots/reports-payouts-390.png', fullPage: true });

  // "Ten rok": one column a month, so far this year.
  await tabs.getByRole('button', { name: 'Ten rok' }).click();
  const months = Number(today.slice(5, 7));
  if (months > 1) {
    await expect(
      page.getByRole('heading', { name: 'Miesiąc po miesiącu', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Przychód miesiąc po miesiącu' })).toBeVisible();
    await expect(page.getByTestId('report-chart').locator('.report-chart__col')).toHaveCount(
      months,
    );
  }
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.getByTestId('report-earnings').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'e2e/screenshots/reports-payouts-year-390.png', fullPage: true });

  // 320 px: the same without sideways scrolling.
  await page.setViewportSize({ width: 320, height: 720 });
  await tabs.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  await expect(page.getByTestId('report-owner-earnings')).toHaveText(/182,20\s*zł/);
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.screenshot({ path: 'e2e/screenshots/reports-payouts-320.png', fullPage: true });

  // "Podsumowanie dnia" of the day of the visits.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pl/app/calendar?date=' + day);
  await page.getByRole('button', { name: 'Podsumowanie dnia' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('day-summary-payout')).toHaveText([/82,80\s*zł/, /2,50\s*zł/]);
  await expect(dialog.getByTestId('day-summary-commission')).toHaveText([
    /72,80\s*zł/,
    /0,00\s*zł/,
  ]);
  await expect(dialog).toContainText('Prowizja 45,5%');
  await expect(dialog.getByTestId('day-summary-owner-share')).toContainText(
    /Zostaje w salonie · 182,20\s*zł/,
  );
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: 'e2e/screenshots/reports-payouts-day-390.png' });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('owner 08.12.2026: "Prowizje" are only the percents, with a separate one for products', async ({
  page,
  request,
}) => {
  const { refreshToken, today, day } = await salon(request, `products-${randomUUID()}@example.com`);
  const previousMonth = day.slice(0, 7) !== today.slice(0, 7);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, refreshToken);
  await page.goto('/pl/app/reports');
  await page
    .getByRole('group', { name: 'Okres' })
    .getByRole('button', { name: 'Ostatnie 30 dni' })
    .click();

  // Only the settings: no table of amounts (they are in "Wypłaty dla zespołu").
  const commissions = page.getByTestId('report-commissions');
  await commissions.scrollIntoViewIfNeeded();
  await expect(commissions.getByRole('heading', { name: 'Prowizje', exact: true })).toBeVisible();
  await expect(commissions.getByRole('table')).toHaveCount(0);
  const list = commissions.getByTestId('commission-list');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  const kasia = list.getByRole('listitem').filter({ hasText: 'Kasia' });
  await expect(kasia.getByRole('textbox', { name: 'Kasia Usługi' })).toHaveValue('45,5');
  // Nothing changes until the owner sets the products' percent: 0 by default.
  const products = kasia.getByRole('textbox', { name: 'Kasia Produkty' });
  await expect(products).toHaveValue('0');
  // A wrong percent is said under the row, at the products' field.
  await products.fill('10,55');
  await kasia.getByRole('button', { name: 'Zapisz' }).click();
  await expect(kasia.locator('.field-error')).toContainText('najwyżej jedno miejsce po przecinku');
  await expect(products).toHaveAttribute('aria-invalid', 'true');
  await products.fill('10');
  await expect(kasia.locator('.field-error')).toHaveCount(0);
  await kasia.getByRole('button', { name: 'Zapisz' }).click();
  await expect(kasia.getByRole('status')).toHaveText('Zapisano.');
  expect(await noSidewaysScroll(page)).toBe(true);
  await commissions.screenshot({ path: 'e2e/screenshots/reports-payouts-commissions-390.png' });

  // The pomade (45 zł) was sold at Kasia's visit: 10% = 4,50 zł more for her, less for the owner.
  const earnings = page.getByTestId('report-earnings');
  const kasiaPayout = page.getByTestId('report-payouts').getByRole('listitem').first();
  if (previousMonth) {
    // On the first day of a month yesterday's sale still earns the original 0%.
    await expect(earnings.getByTestId('report-owner-earnings')).toHaveText(/182,20\s*zł/);
    await expect(earnings.getByTestId('report-team-payouts')).toHaveText(/85,30\s*zł/);
    await expect(kasiaPayout).toContainText(/82,80\s*zł/);
    await expect(kasiaPayout).not.toContainText('prowizja od produktów');
  } else {
    await expect(earnings.getByTestId('report-owner-earnings')).toHaveText(/177,70\s*zł/);
    await expect(earnings.getByTestId('report-team-payouts')).toHaveText(/89,80\s*zł/);
    await expect(kasiaPayout).toContainText(/87,30\s*zł/);
    await expect(kasiaPayout).toContainText(/prowizja od produktów 10% = 4,50\s*zł/);
  }

  await page.setViewportSize({ width: 320, height: 720 });
  await commissions.scrollIntoViewIfNeeded();
  expect(await noSidewaysScroll(page)).toBe(true);
  await commissions.screenshot({ path: 'e2e/screenshots/reports-payouts-commissions-320.png' });

  // "Podsumowanie dnia": the products' commission of the day, in the payout.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pl/app/calendar?date=' + day);
  await page.getByRole('button', { name: 'Podsumowanie dnia' }).click();
  const dialog = page.getByRole('dialog');
  if (previousMonth) {
    await expect(dialog.getByTestId('day-summary-payout')).toHaveText([/82,80\s*zł/, /2,50\s*zł/]);
    await expect(dialog.getByTestId('day-summary-product-commission')).toHaveCount(0);
    await expect(dialog.getByTestId('day-summary-owner-share')).toContainText(/182,20\s*zł/);
  } else {
    await expect(dialog.getByTestId('day-summary-product-commission')).toHaveText(/4,50\s*zł/);
    await expect(dialog).toContainText('Prowizja od produktów 10%');
    await expect(dialog.getByTestId('day-summary-payout')).toHaveText([/87,30\s*zł/, /2,50\s*zł/]);
    await expect(dialog.getByTestId('day-summary-owner-share')).toContainText(
      /Zostaje w salonie · 177,70\s*zł/,
    );
  }
});

test('V18: a specialist with steps by revenue keeps them when the cabinet saves the products percent', async ({
  page,
  request,
}) => {
  const { refreshToken, today, day, base, headers, kasia } = await salon(
    request,
    `reports-steps-${randomUUID()}@example.com`,
  );
  const ratePlan = {
    wholeMonth: false,
    steps: [
      { fromGrosze: 0, percent: 45 },
      { fromGrosze: 10000, percent: 55 },
    ],
  };
  const setPlan = async () =>
    json(
      await request.patch(`${base}/reports/commissions/${kasia}`, { headers, data: { ratePlan } }),
    );
  const stored = async () =>
    (
      await json<{ staff: Record<string, unknown>[] }>(
        await request.get(`${base}/reports/rate-steps`, { headers }),
      )
    ).staff.find((s) => s.staffId === kasia);
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page, refreshToken);
  await page.goto('/pl/app/reports');
  const list = page.getByTestId('commission-list');
  const row = list.getByRole('listitem').filter({ hasText: 'Kasia' });
  const services = row.getByRole('textbox', { name: 'Kasia Usługi' });
  await expect(services).toHaveValue('45,5');

  // The steps were set in the app while this page was open: the old percent is refused.
  await setPlan();
  await services.fill('50');
  await row.getByRole('button', { name: 'Zapisz' }).click();
  await expect(row.locator('.field-error')).toContainText('według obrotu');
  await expect(services).toHaveCount(0);
  await expect(row).toContainText('Usługi 45–55%');
  expect(await stored()).toMatchObject({ ratePlan, productCommissionPercent: 0 });

  await page.reload();
  await expect(row).toContainText('Usługi 45–55%');
  await expect(services).toHaveCount(0);
  await row.getByRole('textbox', { name: 'Kasia Produkty' }).fill('10');
  await row.getByRole('button', { name: 'Zapisz' }).click();
  await expect(row.getByRole('status')).toHaveText('Zapisano.');
  await expect(row).toContainText('Usługi 45–55%');
  expect(await stored()).toMatchObject({ ratePlan, productCommissionPercent: 10 });
  expect(await noSidewaysScroll(page)).toBe(true);
  await list.screenshot({ path: 'e2e/screenshots/reports-commission-steps-320.png' });

  // Steps count from the current month; on its first day the visits of yesterday have the old rate.
  if (day.slice(0, 7) !== today.slice(0, 7)) return;
  // 100 zł × 45% + 60 zł × 55% = 78 zł: no single percent stands next to it.
  await page
    .getByRole('group', { name: 'Okres' })
    .getByRole('button', { name: 'Ten miesiąc' })
    .click();
  await expect(page.getByTestId('report-payouts').getByRole('listitem').first()).toContainText(
    /prowizja 78,00\s*zł/,
  );
});

test('N42: the payout caption excludes 20 zł in cash while the tips section keeps it', async ({
  page,
  request,
}) => {
  const { refreshToken, day, base, headers, kasia, haircut } = await salon(
    request,
    `n42-${randomUUID()}@example.com`,
  );
  const visit = await json<{ id: string; version: number }>(
    await request.post(base + '/appointments', {
      headers,
      data: {
        staffId: kasia,
        serviceId: haircut,
        start: day + 'T13:00:00Z',
        alreadyHappened: true,
        allowOutsideHours: true,
        customer: { name: 'Test N42', phone: '' },
      },
    }),
  );
  await json(
    await request.post(`${base}/appointments/${visit.id}/payment`, {
      headers,
      data: {
        version: visit.version,
        paid: true,
        checkout: { method: 'cash', tipGrosze: 2000, totalGrosze: 10000 },
      },
    }),
  );
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page, refreshToken);
  await page.goto('/pl/app/reports');
  await page.getByRole('button', { name: 'Ostatnie 30 dni', exact: true }).click();
  const earnings = page.getByTestId('report-earnings');
  await expect(earnings.getByTestId('report-team-payouts')).toHaveText(/121,70\s*zł/);
  await expect(page.getByTestId('report-tips')).toContainText(/32,50\s*zł/);
  await expect(earnings).toContainText(/prowizje 109,20\s*zł · napiwki.*12,50\s*zł/);
  expect(await noSidewaysScroll(page)).toBe(true);
});
