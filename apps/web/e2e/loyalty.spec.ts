import { openVisitsSignIn } from './client-tabs';
import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { freshAddress } from './addresses';
import { listTo, waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

/** Cashback in the cabinet and on the client website, followed by use of a pre-migration coupon. */
const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `loyalty-owner-${run}@example.com`;
const ANNA = `loyalty-anna-${run}@example.com`;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

/**
 * Visits can't be booked in the past, and "came" needs a started visit: the test books one for
 * tomorrow and moves it two days back straight in the e2e database. It also marks it as confirmed in
 * the client app: only such visits earn stamps and points (owner's rule 30.11.2026).
 */
function moveToThePast(appointmentId: string) {
  const url = (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '');
  execFileSync('psql', [
    url,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `UPDATE appointment SET start_at = start_at - interval '2 days', end_at = end_at - interval '2 days', blocked_until = blocked_until - interval '2 days', booked_in_app = true WHERE id = '${appointmentId}'`,
  ]);
}

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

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

interface Program {
  enabled: boolean;
  mode: string;
  stampsPerVisit: number;
  maxDiscountPercent: number;
  earnRules: { serviceId: string; points: number }[];
  version: number;
}
/** Model a coupon already issued before the catalogue was archived. */
function existingCoupon(customerId: string, serviceId: string) {
  const id = randomUUID(),
    code = id.slice(0, 8).toUpperCase();
  const args = [
    (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
    '-v',
    'ON_ERROR_STOP=1',
    '-v',
    `customer=${customerId}`,
    '-v',
    `service=${serviceId}`,
    '-v',
    `coupon=${id}`,
    '-v',
    `code=${code}`,
  ];
  execFileSync('psql', args, {
    input: `
    BEGIN;
    SELECT id AS account, program_id AS program FROM loyalty_account WHERE customer_id = :'customer' \\gset
    INSERT INTO loyalty_reward (id, program_id, name, kind, discount_percent, cost, service_ids, archived_at, updated_at)
      VALUES (gen_random_uuid(), :'program','−25% na strzyżenie','discount_percent',25,300,ARRAY[:'service'::uuid],now(),now()) RETURNING id AS reward \\gset
    UPDATE loyalty_account SET balance=balance-300 WHERE id=:'account' RETURNING balance \\gset
    INSERT INTO loyalty_transaction (id,account_id,type,points,balance_after,dedupe_key)
      VALUES(gen_random_uuid(),:'account','redeem',-300,:balance,:'coupon') RETURNING id AS entry \\gset
    INSERT INTO loyalty_coupon(id,account_id,reward_id,code,name,kind,discount_percent,service_ids,cost,redeem_transaction_id,expires_at,updated_at)
      VALUES(:'coupon',:'account',:'reward',:'code','−25% na strzyżenie','discount_percent',25,ARRAY[:'service'::uuid],300,:'entry',now()+interval '30 days',now());
    COMMIT;
  `,
  });
  return { id, code };
}

test('the salon pays with cashback, the client sees the balance and can still use existing coupons', async ({
  browser,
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
  const orgBase = `/v1/organizations/${org.id}`;
  const base = `${orgBase}/locations/${location.id}`;
  const services: Record<string, string> = {};
  for (const [name, priceGrosze] of [
    ['Strzyżenie męskie', 9000],
    ['Broda', 6000],
  ] as const) {
    const s = await json<{ id: string }>(
      await request.post(`${base}/services`, {
        headers: owner,
        data: { name, durationMinutes: 45, priceGrosze, bufferMinutes: 0 },
      }),
    );
    services[name] = s.id;
  }

  const context = await browser.newContext({ viewport: DESKTOP, locale: 'pl-PL' });
  const page = await context.newPage();
  await signIn(page, OWNER);
  // «Mój salon» → «Marketing» → tab (owner 28.11.2026).
  await page.getByRole('link', { name: 'Marketing' }).first().click();
  await page.locator('.section-tabs').getByRole('link', { name: 'Program lojalnościowy' }).click();
  await page.waitForURL(/\/pl\/app\/loyalty$/);
  await expect(page.getByRole('heading', { name: 'Program lojalnościowy' })).toBeVisible();
  // Owner's rule 30.11.2026: one short line — only app bookings earn.
  await expect(page.getByTestId('loyalty-app-only')).toHaveText(
    'Bonusy zbierają tylko klienci, którzy rezerwują w aplikacji.',
  );
  await expect(page.getByRole('button', { name: 'Karta pieczątek' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Nagrody' })).toHaveCount(0);
  await expect(page.getByText('Jeszcze nie ma operacji.')).toBeVisible();

  // ── Settings: a stamp card, 1 stamp per paid visit, at most 50% off ────
  const settings = page.locator('form', {
    has: page.getByRole('heading', { name: 'Ustawienia programu' }),
  });
  await settings.getByLabel('Program włączony').check();
  const rate = settings.getByLabel('Bonus (% od zapłaconej kwoty)');
  await expect(rate).toHaveValue('5');
  await expect(settings.getByLabel('Od salda (zł)')).toHaveValue('20');
  await expect(settings.getByLabel('Ważność (mies.)')).toHaveValue('12');
  await rate.fill('51');
  await settings.getByRole('button', { name: 'Zapisz' }).click();
  await expect(rate).toHaveAccessibleDescription(/Wpisz liczbę od 0 do 50\.$/);
  await rate.fill('5');
  // Task 816 (owner's rule: errors where the action is): a refused save that names no field is
  // said under "Zapisz", not at the top of the page; the typed settings stay.
  const programUrl = (url: URL) => url.pathname.endsWith('/loyalty/program');
  await page.route(programUrl, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const saveProgram = settings.getByRole('button', { name: 'Zapisz' });
  await saveProgram.click();
  await expect(settings.locator('#loyalty-save-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(saveProgram).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(rate).toHaveValue('5');
  await expect(page.locator('.page > .alert')).toHaveCount(0);
  await saveProgram.scrollIntoViewIfNeeded();
  await shot(page, '816-loyalty-program-save-error');
  await page.unroute(programUrl);
  await saveProgram.click();
  await expect(settings.locator('#loyalty-save-error')).toHaveCount(0);
  await expect(settings.getByText('Zapisano')).toBeVisible();
  await page.getByText('Więcej ustawień', { exact: true }).click();
  const rules = page.locator('form', {
    has: page.getByRole('heading', { name: 'Bonus za usługę (%)' }),
  });
  await expect(rules.getByLabel('Broda', { exact: true })).toHaveAttribute('placeholder', '5');
  // Task 693: a fraction of a stamp is said under the service's field.
  await rules.getByLabel('Broda', { exact: true }).fill('2.5');
  await rules.getByRole('button', { name: 'Zapisz zasady usług' }).click();
  await expect(rules.getByText(/Wpisz liczbę od 0 do 50\./)).toBeVisible();
  await expect(rules.getByLabel('Broda', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(rules.getByText('Zapisano')).toHaveCount(0);
  await rules.getByLabel('Broda', { exact: true }).fill('0');
  await expect(rules.getByText(/Wpisz liczbę od 0 do 50\./)).toHaveCount(0);
  // Task 795 (owner's rule: errors where the action is): a refused save is said under "Zapisz zasady
  // usług" at the bottom of the list, not at the top of the page; the typed points stay.
  const earnRulesUrl = (url: URL) => url.pathname.endsWith('/loyalty/earn-rules');
  await page.route(earnRulesUrl, (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  const saveRules = rules.getByRole('button', { name: 'Zapisz zasady usług' });
  await saveRules.click();
  await expect(rules.locator('#loyalty-rules-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(saveRules).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(rules.getByLabel('Broda', { exact: true })).toHaveValue('0');
  await expect(page.locator('.alert', { hasText: 'Zbyt wiele prób' })).toHaveCount(0);
  await saveRules.scrollIntoViewIfNeeded();
  await shot(page, '795-loyalty-rules-error');
  await page.unroute(earnRulesUrl);
  await saveRules.click();
  await expect(rules.getByText('Zapisano')).toBeVisible();
  await expect(rules.locator('#loyalty-rules-error')).toHaveCount(0);
  const withRules = await json<Program>(
    await request.get(`${orgBase}/loyalty/program`, { headers: owner }),
  );
  expect(withRules.earnRules.map((r) => [r.serviceId, r.points])).toEqual([[services['Broda'], 0]]);
  await page.getByRole('heading', { name: 'Ustawienia programu' }).scrollIntoViewIfNeeded();
  await shot(page, '40-owner-loyalty');

  // ── History: a client brought a paper card with 2 stamps ──────────────
  const customer = await json<{ id: string }>(
    await request.post(`${orgBase}/customers`, {
      headers: owner,
      data: { name: 'Anna Kowalska', phone: '+48600100200', email: ANNA },
    }),
  );
  await json(
    await request.post(`${orgBase}/loyalty/accounts/${customer.id}/adjustments`, {
      headers: owner,
      data: { points: 45, reason: 'Papierowa karta' },
    }),
  );
  await page.reload();
  const history = page.locator('section', {
    has: page.getByRole('heading', { name: 'Historia operacji' }),
  });
  await expect(history.getByText('Anna Kowalska')).toBeVisible();
  await expect(history).toContainText('Ręczna zmiana');
  await expect(history).toContainText('Papierowa karta');
  await expect(history).toContainText('+45,00');
  await expect(history).toContainText('saldo: 45,00');
  await history.scrollIntoViewIfNeeded();
  await shot(page, '42-owner-loyalty-history');

  const staff = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: Object.values(services) },
    }),
  );
  const tomorrow = Math.ceil((Date.now() + 86_400_000) / 300_000) * 300_000;
  const booked = await json<{ id: string }>(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: services['Strzyżenie męskie'],
        staffId: staff.id,
        start: new Date(tomorrow).toISOString(),
        customerId: customer.id,
        allowOutsideHours: true,
      },
    }),
  );
  moveToThePast(booked.id);
  const visit = await json<{ date: string }>(
    await request.get(`${base}/appointments/${booked.id}`, { headers: owner }),
  );
  await page.goto(`/pl/app/calendar?date=${visit.date}`);
  await page.getByRole('button', { name: /Anna Kowalska/ }).click();
  const card = page.getByRole('dialog');
  await card.getByRole('button', { name: 'Przyszedł', exact: true }).click();
  await card.getByRole('button', { name: /Zapłać bonusami.*27,00/ }).click();
  await expect(card.getByRole('button', { name: 'Cofnij opłatę (zwrot)' })).toBeVisible();
  await expect(card.getByText('✓ Opłacono')).toBeVisible();
  await shot(page, '44-owner-visit-paid');
  const afterVisit = await json<{ balance: number; lifetimeEarned: number }>(
    await request.get(`${orgBase}/loyalty/accounts/${customer.id}`, { headers: owner }),
  );
  expect([afterVisit.balance, afterVisit.lifetimeEarned]).toEqual([21.15, 3.15]);
  await page.keyboard.press('Escape');

  // ── Client tiers (10e): Standard from 0 visits, Silver from 1 with −5% ─
  await page.goto('/pl/app/loyalty');
  await page.getByText('Więcej ustawień', { exact: true }).click();
  const tiersForm = page.locator('form', {
    has: page.getByRole('heading', { name: 'Poziomy klientów' }),
  });
  await expect(tiersForm.getByText('Brak poziomów')).toBeVisible();
  await tiersForm.getByRole('button', { name: '+ Dodaj poziom' }).click();
  await tiersForm.getByLabel('Nazwa poziomu').nth(0).fill('Standard');
  await tiersForm.getByLabel('Od (wizyt)').nth(0).fill('0');
  await tiersForm.getByRole('button', { name: '+ Dodaj poziom' }).click();
  await tiersForm.getByLabel('Nazwa poziomu').nth(1).fill('Silver');
  await tiersForm.getByLabel('Od (wizyt)').nth(1).fill('1');
  // Task 697: a period too short and a discount over 100 — said under the fields, not in the
  // browser's bubble; the cursor goes to the period, the first on screen.
  const period = tiersForm.locator('#tier-period');
  await period.fill('10');
  await tiersForm.getByLabel('Rabat (%)').nth(1).fill('150');
  await tiersForm.getByRole('button', { name: 'Zapisz poziomy' }).click();
  await expect(tiersForm.locator('#tier-period-error')).toHaveText('Wpisz liczbę od 30 do 1095.');
  await expect(tiersForm.locator('#tier-1-discountPercent-error')).toHaveText(
    'Wpisz liczbę od 0 do 100.',
  );
  await expect(period).toBeFocused();
  await tiersForm.scrollIntoViewIfNeeded();
  await shot(page, '697-loyalty-tier-number-errors');
  await period.fill('365');
  await tiersForm.locator('#tier-1-discountPercent').fill('5');
  await expect(tiersForm.locator('.field-error')).toHaveCount(0);
  // Task 664 (errors at the field): the same threshold twice is said under the second one;
  // nothing is saved until it is changed.
  const silverFrom = tiersForm.getByLabel(/^Od \(wizyt\)/).nth(1);
  await silverFrom.fill('0');
  await tiersForm.getByRole('button', { name: 'Zapisz poziomy' }).click();
  await expect(tiersForm.locator('#tier-1-threshold-error')).toHaveText(
    'Inny poziom ma już ten próg.',
  );
  await expect(silverFrom).toBeFocused();
  await expect(silverFrom).toHaveAttribute('aria-invalid', 'true');
  await tiersForm.scrollIntoViewIfNeeded();
  await shot(page, '664-loyalty-tier-threshold-error');
  await silverFrom.fill('1');
  await expect(tiersForm.locator('#tier-1-threshold-error')).toHaveCount(0);
  // Task 810: a refused save is said under "Zapisz poziomy", not at the top of the form.
  const tiersUrl = (url: URL) => url.pathname.endsWith('/loyalty/tiers');
  await page.route(tiersUrl, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const saveTiers = tiersForm.getByRole('button', { name: 'Zapisz poziomy' });
  await saveTiers.click();
  await expect(tiersForm.locator('#tier-save-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(saveTiers).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(tiersForm.locator('.alert')).toHaveCount(0);
  await saveTiers.scrollIntoViewIfNeeded();
  await shot(page, '810-loyalty-tiers-save-error');
  await page.unroute(tiersUrl);
  await saveTiers.click();
  await expect(tiersForm.getByText('Zapisano')).toBeVisible();
  await expect(tiersForm.locator('#tier-save-error')).toHaveCount(0);
  await tiersForm.scrollIntoViewIfNeeded();
  await shot(page, '73-owner-loyalty-tiers');
  const tiers = await json<{ tiers: { name: string; threshold: number }[] }>(
    await request.get(`${orgBase}/loyalty/tiers`, { headers: owner }),
  );
  expect(tiers.tiers.map((t) => [t.name, t.threshold])).toEqual([
    ['Standard', 0],
    ['Silver', 1],
  ]);

  // ── Bonus rules (19): ×2 on Monday–Wednesday, the best rule per visit ──
  const bonusForm = page.locator('form', {
    has: page.getByRole('heading', { name: 'Dodatkowe bonusy' }),
  });
  await expect(bonusForm.getByText('Brak dodatkowych zasad.')).toBeVisible();
  await bonusForm.getByRole('button', { name: '+ Dodaj zasadę' }).click();
  // Task 671: a blank name and a rule that gives nothing extra are said under their fields.
  await bonusForm.getByLabel('Mnożnik (×)').fill('1');
  await bonusForm.getByRole('button', { name: 'Zapisz zasady' }).click();
  await expect(bonusForm.getByLabel('Nazwa zasady')).toBeFocused();
  await expect(bonusForm.getByLabel('Nazwa zasady')).toHaveAccessibleDescription(
    /Uzupełnij to pole\.$/,
  );
  await expect(bonusForm.getByLabel('Mnożnik (×)')).toHaveAccessibleDescription(
    /Ustaw mnożnik powyżej 1 lub dodatkową kwotę\.$/,
  );
  await bonusForm.scrollIntoViewIfNeeded();
  await shot(page, '671-loyalty-bonus-field-errors');
  await bonusForm.getByLabel('Nazwa zasady').fill('Spokojne dni ×2');
  await bonusForm.getByLabel('Mnożnik (×)').fill('2');
  await expect(bonusForm.locator('.field-error')).toHaveCount(0);
  await bonusForm.getByLabel('Gdy wraca w ciągu (dni)').fill('21');
  for (const day of ['Poniedziałek', 'Wtorek', 'Środa']) {
    await bonusForm.getByLabel(day, { exact: true }).check();
  }
  // Task 813 (owner's rule: errors where the action is): a refused save is said under
  // "Zapisz zasady", not at the top of the form; the typed rule stays.
  const bonusUrl = (url: URL) => url.pathname.endsWith('/loyalty/bonus-rules');
  await page.route(bonusUrl, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const saveBonus = bonusForm.getByRole('button', { name: 'Zapisz zasady' });
  await saveBonus.click();
  await expect(bonusForm.locator('#bonus-save-error')).toHaveText(
    'Zbyt wiele prób. Odczekaj chwilę.',
  );
  await expect(saveBonus).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(bonusForm.getByLabel('Nazwa zasady')).toHaveValue('Spokojne dni ×2');
  await expect(bonusForm.locator('.alert')).toHaveCount(0);
  await saveBonus.scrollIntoViewIfNeeded();
  await shot(page, '813-loyalty-bonus-save-error');
  await page.unroute(bonusUrl);
  await saveBonus.click();
  await expect(bonusForm.locator('#bonus-save-error')).toHaveCount(0);
  await expect(bonusForm.getByText('Zapisano')).toBeVisible();
  await bonusForm.scrollIntoViewIfNeeded();
  await shot(page, '79-owner-loyalty-bonus-rules');
  const bonusSaved = await json<{
    rules: { name: string; weekdays: number[]; multiplier: number; withinDays: number | null }[];
  }>(await request.get(`${orgBase}/loyalty/bonus-rules`, { headers: owner }));
  expect(bonusSaved.rules.map((r) => [r.name, r.weekdays, r.multiplier, r.withinDays])).toEqual([
    ['Spokojne dni ×2', [1, 2, 3], 2, 21],
  ]);
  // The rule stays: the client sees it in “Moje bonusy” (no visit is paid after this).

  // ── Client card: exchange for a coupon, cancel it, correct by hand ────
  existingCoupon(customer.id, services['Strzyżenie męskie']!);
  await page.goto('/pl/app/clients');
  await page.getByRole('button', { name: /Anna Kowalska/ }).click();
  const client = page.getByRole('dialog');
  await expect(client.getByText(/18,15\s*zł/).first()).toBeVisible();
  await expect(client.getByText('Poziom: Silver · −5%')).toBeVisible();
  const coupons = client.getByRole('list', { name: 'Kupony' });
  await expect(coupons).toContainText('−25% na strzyżenie');
  await expect(coupons).toContainText('aktywny');
  await expect(coupons).toContainText('ważny do');
  await expect(client.getByRole('button', { name: /Wymień/ })).toHaveCount(0);
  await client.getByRole('heading', { name: 'Bonusy' }).scrollIntoViewIfNeeded();
  await shot(page, '45-owner-client-bonus');
  // Task 763 (owner's rule: errors where the action is): a refused "Anuluj kupon" is said under
  // that coupon, not at the top of "Bonusy".
  await page.route('**/loyalty/coupons/*/cancel', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } }),
  );
  const cancelCoupon = coupons.getByRole('button', { name: /Anuluj kupon/ });
  await cancelCoupon.click();
  await expect(
    coupons
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: /Anuluj kupon/ }) })
      .locator('.field-error'),
  ).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(cancelCoupon).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(client.locator('.alert')).toHaveCount(0);
  await coupons.scrollIntoViewIfNeeded();
  await shot(page, '763-client-coupon-cancel-error');
  await page.unrouteAll({ behavior: 'wait' });
  await cancelCoupon.click();
  await expect(coupons).toContainText('anulowany');
  await expect(client.locator('.field-error')).toHaveCount(0);
  await expect(client.getByText(/21,15\s*zł/).first()).toBeVisible();
  // Task 692: nothing typed, then zero and a too short reason — said under each field.
  const adjustPoints = client.locator('input[name="points"]');
  const adjustReason = client.locator('input[name="reason"]');
  await client.getByRole('button', { name: 'Zapisz zmianę' }).click();
  await expect(adjustPoints).toHaveAttribute('aria-invalid', 'true');
  await expect(adjustPoints).toBeFocused();
  await expect(adjustReason).toHaveAttribute('aria-invalid', 'true');
  await adjustPoints.fill('0');
  await adjustReason.fill('ok');
  await client.getByRole('button', { name: 'Zapisz zmianę' }).click();
  await expect(client.getByText('Wpisz kwotę od −1000 do 1000 zł, inną niż zero.')).toBeVisible();
  await expect(client.getByText('Napisz powód — co najmniej 3 znaki.')).toBeVisible();
  await adjustPoints.scrollIntoViewIfNeeded();
  await shot(page, '692-loyalty-adjust-errors');
  await adjustPoints.fill('-1');
  await adjustReason.fill('Pomyłka przy karcie');
  await client.getByRole('button', { name: 'Zapisz zmianę' }).click();
  await expect(client.getByText(/20,15\s*zł/).first()).toBeVisible();
  await expect(client).toContainText('Pomyłka przy karcie');
  const finalAccount = await json<{ balance: number; coupons: { status: string }[] }>(
    await request.get(`${orgBase}/loyalty/accounts/${customer.id}`, { headers: owner }),
  );
  expect(finalAccount.balance).toBe(20.15);
  expect(finalAccount.coupons.map((c) => c.status)).toEqual(['cancelled']);
  await page.keyboard.press('Escape');

  // ── The same page on a phone, reached from "More" ─────────────────────
  const phone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  const mobile = await phone.newPage();
  await signIn(mobile, OWNER);
  await mobile.goto('/pl/app/more');
  // «Mój salon» → «Marketing» → tab (owner 28.11.2026).
  await mobile.getByRole('main').getByRole('link', { name: 'Marketing' }).click();
  await mobile
    .locator('.section-tabs')
    .getByRole('link', { name: 'Program lojalnościowy' })
    .click();
  await expect(mobile.getByLabel('Bonus (% od zapłaconej kwoty)')).toHaveValue('5');
  await shot(mobile, '43-owner-loyalty-phone');
  await phone.close();

  // ── The client: "Moje bonusy" in "Moje wizyty" (10c) ──────────────────
  const annaPhone = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  const anna = await annaPhone.newPage();
  await anna.goto('/pl/c');
  await anna.getByLabel('E-mail').fill(ANNA);
  await anna.getByRole('button', { name: 'Wyślij kod' }).click();
  const loginMail = await waitForEmail(ANNA, /Kod logowania/);
  await anna.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(loginMail.text)![1]!);
  await anna.getByRole('button', { name: 'Zaloguj się' }).click();
  await anna.getByRole('button', { name: 'Moje bonusy' }).click();
  await expect(anna.getByTestId('bonuses-app-only')).toHaveText(
    'Bonusy zbierają tylko klienci, którzy rezerwują w aplikacji.',
  );
  const bonus = anna.locator('section.bonus-card');
  await expect(bonus.getByRole('heading', { level: 2 })).toBeVisible();
  await expect(bonus.locator('.bonus-balance')).toHaveText(/20,15\s*zł/);
  // The tier the salon set (10e).
  await expect(bonus.getByText('Twój poziom: Silver')).toBeVisible();
  await expect(bonus).toContainText('To najwyższy poziom w tym salonie');
  // The removed reward is not offered; the salon's reasons are never shown to the client.
  await expect(bonus).not.toContainText('Broda gratis');
  // The salon's bonus rule (19): Monday–Wednesday ×2 when back within 21 days.
  const extras = bonus.getByRole('list', { name: /^Więcej za wizytę/ });
  await expect(extras).toContainText('Spokojne dni ×2');
  await expect(extras).toContainText('gdy wracasz w ciągu 21 dni');
  await expect(extras).toContainText('×2');
  await bonus.getByText('Historia').click();
  await expect(bonus).toContainText('Ręczna zmiana');
  await expect(bonus).not.toContainText('Pomyłka przy karcie');
  await expect(bonus).not.toContainText('Papierowa karta');
  await shot(anna, '46-client-bonuses');

  const coupon = existingCoupon(customer.id, services['Strzyżenie męskie']!);
  await anna.reload();
  await anna.getByRole('button', { name: 'Moje bonusy' }).click();
  const myCoupons = anna.getByRole('list', { name: 'Moje kupony' });
  await expect(myCoupons).toContainText(coupon.code);
  await expect(myCoupons).toContainText('aktywny');
  await expect(myCoupons).toContainText('tylko: Strzyżenie męskie');
  await expect(anna.locator('.bonus-balance')).toHaveText(/17,15\s*zł/);
  await myCoupons.scrollIntoViewIfNeeded();
  await shot(anna, '47-client-bonus-coupon');
  await annaPhone.close();

  // ── The client app (11b, part 3): the same card, coupon and history ───
  await json(
    await request.post(`${orgBase}/loyalty/accounts/${customer.id}/adjustments`, {
      headers: owner,
      data: { points: 0.02, reason: 'Karta z Booksy' },
    }),
  );
  const clientApp = await serveApp('mobile-client');
  const appContext = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  try {
    const app = await appContext.newPage();
    await app.goto(clientApp.url);
    await openVisitsSignIn(app);
    await app.getByLabel('E-mail', { exact: true }).fill(ANNA);
    const loginCode = /Kod logowania/;
    const codesBefore = (await listTo(ANNA)).filter((m) => loginCode.test(m.Subject)).length;
    await app.getByRole('button', { name: 'Wyślij kod' }).click();
    // Wait for the new code, not the one the web sign-in above used.
    await expect
      .poll(async () => (await listTo(ANNA)).filter((m) => loginCode.test(m.Subject)).length)
      .toBeGreaterThan(codesBefore);
    const appMail = await waitForEmail(ANNA, loginCode);
    await app.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(appMail.text)![1]!);
    await app.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(app.getByRole('tab', { name: 'Nadchodzące', selected: true })).toBeVisible();
    await expect(app.getByText(`Zalogowano jako ${ANNA}`)).toHaveCount(0);
    await app.getByRole('tab', { name: 'Profil', exact: true }).click();
    await app.getByRole('tab', { name: 'Portfel' }).click();
    await expect(app.getByRole('tab', { name: 'Bonusy', selected: true })).toBeVisible();
    const appCard = app.getByRole('region').first();
    await expect(appCard.getByRole('heading', { level: 2 })).toBeVisible();
    await expect(appCard.getByText(/^17,17\s*zł$/).first()).toBeVisible();
    await expect(appCard.getByText('Twój poziom: Silver')).toBeVisible();
    await expect(appCard.getByRole('list', { name: 'Moje kupony' })).toContainText(coupon.code);
    await appCard.getByRole('button', { name: 'Pokaż więcej', exact: true }).click();
    await expect(appCard).not.toContainText('Broda gratis');
    await expect(appCard.getByRole('list', { name: /^Więcej za wizytę/ })).toContainText(
      'Spokojne dni ×2',
    );
    await shot(app, '63-client-app-bonuses');
    // History on request; the salon's reasons are never shown to the client.
    await appCard.getByRole('button', { name: 'Pokaż historię' }).click();
    const appHistory = app.getByRole('region', { name: 'Historia' });
    await expect(appHistory).toContainText('Ręczna zmiana');
    await expect(appHistory).toContainText('Płatność bonusami');
    await expect(appHistory).not.toContainText('Karta z Booksy');
    await expect(appHistory).not.toContainText('Pomyłka przy karcie');
    await shot(app, '63a-client-app-bonus-history');
    await app.getByRole('button', { name: 'Portfel', exact: true }).click();
    // In Ukrainian too: the language is in the profile, one step back from the wallet.
    await app.getByRole('button', { name: 'Profil', exact: true }).click();
    await app.getByRole('button', { name: 'Dane i zgody', exact: true }).click();
    await app.getByRole('button', { name: 'Język', exact: true }).click();
    await app.getByRole('button', { name: 'UA · Українська' }).click();
    await app.getByRole('tab', { name: 'Гаманець' }).click();
    await expect(app.getByRole('tab', { name: 'Бонуси', selected: true })).toBeVisible();
    await expect(appCard.getByText(/^17,17\s*zł$/).first()).toBeVisible();
    await app.getByRole('tab', { name: 'Бонуси' }).scrollIntoViewIfNeeded();
    await shot(app, '63b-client-app-bonuses-uk');
  } finally {
    await appContext.close();
    clientApp.server.close();
  }

  // ── The coupon on the next visit (10d): the price goes down ───────────
  const next = await json<{ id: string; date: string }>(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: services['Strzyżenie męskie'],
        staffId: staff.id,
        start: new Date(tomorrow + 2 * 3_600_000).toISOString(),
        customerId: customer.id,
        allowOutsideHours: true,
      },
    }),
  );
  await page.goto(`/pl/app/calendar?date=${next.date}`);
  await page.getByRole('button', { name: /Anna Kowalska/ }).click();
  const nextCard = page.getByRole('dialog');
  const offered = nextCard.getByRole('list', { name: 'Kupony klienta' });
  await expect(offered).toContainText(coupon.code);
  await offered.getByRole('button', { name: /Użyj −22,50/ }).click();
  await expect(offered.getByRole('button', { name: 'Zdejmij' })).toBeVisible();
  await expect(nextCard.getByText('Do zapłaty')).toBeVisible();
  await expect(nextCard).toContainText('67,50');
  await expect(nextCard).toContainText('Użyto kuponu');
  await shot(page, '72-owner-visit-coupon');
  const used = await json<{ discountGrosze: number; coupons: { code: string }[] }>(
    await request.get(`${base}/appointments/${next.id}`, { headers: owner }),
  );
  expect(used.discountGrosze).toBe(2250);
  expect(used.coupons.map((c) => c.code)).toEqual([coupon.code]);

  // ── The client picks the coupon herself in "Moje wizyty" (10d, part 3) ─
  const usedVisit = await json<{ version: number }>(
    await request.get(`${base}/appointments/${next.id}`, { headers: owner }),
  );
  await json(
    await request.post(`${base}/appointments/${next.id}/coupons/${coupon.id}/remove`, {
      headers: owner,
      data: { version: usedVisit.version },
    }),
  );
  const annaWeb = await browser.newContext({ viewport: PHONE, locale: 'pl-PL', isMobile: true });
  const annaPage = await annaWeb.newPage();
  await annaPage.goto('/pl/c');
  await annaPage.getByLabel('E-mail').fill(ANNA);
  const loginSubject = /Kod logowania/;
  const sentBefore = (await listTo(ANNA)).filter((m) => loginSubject.test(m.Subject)).length;
  await annaPage.getByRole('button', { name: 'Wyślij kod' }).click();
  await expect
    .poll(async () => (await listTo(ANNA)).filter((m) => loginSubject.test(m.Subject)).length)
    .toBeGreaterThan(sentBefore);
  const webCode = await waitForEmail(ANNA, loginSubject);
  await annaPage.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(webCode.text)![1]!);
  await annaPage.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(annaPage.getByRole('button', { name: 'Moje bonusy' })).toBeVisible();
  await annaPage.goto(`/pl/c/${next.id}`);
  const myVisitCoupons = annaPage.getByRole('region', { name: 'Moje kupony' });
  // Task 758 (owner's rule: errors where the action is): a refused "Użyj" is said under that
  // coupon, not above the coupons.
  await annaPage.route(`**/v1/client/appointments/${next.id}/coupons`, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'slow down' } },
        })
      : route.fallback(),
  );
  const useCoupon = myVisitCoupons.getByRole('button', { name: /Użyj −22,50/ });
  await useCoupon.click();
  const couponRow = myVisitCoupons
    .getByRole('listitem')
    .filter({ has: annaPage.getByRole('button', { name: /Użyj −22,50/ }) });
  await expect(couponRow.locator('.field-error')).toHaveText('Zbyt wiele prób. Odczekaj chwilę.');
  await expect(useCoupon).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(myVisitCoupons.locator('.alert')).toHaveCount(0);
  await couponRow.scrollIntoViewIfNeeded();
  await shot(annaPage, '758-client-coupon-error');
  await annaPage.unrouteAll({ behavior: 'wait' });
  await useCoupon.click();
  await expect(myVisitCoupons.locator('.field-error')).toHaveCount(0);
  await expect(myVisitCoupons).toContainText('Do zapłaty: 67,50');
  await expect(myVisitCoupons.getByRole('button', { name: 'Nie używaj' })).toBeVisible();
  await myVisitCoupons.scrollIntoViewIfNeeded();
  await shot(annaPage, '72b-client-visit-coupon');
  await annaWeb.close();
  const byClient = await json<{
    discountGrosze: number;
    history: { type: string; actor: string }[];
  }>(await request.get(`${base}/appointments/${next.id}`, { headers: owner }));
  expect(byClient.discountGrosze).toBe(2250);
  expect(byClient.history.at(-1)).toMatchObject({ type: 'coupon_applied', actor: 'customer' });

  // ── The same in the client app's visit card (10d, part 3c) ────────────
  const couponApp = await serveApp('mobile-client');
  const couponContext = await browser.newContext({
    viewport: PHONE,
    locale: 'pl-PL',
    isMobile: true,
  });
  try {
    const app = await couponContext.newPage();
    await app.goto(couponApp.url);
    await openVisitsSignIn(app);
    await app.getByLabel('E-mail', { exact: true }).fill(ANNA);
    const codesSent = (await listTo(ANNA)).filter((m) => loginSubject.test(m.Subject)).length;
    await app.getByRole('button', { name: 'Wyślij kod' }).click();
    await expect
      .poll(async () => (await listTo(ANNA)).filter((m) => loginSubject.test(m.Subject)).length)
      .toBeGreaterThan(codesSent);
    const appCode = await waitForEmail(ANNA, loginSubject);
    await app.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(appCode.text)![1]!);
    await app.getByRole('button', { name: 'Zaloguj się' }).click();
    await app
      .getByRole('button', { name: /Strzyżenie męskie, Gestalt Barbershop/ })
      .first()
      .click();
    const payment = app.getByRole('region', { name: 'Płatność' });
    const toPay = payment.getByText('Do zapłaty w salonie', { exact: true }).locator('..');
    const couponSwitch = payment.getByRole('switch', { name: /^Kupon 25%.*22,50/ });
    await expect(couponSwitch).toBeChecked();
    await expect(toPay).toContainText('67,50');
    await couponSwitch.click();
    await expect(couponSwitch).not.toBeChecked();
    await expect(toPay).toContainText(/90\szł/);
    await expect(couponSwitch).toBeEnabled();
    await couponSwitch.click();
    await expect(couponSwitch).toBeChecked();
    await expect(toPay).toContainText('67,50');
    await shot(app, '72c-client-app-visit-coupon');
  } finally {
    await couponContext.close();
    couponApp.server.close();
  }

  // ── The client's tier discount on a visit (10e, part 3): Silver −5% ───
  const tierVisit = await json<{ id: string; date: string }>(
    await request.post(`${base}/appointments`, {
      headers: owner,
      data: {
        serviceId: services['Strzyżenie męskie'],
        staffId: staff.id,
        start: new Date(tomorrow + 4 * 3_600_000).toISOString(),
        customerId: customer.id,
        allowOutsideHours: true,
      },
    }),
  );
  await page.goto(`/pl/app/calendar?date=${tierVisit.date}`);
  await page
    .getByRole('button', { name: /Anna Kowalska/ })
    .last()
    .click();
  const tierCard = page.getByRole('dialog');
  const tierOffer = tierCard.getByRole('list', { name: 'Kupony klienta' });
  await expect(tierOffer).toContainText('Poziom klienta: Silver · −5%');
  await tierOffer.getByRole('button', { name: /Użyj −4,50/ }).click();
  await expect(tierCard.getByText('Rabat poziomu')).toBeVisible();
  await expect(tierCard).toContainText('Silver · −5%');
  await expect(tierCard.getByText('Do zapłaty')).toBeVisible();
  await expect(tierCard).toContainText('85,50');
  await expect(tierCard).toContainText('Użyto rabatu poziomu');
  await expect(tierOffer.getByRole('button', { name: 'Zdejmij' }).first()).toBeVisible();
  await tierCard.getByText('Rabat poziomu').scrollIntoViewIfNeeded();
  await shot(page, '73b-owner-visit-tier-discount');
  const tiered = await json<{ discountGrosze: number; tierDiscount: { name: string } | null }>(
    await request.get(`${base}/appointments/${tierVisit.id}`, { headers: owner }),
  );
  expect(tiered.discountGrosze).toBe(450);
  expect(tiered.tierDiscount?.name).toBe('Silver');
  await page.keyboard.press('Escape');

  // ── The owner's business app: the client card shows the bonus balance and tier (18b) ──
  const businessApp = await serveApp('mobile-business');
  const businessContext = await browser.newContext({
    viewport: PHONE,
    locale: 'pl-PL',
    isMobile: true,
  });
  try {
    const app = await businessContext.newPage();
    await app.goto(businessApp.url);
    await app.getByLabel('E-mail lub telefon').fill(OWNER);
    await app.getByRole('button', { name: 'Wyślij kod' }).click();
    await expect(
      app.getByText(`Jeśli adres ${OWNER} jest zarejestrowany, otrzymasz 6-cyfrowy kod.`),
    ).toBeVisible();
    const ownerCode = await waitForEmail(OWNER, /Kod logowania do aplikacji salonu/);
    await app.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(ownerCode.text)![1]!);
    await app.getByRole('button', { name: 'Zaloguj się' }).click();
    await app.getByRole('tab', { name: 'Klienci', exact: true }).click();
    await app.getByLabel('Szukaj: imię, telefon, e-mail lub tag').fill('Anna');
    await app.getByRole('button', { name: 'Karta klienta: Anna Kowalska', exact: true }).click();
    await expect(app.getByRole('heading', { name: 'Anna Kowalska' })).toBeVisible();
    await app.getByRole('button', { name: 'Więcej', exact: true }).click();
    await expect(
      app.getByRole('heading', { name: 'Program lojalnościowy', exact: true }),
    ).toBeVisible();
    await expect(app.getByText(/^17,17\s*zł$/)).toBeVisible();
    await expect(app.getByText('Poziom: Silver · −5%')).toBeVisible();
    await shot(app, '78-business-app-client-bonuses');
  } finally {
    await businessContext.close();
    businessApp.server.close();
  }
  await context.close();
});
