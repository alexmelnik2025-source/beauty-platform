import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import type {
  AppointmentDetail,
  ClientVisitSummary,
  Location,
  Member,
  SalonReport,
  Staff,
} from '@beauty/api-client';
import { addDays, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

const phone = { viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' };
test.use({ ...phone, extraHTTPHeaders: freshAddress() });

async function read(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
}

test('I028: one day of cash, card, split, voucher and corrected payments', async ({
  request,
  page,
  browser,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const members: Member[] = await read(await request.get(salon.base + '/members', { headers }));
  const member = members.find((m) => m.role === 'staff')!;
  await expect(
    await request.put(salon.base + '/members/' + member.membershipId + '/permissions', {
      headers,
      data: {
        version: member.version,
        staffCategoryId: null,
        overrides: { viewOwnEarnings: true },
      },
    }),
  ).toBeOK();
  const staffHeaders = { Authorization: 'Bearer ' + (await salon.login('staff')).accessToken };
  const locations: Location[] = await read(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + locations[0]!.id;
  const team: Staff[] = await read(await request.get(base + '/staff', { headers }));
  const staff = team.find((s) => s.displayName === 'EJ Staff')!;
  const email = 'i028-' + randomUUID() + '@example.com';
  await expect(
    await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania/);
  const { token } = await read(
    await request.post('/v1/client/auth/verify', {
      data: { email, code: /\b(\d{6})\b/.exec(mail.text)![1], clientType: 'mobile' },
    }),
  );
  const clientHeaders = { Authorization: 'Bearer ' + token };
  // Yesterday is a complete business day even when CI runs just after midnight.
  const day = addDays(salon.today, -1);
  const business = await serveApp('mobile-business');
  const app = await serveApp('mobile-client');
  const client = await browser.newPage(phone);
  try {
    await seedBusinessLocale(page);
    await page.clock.setFixedTime(new Date(day + 'T18:00:00Z'));
    await page.addInitScript(
      (refresh) => {
        const key = 'beauty.business.refreshToken';
        if (!localStorage.getItem(key)) localStorage.setItem(key, refresh);
      },
      (await salon.login('owner')).refreshToken,
    );
    await client.addInitScript(
      (value) => localStorage.setItem('beauty.client.session', value),
      token,
    );
    const checkout = visitCheckout(page);
    async function check(
      booking: { id: string; hour: number },
      count: number,
      method: 'cash' | 'card' | 'mixed',
      amounts: { cash: number; card: number; other: number },
      voucherCode?: string,
    ) {
      const path = base + '/appointments/' + booking.id;
      const visit: AppointmentDetail = await read(
        await request.get(path, { headers: staffHeaders }),
      );
      expect(visit).toMatchObject({
        status: 'completed',
        paidAt: expect.any(String),
        paymentMethod: method === 'mixed' ? 'card' : method,
        priceGrosze: 8000,
      });
      if (method === 'mixed')
        expect(visit).toMatchObject({ checkoutMethod: 'mixed', splitCashGrosze: 4000 });
      if (voucherCode) {
        const payments = await read(
          await request.get(path + '/gift-voucher-payments', { headers: staffHeaders }),
        );
        expect(payments).toMatchObject({
          totalGrosze: 5000,
          payments: [{ code: voucherCode, amountGrosze: 5000, undoneDate: null }],
        });
      }
      const report: SalonReport = await read(
        await request.get(base + '/reports?from=' + day + '&to=' + day, { headers }),
      );
      expect(report.totals).toMatchObject({ paid: count, revenueGrosze: count * 8000 });
      expect(report.payments).toHaveLength(Object.values(amounts).filter(Boolean).length);
      for (const [key, amount] of Object.entries(amounts)) {
        if (amount)
          expect(report.payments).toContainEqual(
            expect.objectContaining({ method: key, revenueGrosze: amount }),
          );
      }
      const summary: ClientVisitSummary = await read(
        await request.get('/v1/client/me/summary', { headers: clientHeaders }),
      );
      expect(summary.spent).toEqual([
        { currency: 'PLN', visits: count, amountGrosze: count * 8000 },
      ]);
      await open(client, app.url);
      await openClientTab(client, 'visits');
      await client.getByRole('tab', { name: 'Minione' }).click();
      const visits = client.getByRole('button', { name: /EJ Cut, Studio EJ/ });
      await expect(visits).toHaveCount(count);
      const latest = client.getByRole('button', {
        name: new RegExp('^' + booking.hour + ':00 EJ Cut, Studio EJ'),
      });
      await expect(latest.getByText('Odbyła się', { exact: true })).toBeVisible();
      if (voucherCode) {
        await latest.click();
        await expect(client.getByText(/^Opłacono kartą podarunkową: 50(,00)?\s*zł$/)).toBeVisible();
      }
      for (const screen of [page, client])
        expect(await screen.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    }

    async function visit(hour: number, wrong = false) {
      const { id } = await read(
        await request.post(base + '/appointments', {
          headers,
          data: {
            staffId: staff.id,
            serviceId: staff.serviceIds[0],
            start: new Date(zonedToInstant(day, hour * 60, 'Europe/Warsaw')).toISOString(),
            alreadyHappened: true,
            allowOutsideHours: true,
            customer: { name: 'Jan I028', phone: '+48500600028', email },
            ...(wrong ? { paid: true, paymentMethod: 'cash' } : {}),
          },
        }),
      );
      await open(page, business.url);
      await page.getByRole('button', { name: new RegExp(hour + ':00.*Jan I028') }).click();
      return { id: id as string, hour };
    }
    const paid = (label: string) =>
      expect(page.getByText('✓ Opłacono · ' + label, { exact: true })).toBeVisible();
    const cash = await visit(10);
    await checkout.open.click();
    await checkout.method('cash').click();
    await checkout.pay.click();
    await paid('gotówka');
    await check(cash, 1, 'cash', { cash: 8000, card: 0, other: 0 });

    const card = await visit(11);
    await checkout.open.click();
    await checkout.method('card').click();
    await checkout.pay.click();
    await paid('karta');
    await check(card, 2, 'card', { cash: 8000, card: 8000, other: 0 });

    const split = await visit(12);
    await checkout.open.click();
    await checkout.method('mixed').click();
    await page.getByRole('textbox', { name: 'Gotówka', exact: true }).fill('40');
    await checkout.pay.click();
    await paid('mieszana');
    await check(split, 3, 'mixed', { cash: 12000, card: 12000, other: 0 });

    const { code } = await read(
      await request.post(base + '/gift-vouchers', {
        headers,
        data: { amountGrosze: 5000, recipient: 'Jan I028' },
      }),
    );
    const voucher = await visit(13);
    await checkout.open.click();
    await checkout.method('voucher').click();
    await page.getByLabel('Kod karty podarunkowej', { exact: true }).fill(code);
    await page.getByRole('button', { name: /30.*: Kartą$/ }).click();
    await checkout.pay.click();
    await paid('karta');
    await check(voucher, 4, 'card', { cash: 12000, card: 15000, other: 5000 }, code);

    // A simple payment recorded with a walk-in can be corrected without a refund.
    const wrong = await visit(14, true);
    await paid('gotówka');
    await check(wrong, 5, 'cash', { cash: 20000, card: 15000, other: 5000 });
    await page.getByRole('button', { name: 'Zmień', exact: true }).click();
    await page.getByRole('radio', { name: 'Karta', exact: true }).click();
    await paid('karta');
    await check(wrong, 5, 'card', { cash: 12000, card: 23000, other: 5000 });
  } finally {
    await client.close();
    app.server.close();
    business.server.close();
  }
});
