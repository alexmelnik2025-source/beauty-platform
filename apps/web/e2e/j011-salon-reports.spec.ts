import { randomUUID } from 'node:crypto';
import type { Location, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { addDays, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { expectAuditTextFits } from './audit-business';
import { seedBusinessLocale } from './business-locale';
import { openBusinessMenu, serveApp } from './mobile-app';
import { chooseReportRange, chooseReportYear } from './report-period';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 800 },
  isMobile: true,
  hasTouch: true,
});

async function json(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}

test('J011: owner checks service and product revenue by period and VAT on both', async ({
  request,
  page,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations: Location[] = await json(
    await request.get(salon.base + '/locations', { headers }),
  );
  const location = locations[0]!;
  const base = salon.base + '/locations/' + location.id;
  const team: Staff[] = await json(await request.get(base + '/staff', { headers }));
  const person = team[0]!;
  const { today } = salon;
  const yesterday = addDays(today, -1);
  // A walk-in with no contact details and one regular customer. Both paid 80 zł.
  for (const date of [yesterday, today]) {
    await expect(
      await request.post(base + '/appointments', {
        headers,
        data: {
          staffId: person.id,
          serviceId: person.serviceIds[0],
          start: new Date(zonedToInstant(date, 0, location.timezone)).toISOString(),
          alreadyHappened: true,
          paid: true,
          paymentMethod: 'card',
          customer:
            date === today
              ? { name: 'Jan J011', phone: '+48500600911' }
              : { name: 'Gość', phone: '' },
        },
      }),
    ).toBeOK();
  }
  const name = 'Serum ' + 'regenerujące '.repeat(5).trim();
  const unitPriceGrosze = 6_150_000;
  const { id: productId } = await json(
    await request.post(base + '/products', {
      headers,
      data: { name, priceGrosze: unitPriceGrosze, stockQuantity: 20 },
    }),
  );
  await expect(
    await request.post(base + '/counter-sales', {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data: {
        paymentMethod: 'cash',
        items: [{ productId, quantity: 20, available: 20, unitPriceGrosze }],
      },
    }),
  ).toBeOK();

  const { refreshToken } = await salon.login('owner');
  await seedBusinessLocale(page);
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    refreshToken,
  );
  const app = await serveApp('mobile-business');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const products = page.getByTestId('report-open-products');
  const million = /1\s*230\s*000,00\s*zł/;
  async function checkPeriod(
    from: string,
    count: number,
    action: () => Promise<void>,
    monthly = false,
  ) {
    // The calendar also requests today's report, without a granularity.
    const response = page.waitForResponse((r) => {
      const url = new URL(r.url());
      return url.pathname === base + '/reports' && url.searchParams.has('granularity');
    });
    await action();
    const report = await response;
    expect(report.ok()).toBeTruthy();
    expect(await report.json()).toMatchObject({
      from,
      to: today,
      granularity: monthly ? 'month' : 'day',
      totals: { revenueGrosze: from === today ? 8000 : 16000 },
      products: { totalGrosze: 123_000_000 },
    });
    const summary = page.getByTestId('report-summary');
    const chart = summary.getByRole('group', { name: monthly ? /według miesięcy/ : /według dni/ });
    await expect(chart.getByRole('button')).toHaveCount(count);
    await expect(page.getByTestId('report-open-services')).toContainText(
      from === today ? /80,00\s*zł/ : /160,00\s*zł/,
    );
    await expect(products).toContainText(million);
    await expectAuditTextFits(summary);
    await expectAuditTextFits(products);
  }
  try {
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await checkPeriod(today.slice(0, 8) + '01', Number(today.slice(8)), () =>
      openBusinessMenu(page, 'Raporty'),
    );
    await checkPeriod(
      today.slice(0, 4) + '-01-01',
      Number(today.slice(5, 7)),
      () => chooseReportYear(page, Number(today.slice(0, 4))),
      true,
    );
    await checkPeriod(today, 1, () => button('Dziś').tap());
    const week = addDays(today, -6);
    await checkPeriod(week, 7, () => chooseReportRange(page, week, today, 'Pokaż raport'));
    await products.tap();
    await expect(page.getByTestId('report-products')).toContainText(name);
    await expect(page.getByTestId('report-products')).toContainText(million);
    await expectAuditTextFits(page.getByTestId('report-products'));

    await button('‹ Raporty').tap();
    await button('‹ Wróć').tap();
    await page.getByRole('tab', { name: 'Kalendarz', exact: true }).tap();
    await page.getByTestId('calendar-summary-action').tap();
    const money = page.getByTestId('day-money');
    await money.getByText('VAT', { exact: true }).tap();
    const settings = page.getByTestId('vat-settings');
    await settings.getByRole('radio', { name: 'Salon płaci VAT, Tak' }).tap();
    await expect(settings.getByLabel('VAT na usługi %')).toHaveValue('8');
    await expect(settings.getByLabel('VAT na kosmetyki %')).toHaveValue('23');
    await expectAuditTextFits(settings);
    await button('Zapisz').tap();
    await expect(button('Zapisz')).toHaveCount(0);
    expect(
      await json(await request.get(base + '/reports/vat-settings', { headers })),
    ).toMatchObject({
      configured: true,
      vatPayer: true,
      serviceVatPercent: 8,
      productVatPercent: 23,
    });
    await settings.getByRole('button', { name: 'Podsumowanie dnia' }).tap();
    // VAT included in gross prices: 80 × 8/108 + 1,230,000 × 23/123.
    await expect(money).toContainText(/VAT\s*−\s*230[\s\u200b]*005,93\s*zł/);
    await expectAuditTextFits(money);
  } finally {
    app.server.close();
  }
});
