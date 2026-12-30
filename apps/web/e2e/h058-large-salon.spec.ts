import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { freshAddress } from './addresses';

async function seed(page: Page) {
  const org = randomUUID(),
    location = randomUUID(),
    service = randomUUID();
  const email = `h058-${org}@example.com`,
    password = randomUUID();
  const headers = freshAddress();
  await expect(
    await page.request.post('/v1/auth/register', {
      headers,
      data: { email, password, name: 'Salon Owner' },
    }),
  ).toBeOK();
  // Four hourly visits per specialist on each complete day of the last 30 days.
  const date = execFileSync(
    'psql',
    [process.env.DATABASE_URL!.split('?')[0]!, '-XqAt', '-v', 'ON_ERROR_STOP=1'],
    {
      encoding: 'utf8',
      input: `
        BEGIN;
        SET LOCAL TIME ZONE 'Europe/Warsaw';
        UPDATE app_user SET email_verified_at=now() WHERE email='${email}';
        INSERT INTO organization(id,name,updated_at) VALUES ('${org}','Studio H058',now());
        INSERT INTO membership(id,user_id,organization_id,role,updated_at)
        SELECT gen_random_uuid(),id,'${org}','owner',now() FROM app_user WHERE email='${email}';
        INSERT INTO location(id,organization_id,name,slug,country,address_line,city,postal_code,updated_at)
        VALUES ('${location}','${org}','Studio H058','h058-${org}','PL','Testowa 1','Warszawa','01-233',now());
        INSERT INTO service(id,location_id,name,duration_minutes,price_grosze,updated_at)
        VALUES ('${service}','${location}','Cut',45,10000,now());
        INSERT INTO staff_member(id,location_id,display_name,updated_at)
        SELECT gen_random_uuid(),'${location}','Stylista '||i,now() FROM generate_series(1,15) i;
        INSERT INTO product(id,location_id,name,price_grosze,updated_at)
        SELECT gen_random_uuid(),'${location}','Produkt '||i,2500,now() FROM generate_series(1,300) i;
        INSERT INTO customer(id,organization_id,name,phone,updated_at)
        SELECT gen_random_uuid(),'${org}','Klient '||i,'+48601'||lpad(i::text,6,'0'),now() FROM generate_series(1,500) i;

        WITH slots AS (
          SELECT s.id, (current_date-d+make_time(9+h,0,0)) AS t,
                 (row_number() OVER (ORDER BY d,h,s.id)-1)%500+1 AS client
          FROM staff_member s CROSS JOIN generate_series(1,29) d CROSS JOIN generate_series(0,3) h
          WHERE s.location_id='${location}'
        )
        INSERT INTO appointment(id,location_id,staff_id,service_id,customer_id,status,source,
        start_at,end_at,blocked_until,price_grosze,duration_minutes,buffer_minutes,paid_at,payment_method,updated_at)
        SELECT gen_random_uuid(),'${location}',slots.id,'${service}',c.id,'completed','manual',
        t,t+interval '45 minutes',t+interval '45 minutes',10000,45,0,t+interval '45 minutes','cash',now()
        FROM slots JOIN customer c ON c.organization_id='${org}' AND c.name='Klient '||slots.client;
        SELECT current_date-1;
        COMMIT;`,
    },
  ).trim();
  await expect(
    await page.request.post('/v1/auth/login', { headers, data: { email, password } }),
  ).toBeOK();
  return date;
}

for (const width of [1280, 320]) {
  test(`H058: large salon calendar, client and product search and report at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const date = await seed(page);
    async function open(path: string) {
      await page.goto('/pl/app/' + path, { waitUntil: 'domcontentloaded' });
      if (width === 320) await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    }
    async function measure(name: string, action: () => Promise<void>) {
      await test.step(name, async () => {
        const start = performance.now();
        await action();
        const elapsed = Math.round(performance.now() - start);
        test.info().annotations.push({ type: 'duration', description: `${name}: ${elapsed} ms` });
        expect(elapsed, name).toBeLessThan(5_000);
      });
    }
    await measure('calendar', async () => {
      await open('calendar?date=' + date);
      await expect(page.locator('.staff-head')).toHaveCount(15);
      await expect(page.locator('button.event')).toHaveCount(60);
      await expect(page.locator('button.event').first()).toBeVisible();
    });
    const clients = page.locator('.list-row');
    await measure('clients', async () => {
      await open('clients');
      await expect(clients).toHaveCount(100);
    });
    await measure('client search', async () => {
      await page.getByRole('searchbox').fill('Klient 500');
      await expect(clients).toHaveCount(1);
      await expect(clients).toContainText('Klient 500');
    });
    await measure('shop', async () => {
      await open('shop');
      await expect(page.getByTestId('products-search')).toBeVisible();
    });
    await measure('product search', async () => {
      await page.getByTestId('products-search').fill('Produkt 300');
      const rows = page.getByRole('button', { name: /^Szczegóły: Produkt / });
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('Produkt 300');
    });
    const totals = page.getByTestId('report-totals');
    await measure('report', async () => {
      await open('reports');
      await expect(totals).toBeVisible();
    });
    // The current month can have exactly the same totals as the last 30 days.
    await page.getByRole('button', { name: 'Dziś', exact: true }).click();
    await expect(totals).toContainText('opłacone wizyty: 0');
    await measure('last 30 days', async () => {
      await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
      await expect(totals).toContainText(/opłacone wizyty: 1\s?740/);
      await expect(totals).toContainText(/174\s?000,00\s*zł/);
    });
  });
}
