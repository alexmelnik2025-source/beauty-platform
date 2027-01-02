import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type {
  ClientAppointmentList,
  StaffStatement,
  Location,
  Staff,
  SalonReport,
  components,
} from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp, openBusinessMenu } from './mobile-app';
import { chooseReportPreset, chooseReportRange } from './report-period';

test.use({
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 844 },
  isMobile: true,
});
async function json<T>(res: APIResponse): Promise<T> {
  await expect(res).toBeOK();
  return res.json();
}
const price = (n: number) => (n / 100).toFixed(2).replace('.', ',');
const large = { content: '* { -webkit-text-size-adjust: 200% !important }' };

test('I033: two specialists, a full week and a calendar month of paid visits', async ({
  page,
  request,
  browser,
}) => {
  const db = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(db).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const get = async <T>(url: string) => json<T>(await request.get(url, { headers }));
  const put = async (url: string, data: object) => {
    await expect(await request.put(url, { headers, data })).toBeOK();
  };
  const [location] = await get<Location[]>(salon.base + '/locations');
  const base = salon.base + '/locations/' + location!.id;
  const reports = base + '/reports';
  const team = await get<Staff[]>(base + '/staff');
  const members = await get<{ role: string; membershipId: string; version: number }[]>(
    salon.base + '/members',
  );
  const member = members.find((m) => m.role === 'staff')!;
  await put(salon.base + '/members/' + member.membershipId + '/permissions', {
    version: member.version,
    staffCategoryId: null,
    overrides: { viewOwnEarnings: true },
  });
  const staff = await salon.login('staff');
  const own = { Authorization: 'Bearer ' + staff.accessToken };
  await put(reports + '/vat-settings', {
    vatPayer: true,
    serviceVatPercent: 8,
    productVatPercent: 23,
  });
  const people = [
    {
      person: team.find((s) => s.displayName === 'EJ Staff')!,
      rate: 37.5,
      productRate: 12.5,
      qty: 1,
      tip: 123,
    },
    {
      person: team.find((s) => s.displayName === 'EJ Colleague')!,
      rate: 41.3,
      productRate: 7.7,
      qty: 2,
      tip: 257,
    },
  ];
  for (const { person, rate, productRate } of people)
    await put(reports + '/commissions/' + person.id, {
      commissionPercent: rate,
      productCommissionPercent: productRate,
    });
  // A product rate counts from the month it is set in (N39). Here it was agreed before the visits.
  execFileSync('psql', [db, '-X', '-v', 'ON_ERROR_STOP=1'], {
    input: `UPDATE payroll.staff_product_rate r SET permille = s.product_commission_permille
      FROM staff_member s WHERE s.id = r.staff_id AND r.from_month = '0001-01'
      AND s.id IN (${people.map((p) => `'${p.person.id}'`).join(', ')});`,
  });
  const product = await json<{ id: string }>(
    await request.post(base + '/products', {
      headers,
      data: { name: 'Pomada I033', priceGrosze: 1237, purchasePriceGrosze: 500 },
    }),
  );
  const last = addDays(salon.today.slice(0, 8) + '01', -1);
  const first = last.slice(0, 8) + '01';
  const monday = addDays(first, 8 - (new Date(first).getUTCDay() || 7));
  const sunday = addDays(monday, 6);
  const email = 'i033-' + randomUUID() + '@example.com';
  const days = [
    addDays(first, -1),
    first,
    ...Array.from({ length: 7 }, (_, i) => addDays(monday, i)),
    addDays(sunday, 1),
    last,
  ];
  const ledger: { date: string; id: string; vat: number; tip: number; products: number }[] = [];
  const client = await serveApp('mobile-client');
  try {
    await page.goto(client.url);
    await page.addStyleTag(large);
    await openVisitsSignIn(page);
    await page.getByLabel('E-mail', { exact: true }).fill(email);
    await page.getByRole('button', { name: 'Wyślij kod' }).click();
    const mail = await waitForEmail(email, /Kod logowania/);
    await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    const signedIn = page.waitForResponse((r) => r.url().endsWith('/client/auth/verify'));
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    const { token }: { token: string } = await (await signedIn).json();
    await expect(page.getByRole('tab', { name: 'Minione' })).toBeVisible();

    for (const [index, date] of days.entries()) {
      for (const [i, { person, qty, tip }] of people.entries()) {
        const visit = await json<{ id: string; version: number }>(
          await request.post(base + '/appointments', {
            headers,
            data: {
              staffId: person.id,
              serviceId: person.serviceIds[0],
              start: addDays(salon.today, 2) + (i ? 'T13:00:00Z' : 'T12:00:00Z'),
              allowOutsideHours: true,
              customer: { name: 'Jan I033', phone: '+48600100033', email },
            },
          }),
        );
        // The salon only books ahead. Move just this visit to the elapsed workday before checkout.
        execFileSync(
          'psql',
          [db, '-X', '-v', 'ON_ERROR_STOP=1', '-v', 'visit=' + visit.id, '-v', 'day=' + date],
          {
            input: `UPDATE appointment SET start_at=start_at + (:'day'::date - start_at::date) * interval '1 day',
          end_at=end_at + (:'day'::date - start_at::date) * interval '1 day',
          blocked_until=blocked_until + (:'day'::date - start_at::date) * interval '1 day'
          WHERE id=:'visit';`,
          },
        );
        const url = base + '/appointments/' + visit.id;
        const done = await json<{ version: number }>(
          await request.post(url + '/status', {
            headers,
            data: { version: visit.version, status: 'completed' },
          }),
        );
        await put(url + '/tip', { version: done.version, tipGrosze: tip + index });
        await expect(
          await request.post(url + '/products', {
            headers,
            data: { productId: product.id, quantity: qty },
          }),
        ).toBeOK();
        const { version } = await get<{ version: number }>(url);
        await expect(
          await request.post(url + '/payment', {
            headers,
            data: { version, paid: true, paymentMethod: i ? 'cash' : 'card' },
          }),
        ).toBeOK();
        const products = 1237 * qty;
        const vat = Math.round((8000 * 8) / 108) + Math.round((products * 23) / 123);
        ledger.push({ date, id: person.id, vat, tip: tip + index, products });
      }
      const url = reports + '/day-report?date=' + date;
      type Day = components['schemas']['DayReport'];
      const day = await get<Day>(url);
      const mine = await json<Day>(await request.get(url, { headers: own }));
      expect(mine.staff.map((s) => s.id)).toEqual([people[0]!.person.id]);
      const today = ledger.filter((l) => l.date === date);
      expect(day.net?.vatGrosze).toBe(today.reduce((n, l) => n + l.vat, 0));
      const { items } = await json<ClientAppointmentList>(
        await request.get('/v1/client/appointments?scope=past', {
          headers: { Authorization: 'Bearer ' + token },
        }),
      );
      expect(items).toHaveLength(ledger.length);
      for (const line of today) {
        expect(items.find((v) => v.date === date && v.staff.id === line.id)).toMatchObject({
          status: 'completed',
          service: { priceGrosze: 8000 },
        });
        const row = day.staff.find((s) => s.id === line.id)!;
        expect(row).toMatchObject({
          revenueGrosze: 8000 + line.products,
          tipsGrosze: line.tip,
          vatGrosze: line.vat,
        });
        if (line.id === people[0]!.person.id)
          expect(mine.staff[0]).toMatchObject({
            revenueGrosze: row.revenueGrosze,
            tipsGrosze: line.tip,
            vatGrosze: null,
          });
      }
    }
    // Reopen after the simulated month. Quick tab changes reuse the pre-visit list for 30s.
    await page.reload();
    await page.addStyleTag(large);
    await openClientTab(page, 'visits');
    await page.getByRole('tab', { name: 'Minione' }).click();
    await expect(page.getByRole('region', { name: 'Twoje wizyty' })).toContainText(
      'Odbyte wizyty: ' + ledger.length,
    );
    for (const { person } of people)
      await expect(
        page.getByText(person.displayName + ' · Studio EJ', { exact: false }).first(),
      ).toBeVisible();
  } finally {
    client.server.close();
  }

  const periods: SalonReport[] = [];
  for (const [from, to] of [
    [monday, sunday],
    [first, last],
  ] as const) {
    const url = reports + '?from=' + from + '&to=' + to;
    const report = await get<SalonReport>(url);
    expect(report.payouts).toHaveLength(people.length);
    const mine = await json<SalonReport>(await request.get(url, { headers: own }));
    periods.push(report);
    const lines = ledger.filter((l) => l.date >= from && l.date <= to);
    const sales = lines.reduce((n, l) => n + l.products - Math.round((l.products * 23) / 123), 0);
    expect(report.products.margin).toMatchObject({ salesGrosze: sales, withoutVat: true });
    expect(mine.products.margin).toBeNull();
    let ownerShare = 0;
    for (const { person, rate, productRate, qty } of people) {
      const rows = lines.filter((l) => l.id === person.id);
      const products = rows.reduce((n, r) => n + r.products, 0);
      const tips = rows.reduce((n, r) => n + r.tip, 0);
      const revenue = 8000 * rows.length;
      // Round each commission once for the period, unlike VAT on each sale.
      const services = Math.round((revenue * rate) / 100);
      const commission = Math.round((products * productRate) / 100);
      ownerShare += revenue + products - services - commission;
      const payout = report.payouts.find((p) => p.staffId === person.id)!;
      expect(report.products.staff.find((s) => s.id === person.id)).toMatchObject({
        quantity: qty * rows.length,
        totalGrosze: products,
      });
      const amounts = {
        revenueGrosze: revenue,
        commissionPercent: rate,
        commissionGrosze: services,
        productsGrosze: products,
        productCommissionPercent: productRate,
        productCommissionGrosze: commission,
        tipsGrosze: tips,
        payoutGrosze: services + commission + tips,
      };
      expect(payout).toMatchObject({ servicesCount: rows.length, ...amounts });
      if (from === first) {
        const statement = base + '/my-statement?month=' + first.slice(0, 7);
        const summary = await get<StaffStatement>(statement + '&staffId=' + person.id);
        expect(summary).toMatchObject({
          staffName: person.displayName,
          visits: rows.length,
          ...amounts,
        });
        if (person.userId)
          expect(
            await json<StaffStatement>(await request.get(statement, { headers: own })),
          ).toEqual(summary);
      }
      if (person.id === people[0]!.person.id) expect(mine.payouts).toEqual([payout]);
    }
    expect(report.ownerEarningsGrosze).toBe(ownerShare);
  }
  const business = await serveApp('mobile-business');
  try {
    for (const role of ['owner', 'staff'] as const) {
      const phone = await browser.newPage({
        viewport: { width: 320, height: 844 },
        isMobile: true,
        locale: 'pl-PL',
        extraHTTPHeaders: freshAddress(),
      });
      try {
        await seedBusinessLocale(phone);
        await phone.addInitScript(
          (token) => localStorage.setItem('beauty.business.refreshToken', token),
          role === 'staff' ? staff.refreshToken : (await salon.login('owner')).refreshToken,
        );
        await phone.goto(business.url);
        await phone.addStyleTag(large);
        await openBusinessMenu(phone, 'Raporty');
        const button = (name: string) => phone.getByRole('button', { name, exact: true });
        for (const report of periods) {
          if (report.from === first) await chooseReportPreset(phone, 'lastMonth');
          else await chooseReportRange(phone, report.from, report.to, 'Pokaż raport');
          await phone.getByTestId('report-open-team').click();
          for (const payout of report.payouts) {
            const row = phone.getByTestId('report-payout-' + payout.staffId);
            if (role === 'staff' && payout.staffId !== people[0]!.person.id) {
              await expect(row).toHaveCount(0);
              continue;
            }
            await row.getByRole('button', { name: new RegExp(payout.name + ' ·') }).click();
            await expect(row).toContainText('Do wypłaty: ' + price(payout.payoutGrosze));
            await expect(row).toContainText('= ' + price(payout.commissionGrosze));
            await expect(row).toContainText('= ' + price(payout.productCommissionGrosze));
            await expect(row).toContainText('Napiwki: ' + price(payout.tipsGrosze));
            await expect(row).toContainText('produkty ' + price(payout.productsGrosze));
          }
          await button('‹ Raporty').click();
        }
      } finally {
        await phone.close();
      }
    }
  } finally {
    business.server.close();
  }
});
