import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { freshAddress } from './addresses';

test.use({ viewport: { width: 320, height: 800 } });

const name = 'Celina Horyzont';
const phone = '+48512340789';

async function register(page: Page) {
  const account = { email: `h054-${randomUUID()}@example.com`, password: randomUUID() };
  const headers = freshAddress();
  await expect(
    await page.request.post('/v1/auth/register', {
      headers,
      data: { ...account, name: 'Salon' },
    }),
  ).toBeOK();
  return { ...account, headers };
}

async function login(page: Page, account: Awaited<ReturnType<typeof register>>) {
  const { headers, ...data } = account;
  const response = await page.request.post('/v1/auth/login', {
    headers,
    data: { ...data, clientType: 'web' },
  });
  await expect(response).toBeOK();
  return { Authorization: `Bearer ${(await response.json()).accessToken}` };
}

test('H054: erasing a client hides contacts from the manager and exports but keeps the money', async ({
  page,
  browser,
}) => {
  const url = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  const manager = await browser.newPage({ viewport: { width: 320, height: 800 } });
  const ownerAccount = await register(page);
  const managerAccount = await register(manager);
  const org = randomUUID(),
    location = randomUUID(),
    client = randomUUID(),
    visit = randomUUID(),
    order = randomUUID(),
    otherOrg = randomUUID(),
    foreign = randomUUID();
  const email = `client-${client}@example.com`;
  // A paid visit yesterday in Warsaw and a courier order linked by the same email.
  const date = execFileSync('psql', [url, '-XAtq', '-v', 'ON_ERROR_STOP=1'], {
    encoding: 'utf8',
    input: `
    BEGIN;
    SET LOCAL TIME ZONE 'Europe/Warsaw';
    INSERT INTO organization (id,name,updated_at) VALUES ('${org}','Studio H054',now()), ('${otherOrg}','Other',now());
    UPDATE app_user SET email_verified_at=now() WHERE email IN ('${ownerAccount.email}','${managerAccount.email}');
    INSERT INTO location (id,organization_id,name,slug,address_line,city,postal_code,country,updated_at)
      VALUES ('${location}','${org}','Studio H054','h054-${location}','Polna 1','Warszawa','00-001','PL',now());
    INSERT INTO membership (id,user_id,organization_id,role,updated_at)
      SELECT gen_random_uuid(),id,'${org}','owner',now() FROM app_user WHERE email='${ownerAccount.email}';
    WITH manager AS (INSERT INTO membership (id,user_id,organization_id,role,updated_at)
      SELECT gen_random_uuid(),id,'${org}','manager',now() FROM app_user WHERE email='${managerAccount.email}' RETURNING id)
      INSERT INTO membership_location (membership_id,location_id) SELECT id,'${location}' FROM manager;
    INSERT INTO customer (id,organization_id,name,phone,email,updated_at) VALUES
      ('${client}','${org}','${name}','${phone}','${email}',now()),
      ('${foreign}','${otherOrg}','Other','+48512340780','${email}',now());
    WITH staff AS (INSERT INTO staff_member (id,location_id,display_name,updated_at)
      VALUES (gen_random_uuid(),'${location}','Marek',now()) RETURNING id),
    service AS (INSERT INTO service (id,location_id,name,duration_minutes,price_grosze,updated_at)
      VALUES (gen_random_uuid(),'${location}','Strzyżenie',30,8450,now()) RETURNING id)
    INSERT INTO appointment (id,location_id,staff_id,service_id,customer_id,status,source,start_at,end_at,blocked_until,
      duration_minutes,buffer_minutes,price_grosze,paid_at,payment_method,payment_note,updated_at)
      SELECT '${visit}','${location}',staff.id,service.id,'${client}','completed','manual',
        current_date-1+time '12:00',current_date-1+time '12:30',current_date-1+time '12:30',
        30,0,8450,current_date-1+time '12:30','cash','${name} ${phone}',now() FROM staff, service;
    INSERT INTO shop_order (id,location_id,token_hash,name,email,phone,street,postal_code,city,locale,currency,shipping_grosze,total_grosze)
      VALUES ('${order}','${location}','${randomUUID()}','${name}','${email}','${phone}','Polna 7','00-001','Warszawa','pl','PLN',1200,4700);
    INSERT INTO shop_order_item (id,order_id,name,unit_price_grosze,quantity)
      VALUES (gen_random_uuid(),'${order}','Grzebień',3500,1);
    SELECT current_date-1;
    COMMIT;
  `,
  }).trim();
  const headers = await login(page, ownerAccount);
  const managerAuth = await login(manager, managerAccount);
  const customers = `/v1/organizations/${org}/customers`;
  const base = `/v1/organizations/${org}/locations/${location}`;
  const get = async (path: string, auth = headers) => {
    const response = await page.request.get(path, { headers: auth });
    await expect(response).toBeOK();
    return response;
  };
  const denied = await page.request.post(`${customers}/${foreign}/anonymize`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: { version: 1 },
  });
  expect(denied.status()).toBe(404);

  for (const erased of [false, true]) {
    const appointment = await (await get(`${base}/appointments/${visit}`, managerAuth)).json();
    const orders = await (await get(`${base}/shop/orders`, managerAuth)).json();
    const period = await (await get(`${base}/reports?from=${date}&to=${date}`)).json();
    const report = await (await get(`${base}/reports/day-report?date=${date}`)).json();
    const file = await (await get(`${customers}/${client}/export`)).json();
    const csv = await (await get(`${customers}/export.csv`)).text();
    const visits = await (await get(`${base}/reports/visits-csv?from=${date}&to=${date}`)).text();
    expect(appointment).toMatchObject({ id: visit, priceGrosze: 8450 });
    expect(orders.orders).toMatchObject([{ id: order, totalGrosze: 4700, shippingGrosze: 1200 }]);
    expect(period.totals).toMatchObject({ paid: 1, revenueGrosze: 8450 });
    expect(report.staff).toMatchObject([
      { revenueGrosze: 8450, rows: [{ amountGrosze: 8450, paid: true }] },
    ]);
    expect(file.visits).toMatchObject([{ priceGrosze: 8450, paid: true }]);
    expect(visits).toMatch(/84[.,]50/);
    for (const search of [name, phone]) {
      const matches = await (
        await get(`${customers}?search=${encodeURIComponent(search)}`, managerAuth)
      ).json();
      expect(matches).toMatchObject(erased ? [] : [{ id: client }]);
    }
    await manager.goto('/en/app/shop/orders');
    await manager.addStyleTag({ content: 'html {font-size:200% !important}' });
    const row = manager.getByTestId('shipping-order');
    await expect(row).toContainText('Grzebień');
    if (erased) {
      for (const value of [name, phone, email]) {
        expect(
          JSON.stringify({ appointment, orders, period, report, file, csv, visits }),
        ).not.toContain(value);
        await expect(row).not.toContainText(value);
      }
      continue;
    }
    expect(appointment.customer).toMatchObject({ name, phone });
    expect(orders.orders[0]).toMatchObject({ name, phone });
    expect(report.staff[0].rows[0].customer).toBe(name);
    expect(file.orders).toHaveLength(1);
    expect(file.client).toMatchObject({ name, phone });
    expect(csv).toContain(name);
    expect(csv).toContain(phone);
    await expect(row).toContainText(name);
    await page.goto('/en/app/clients');
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    await page.locator('.list-row').filter({ hasText: name }).click();
    await page.getByText('Erase client data', { exact: true }).click();
    await page.getByText('Yes, erase the data').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText(name)).toHaveCount(0);
  }
  expect(
    execFileSync(
      'psql',
      [
        url,
        '-XAtc',
        `SELECT email FROM customer WHERE anonymized_at IS NULL AND name='Other' AND phone='+48512340780' AND id='${foreign}'`,
      ],
      { encoding: 'utf8' },
    ).trim(),
  ).toBe(email);
  await manager.close();
});
