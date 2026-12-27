import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
const preview = useAuditPreview();
function emptyReport(url: URL) {
  return {
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    scope: 'location',
    location: { currency: 'PLN' },
    totals: {
      visits: 0,
      paid: 0,
      revenueGrosze: 0,
      averageTicketGrosze: 0,
      completed: 0,
      upcoming: 0,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
      clients: 0,
      newClients: 0,
      online: 0,
    },
    services: [],
    categories: [],
    staff: [],
    weekdays: [],
    days: [],
    payments: [],
    busyHours: [],
    topClients: [],
    unbookedServices: [],
    tips: { totalGrosze: 0, staff: [] },
    products: { totalGrosze: 0 },
    writeOffs: { quantity: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    idleProducts: { items: [] },
    giftVouchers: { sold: 0, payments: 0, activeBalanceGrosze: 0, expired: 0 },
    discounts: { totalGrosze: 0 },
    tillCloses: { days: [] },
    leadTime: { visits: 0 },
    cancelNotice: { cancelled: 0 },
    channels: { online: 0 },
    occupancy: { staff: [] },
    rebooking: { clients: 0 },
    newcomers: { clients: 0 },
    returnInterval: { intervals: 0 },
    marketing: { clients: 0 },
  };
}

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('saves just the product rate and displays the returned payout', async ({ page }) => {
      await installAuditSession(page, 'owner');
      let rate = 0;
      const staff = () => [
        {
          staffId: 'anna',
          displayName: 'Anna',
          active: true,
          commissionPercent: 40,
          productCommissionPercent: rate,
        },
      ];
      await page.route('**' + auditBase + '/reports/commissions', (route) =>
        route.fulfill({ json: { staff: staff() } }),
      );
      await page.route('**' + auditBase + '/reports/commissions/anna', (route) => {
        expect(route.request().method()).toBe('PUT');
        expect(route.request().postDataJSON()).toEqual({ productCommissionPercent: 10.5 });
        rate = 10.5;
        return route.fulfill({ json: { staff: staff() } });
      });
      await page.route('**' + auditBase + '/reports?*', (route) =>
        route.fulfill({
          json: {
            ...emptyReport(new URL(route.request().url())),
            series: [],
            servicesRanking: { best: [], worst: [], unsold: [] },
            ownerEarningsGrosze: 6000,
            payouts: [
              {
                staffId: 'anna',
                name: 'Anna',
                servicesCount: 1,
                revenueGrosze: 10000,
                commissionPercent: 40,
                commissionGrosze: 4000,
                productsGrosze: 2000,
                productCommissionPercent: rate,
                productCommissionGrosze: rate ? 210 : 0,
                tipsGrosze: 500,
                payoutGrosze: rate ? 4710 : 4500,
              },
            ],
          },
        }),
      );
      await page.route('**' + auditBase + '/reports/day-summary?*', (route) => {
        const person = {
          services: [],
          productsQuantity: 1,
          productsGrosze: 2000,
          tipsGrosze: 0,
          totalGrosze: 2000,
          commissionPercent: null,
          commissionGrosze: 0,
        };
        return route.fulfill({
          json: {
            scope: 'location',
            staff: [
              {
                ...person,
                id: 'a',
                name: 'Anna',
                productCommissionPercent: 10,
                productCommissionGrosze: 200,
                payoutGrosze: 200,
              },
              {
                ...person,
                id: 'b',
                name: 'Ewa',
                productCommissionPercent: 0,
                productCommissionGrosze: 0,
                payoutGrosze: 0,
              },
            ],
            payments: [],
            totalGrosze: 4000,
            ownerShareGrosze: 3800,
          },
        });
      });
      await page.goto(preview());
      await page.getByTestId('calendar-summary-action').click();
      await page.getByTestId('day-top').click();
      const person = page.getByTestId('day-person-screen');
      await page.getByTestId('day-staff-a').click();
      await expect(person).toContainText(/Dla specjalisty, 10%\s*−\s2\s*zł/);
      await page.getByTestId('day-person-back').click();
      await page.getByTestId('day-staff-b').click();
      await expect(person).toContainText(/Dla specjalisty\s*0\s*zł/);
      await expect(person).not.toContainText('%');
      await page.getByTestId('day-person-back').click();
      await page.getByTestId('day-team-back').click();
      await page.getByTestId('day-summary-back').click();
      await openBusinessMenu(page, 'Raporty');
      await page.getByTestId('report-open-team').click();
      const section = page.getByTestId('report-commissions');
      await section.getByRole('button', { name: 'Ustaw prowizje' }).click();
      const products = section.getByLabel('Produkty % — Anna');
      await expect(section.getByLabel('Usługi % — Anna')).toHaveValue('40');
      await expect(products).toHaveValue('0');
      await products.fill('100,1');
      const save = section.getByRole('button', { name: 'Zapisz prowizję — Anna' });
      await save.click();
      await expect(products).toHaveAttribute('aria-invalid', 'true');
      await products.fill('10,5');
      await save.click();
      await expect(save).toBeDisabled();
      await expect(section).not.toContainText('zł');
      const payout = page.getByTestId('report-payout-anna');
      await payout.getByRole('button').click();
      await expect(payout).toContainText(/produkty 20,00.*prowizja od produktów 10,5% = 2,10/);
      await expect(payout).toContainText('Do wypłaty: 47,10');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}

test('names the price a percent was counted from; no percent when the period has both', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const paid = {
    servicesCount: 1,
    revenueGrosze: 10800,
    commissionPercent: 40,
    commissionGrosze: 4000,
    productsGrosze: 12300,
    productCommissionPercent: 10,
    productCommissionGrosze: 1000,
    tipsGrosze: 0,
    payoutGrosze: 5000,
  };
  await page.route('**' + auditBase + '/reports?*', (route) =>
    route.fulfill({
      json: {
        ...emptyReport(new URL(route.request().url())),
        series: [],
        servicesRanking: { best: [], worst: [], unsold: [] },
        ownerEarningsGrosze: 6000,
        payouts: (['net', 'mixed'] as const).map((base) => ({
          ...paid,
          staffId: base,
          name: base,
          commissionBase: base,
          productCommissionBase: base,
        })),
      },
    }),
  );
  await page.goto(preview());
  await openBusinessMenu(page, 'Raporty');
  await page.getByTestId('report-open-team').click();
  const texts = { net: '40% od ceny bez VAT = 40,00', mixed: 'Prowizja: 40,00' };
  const products = { net: '10% od ceny bez VAT = 10,00', mixed: 'od produktów 10,00' };
  for (const base of ['net', 'mixed'] as const) {
    const payout = page.getByTestId('report-payout-' + base);
    await payout.getByRole('button').click();
    await expect(payout).toContainText(texts[base]);
    await expect(payout).toContainText(products[base]);
  }
});
