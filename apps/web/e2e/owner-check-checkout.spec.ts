import { setPaymentOnVisitDay } from './till-fixture';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { Member, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse, type Locator, type Page } from '@playwright/test';
import { addDays, formatPrice } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

const money = (grosze: number) => formatPrice(grosze, 'PLN', 'pl-PL');
const shot = (page: Page, step: string) =>
  page.screenshot({ path: 'e2e/screenshots/C5-' + step + '.png' });

async function amount(container: Locator, label: string, value: number) {
  await expect(container.getByText(label, { exact: true }).locator('+ dd')).toHaveText(
    money(value),
  );
}

test.use({ extraHTTPHeaders: freshAddress() });
test('C5: owner checks out two visits and reconciles the day with the specialist', async ({
  page,
  browser,
}) => {
  const salon: {
    organizationId: string;
    locationId: string;
    email: string;
    today: string;
  } = JSON.parse(
    execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
      encoding: 'utf8',
    }),
  );
  const org = '/v1/organizations/' + salon.organizationId;
  const base = org + '/locations/' + salon.locationId;
  const api = page.request;
  await expect(await api.post('/v1/auth/code', { data: { email: salon.email } })).toBeOK();
  const mail = await waitForEmail(salon.email, /Kod logowania do aplikacji salonu/);
  const owner = await json<{ accessToken: string }>(
    await api.post('/v1/auth/code/verify', {
      data: { email: salon.email, code: /Kod: (\d{6})/.exec(mail.text)![1] },
    }),
  );
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  // Keep the isolated copy out of public searches in subsequent tests.
  await expect(
    await api.patch(base, { headers, data: { version: 1, onlineBookingEnabled: false } }),
  ).toBeOK();
  const staff = await json<Staff[]>(await api.get(base + '/staff', { headers }));
  const ilian = staff.find((s) => s.displayName === 'Ilian')!;
  const alexandr = staff.find((s) => s.displayName === 'Alexandr')!;
  // The day before the seeded calendar has no other receipts.
  const day = addDays(salon.today, -2);
  const calendar = '/pl/app/calendar?date=' + day;
  // Move two completed, unpaid demo visits together to an empty day. Keep their real
  // clients, staff-specific prices and services, so every expected receipt is known.
  const visits = [ilian, alexandr].map((person, i) => {
    const row = execFileSync(
      'psql',
      [
        process.env.DATABASE_URL!.split('?')[0]!,
        '-XAtq',
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        'loc=' + salon.locationId,
        '-v',
        'staff=' + person.id,
        '-v',
        'day=' + addDays(day, 1),
      ],
      {
        encoding: 'utf8',
        input: `UPDATE appointment a
      SET start_at=start_at-interval '1 day', end_at=end_at-interval '1 day',
          blocked_until=blocked_until-interval '1 day'
      FROM customer c WHERE a.customer_id=c.id AND a.location_id=:'loc'::uuid
        AND a.staff_id=:'staff'::uuid AND a.status='completed' AND a.paid_at IS NULL
        AND (a.start_at AT TIME ZONE 'Europe/Warsaw')::date=:'day'::date
      RETURNING c.id,c.name,a.id;`,
      },
    ).trim();
    expect(row.split('\n')).toHaveLength(1);
    const [customerId, client, visitId] = row.split('|');
    expect(client).toBeTruthy();
    return {
      person,
      customerId,
      visitId: visitId!,
      client: client!,
      method: i === 0 ? 'Gotówka' : 'Karta',
      price: i === 0 ? 15000 : 25000,
    };
  });
  const program = await json<Record<string, unknown>>(
    await api.get(org + '/loyalty/program', { headers }),
  );
  delete program.earnRules;
  await expect(
    await api.put(org + '/loyalty/program', { headers, data: { ...program, enabled: true } }),
  ).toBeOK();
  const reward = await json<{ id: string }>(
    await api.post(org + '/loyalty/rewards', {
      headers,
      data: {
        name: 'Rabat C5',
        kind: 'discount_percent',
        discountPercent: 25,
        freeServiceId: null,
        cost: 5,
      },
    }),
  );
  const account = org + '/loyalty/accounts/' + visits[0]!.customerId;
  await expect(
    await api.post(account + '/adjustments', {
      headers,
      data: { points: 5, reason: 'Karta klienta' },
    }),
  ).toBeOK();
  await expect(
    await api.post(account + '/redemptions', { headers, data: { rewardId: reward.id } }),
  ).toBeOK();

  await page.goto(calendar);
  const dialog = page.getByRole('dialog');
  const service = 'Strzyżenie długie';
  const sale = dialog.getByTestId('visit-products');
  const paste = sale.getByRole('option', { name: /Pasta matowa/ });
  let stock = 0;
  for (const v of visits) {
    await page.getByRole('button', { name: new RegExp(v.client) }).click();
    const checkout = dialog.getByRole('button', { name: 'Rozlicz wizytę' });
    await expect(checkout).toBeVisible();
    await shot(page, v.method + '-01-wizyta');
    await checkout.click();
    await expect(dialog.getByText(service, { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText(money(v.price), { exact: true }).first()).toBeVisible();
    await shot(page, v.method + '-02-usluga');
    if (v.person === ilian) {
      await expect(paste).toContainText(/zostało \d+ szt\./);
      stock = Number(/zostało (\d+) szt\./.exec((await paste.textContent())!)![1]);
      const select = sale.getByRole('combobox');
      await select.selectOption((await paste.getAttribute('value')) as string);
      await select.scrollIntoViewIfNeeded();
      await shot(page, '03-stan-przed');
      await sale
        .locator('form')
        .filter({ has: page.getByRole('combobox') })
        .getByRole('button', { name: '+ Dodaj' })
        .click();
      await expect(sale.getByRole('listitem')).toContainText('Pasta matowa');
      await expect(sale.getByRole('listitem')).toContainText(money(3995));
      await shot(page, '04-produkt');
      const coupon = dialog.getByRole('listitem').filter({ hasText: 'Rabat C5' });
      await coupon.getByRole('button', { name: /Użyj/ }).click();
      await expect(coupon.getByRole('button', { name: 'Zdejmij' })).toBeVisible();
      await expect(coupon).toContainText(money(3750));
      await shot(page, '05-rabat');
      await dialog.getByLabel(/Napiwek/).fill('3,21');
      const save = dialog.getByRole('button', { name: 'Zapisz napiwek' });
      await save.click();
      await expect(save).toBeDisabled();
      await shot(page, '06-napiwek');
    }
    const method = dialog.getByTestId('payment-method').getByRole('button', { name: v.method });
    await method.click();
    await expect(method).toHaveAttribute('aria-pressed', 'true');
    await shot(page, v.method + '-07-metoda');
    await dialog.getByRole('button', { name: 'Zapłacono', exact: true }).click();
    const paid = dialog.getByTestId('paid-chip');
    await expect(paid).toHaveText('✓ Opłacono · ' + v.method);
    await paid.scrollIntoViewIfNeeded();
    await shot(page, v.method + '-08-oplacono');
    if (v.person === ilian) {
      await expect(paste).toContainText('zostało ' + (stock - 1) + ' szt.');
      await sale.getByRole('combobox').selectOption((await paste.getAttribute('value')) as string);
      await sale.getByRole('combobox').scrollIntoViewIfNeeded();
      await shot(page, '09-stan-po');
    }
    await page.keyboard.press('Escape');
  }
  for (const visit of visits) setPaymentOnVisitDay(visit.visitId);
  await page.reload();
  const cash = 15000 - 3750 + 3995,
    card = 25000;
  const till = page.getByTestId('till');
  for (const [label, value] of [
    ['Kasa dnia:', cash + card],
    ['Gotówka', cash],
    ['Karta', card],
    ['Napiwki', 321],
  ] as const)
    await expect(till.getByText(label + ' ' + money(value), { exact: true })).toBeVisible();
  await till.scrollIntoViewIfNeeded();
  await shot(page, '10-kasa');
  await till.getByRole('button', { name: 'Podsumowanie dnia' }).click();
  async function staffRow(
    sheet: Locator,
    name: string,
    serviceAmount: number,
    products: number,
    tips: number,
  ) {
    const row = sheet
      .locator('section')
      .filter({ has: sheet.page().getByRole('heading', { name, exact: true }) });
    await amount(row, service + ' × 1', serviceAmount);
    await amount(row, 'Produkty × ' + (products ? 1 : 0), products);
    await amount(row, 'Napiwki', tips);
    await amount(row, 'Wpływy z wizyt', serviceAmount + products);
  }
  await expect(dialog.locator('section')).toHaveCount(2);
  await staffRow(dialog, 'Ilian', 11250, 3995, 321);
  await staffRow(dialog, 'Alexandr', card, 0, 0);
  await amount(dialog, 'Gotówka', cash);
  await amount(dialog, 'Karta', card);
  await expect(dialog.getByText('Utarg · ' + money(cash + card))).toBeVisible();
  await shot(page, '11-podsumowanie');

  const specialist = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  try {
    const email = 'c5-' + randomUUID() + '@example.invalid',
      password = randomUUID();
    await expect(
      await specialist.request.post('/v1/auth/register', {
        data: { email, password, name: 'Ilian' },
      }),
    ).toBeOK();
    const verify = await waitForEmail(email, /Potwierdź adres/);
    await expect(
      await specialist.request.post('/v1/auth/verify-email', {
        data: { token: decodeURIComponent(/token=([^\s&]+)/.exec(verify.text)![1]!) },
      }),
    ).toBeOK();
    const session = await json<{ accessToken: string }>(
      await specialist.request.post('/v1/auth/login', { data: { email, password } }),
    );
    await expect(
      await api.post(org + '/invitations', {
        headers,
        data: { email, role: 'staff', staffMemberId: ilian.id, locationIds: [salon.locationId] },
      }),
    ).toBeOK();
    const invite = await waitForEmail(email, /Zaproszenie/);
    await expect(
      await specialist.request.post(
        '/v1/invitations/' + /\/invite\/(\S+)/.exec(invite.text)![1] + '/accept',
        { headers: { Authorization: 'Bearer ' + session.accessToken }, data: {} },
      ),
    ).toBeOK();
    const members = await json<Member[]>(await api.get(org + '/members', { headers }));
    const member = members.find((m) => m.role === 'staff')!;
    await expect(
      await api.put(org + '/members/' + member.membershipId + '/permissions', {
        headers,
        data: {
          version: member.version,
          staffCategoryId: null,
          overrides: { viewOwnEarnings: true },
        },
      }),
    ).toBeOK();
    await specialist.goto(calendar);
    await specialist.getByRole('button', { name: 'Podsumowanie dnia' }).click();
    const own = specialist.getByRole('dialog');
    await expect(own.locator('section')).toHaveCount(1);
    await staffRow(own, 'Ilian', 11250, 3995, 321);
    await amount(own, 'Gotówka', cash);
    await expect(own.getByText('tylko Twoje wizyty · ' + money(cash))).toBeVisible();
    await expect(own.getByText('Karta', { exact: true })).toHaveCount(0);
    await shot(specialist, '12-tylko-moje');
  } finally {
    await specialist.close();
  }
});
