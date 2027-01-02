import type { AppointmentDetail, Location, SalonReport } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { addDays, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

test.use({
  viewport: { width: 320, height: 800 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

async function read(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}

test('J004: settle salon visits by cash, card, equal split, transfer and other', async ({
  request,
  page,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations: Location[] = await read(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + locations[0]!.id;
  const create = async (path: string, data: object): Promise<string> =>
    (await read(await request.post(base + path, { headers, data }))).id;

  const cases = [
    ['cash', 'gotówka', 8000],
    ['card', 'karta', 10_000_000],
    ['mixed', 'mieszana', 8002],
    ['transfer', 'przelew', 1],
    ['other', 'inna', 2500],
    ['cash', 'gotówka', 0],
  ] as const;
  const serviceIds = await Promise.all(
    cases.map(([method, , priceGrosze]) =>
      create('/services', {
        name: 'J004 ' + method + priceGrosze,
        durationMinutes: 30,
        priceGrosze,
      }),
    ),
  );
  const staffId = await create('/staff', { displayName: 'J004', serviceIds });
  // Yesterday allows past walk-ins even when the test runs before opening time.
  const day = addDays(salon.today, -1);
  const visits = [];
  for (const [index, [method, label, priceGrosze]] of cases.entries()) {
    const hour = 10 + index;
    const id = await create('/appointments', {
      staffId,
      serviceId: serviceIds[index],
      start: new Date(zonedToInstant(day, hour * 60, 'Europe/Warsaw')).toISOString(),
      alreadyHappened: true,
      allowOutsideHours: true,
      customer:
        index === 0
          ? { name: 'Jan J004', phone: '+48500600004' }
          : { name: 'Jan J004' + (method === 'card' ? ' Kowalski'.repeat(10) : ''), phone: '' },
    });
    visits.push({ hour, id, method, label, priceGrosze });
  }
  await page.clock.setFixedTime(new Date(day + 'T18:00:00Z'));
  await seedBusinessLocale(page);
  await page.addInitScript(
    (token) => {
      const key = 'beauty.business.refreshToken';
      if (!localStorage.getItem(key)) localStorage.setItem(key, token);
    },
    (await salon.login('owner')).refreshToken,
  );

  const business = await serveApp('mobile-business');
  const checkout = visitCheckout(page);
  try {
    await page.goto(business.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    for (const { hour, id, method, label, priceGrosze } of visits) {
      await test.step(method + ' ' + priceGrosze, async () => {
        await page.getByRole('button', { name: new RegExp(hour + ':00.*Jan J004') }).click();
        await checkout.open.click();
        await checkout.method(method).click();
        if (method === 'mixed') {
          await page.getByRole('textbox', { name: 'Gotówka', exact: true }).fill('40,01');
        }
        await expect(checkout.pay).toBeEnabled();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
        await checkout.pay.click();
        await expect(page.getByText('✓ Opłacono · ' + label, { exact: true })).toBeVisible();

        const visit: AppointmentDetail = await read(
          await request.get(base + '/appointments/' + id, { headers }),
        );
        expect(visit).toMatchObject({
          status: 'completed',
          paidAt: expect.any(String),
          priceGrosze,
          paymentMethod: method === 'mixed' ? 'card' : method,
        });
        if (method === 'mixed')
          expect(visit).toMatchObject({ checkoutMethod: 'mixed', splitCashGrosze: 4001 });
        await checkout.skip.click();
        await page.getByRole('button', { name: pl.visit.back, exact: true }).click();
      });
    }
    const report: SalonReport = await read(
      await request.get(base + '/reports?from=' + day + '&to=' + day, { headers }),
    );
    expect(report.totals).toMatchObject({ paid: 6, revenueGrosze: 10_018_503 });
    expect(Object.fromEntries(report.payments.map((p) => [p.method, p.revenueGrosze]))).toEqual({
      cash: 12001,
      card: 10_004_001,
      transfer: 1,
      other: 2500,
    });
  } finally {
    business.server.close();
  }
});
