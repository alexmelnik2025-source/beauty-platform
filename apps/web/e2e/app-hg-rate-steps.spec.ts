import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });
test('the owner can compare both methods, save steps and restore a fixed service rate', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const path = '**' + auditBase + '/reports/commissions';
  const base = {
    staffId: 'staff',
    displayName: 'Anna',
    active: true,
    commissionPercent: 45,
    productCommissionPercent: 10,
  };
  const writes: unknown[] = [];
  for (const name of ['members', 'invitations'])
    await page.route('**/v1/organizations/org/' + name, (r) => r.fulfill({ json: [] }));
  await page.route('**' + auditBase + '/reports/rate-steps', (r) =>
    r.fulfill({ json: { staff: [base] } }),
  );
  await page.route(path + '/staff', (r) => {
    expect(r.request().method()).toBe('PATCH');
    const change = r.request().postDataJSON();
    writes.push(change);
    return r.fulfill({ json: { staff: [{ ...base, ...change, monthServicesGrosze: 1450000 }] } });
  });
  await page.goto(url());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await openBusinessMenu(page, 'Zespół i grafik');
  await button('Anna').click();
  await button('Z usług 45%').click();
  await button('Według obrotu').click();
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await field('od zł 2').fill('13 000');
  await field('Z usług % 2').fill('50');
  await button('+ Dodaj próg').click();
  await field('od zł 3').fill('16000');
  await field('Z usług % 3').fill('55');
  await expect(page.getByText(/8\s?800 zł/)).toBeVisible();
  await button('Nowy procent naliczaj od całego obrotu').click();
  await page.getByRole('radio', { name: /Tylko od nadwyżki/ }).click();
  await expect(page.getByText(/7\s?350 zł/)).toBeVisible();
  await button('Zapisz').click();
  await expect(page.getByText(/Jeszcze 1\s?500 zł do 55%/)).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '90');
  expect(writes).toEqual([
    {
      ratePlan: {
        wholeMonth: false,
        steps: [
          { fromGrosze: 0, percent: 45 },
          { fromGrosze: 1300000, percent: 50 },
          { fromGrosze: 1600000, percent: 55 },
        ],
      },
    },
  ]);
  await button('Z usług 45–55%').click();
  await button('Usuń próg 3').click();
  await expect(field('od zł 3')).toHaveCount(0);
  await button('Stały').click();
  await button('Zapisz').click();
  await expect(button('Z usług 45%')).toBeVisible();
  expect(writes[1]).toEqual({ commissionPercent: 45 });
  await expect(page.getByRole('progressbar')).toHaveCount(0);
});

test('a specialist sees only personal progress and the top-up without editing rates', async ({
  page,
}) => {
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  await page.route('**' + auditBase + '/reports/rate-steps', (r) =>
    r.fulfill({
      json: {
        staff: [
          {
            staffId: 'staff',
            displayName: 'Anna',
            active: true,
            commissionPercent: 45,
            productCommissionPercent: 10,
            ratePlan: {
              wholeMonth: true,
              steps: [
                { fromGrosze: 0, percent: 45 },
                { fromGrosze: 1300000, percent: 50 },
                { fromGrosze: 1600000, percent: 55 },
              ],
            },
            monthServicesGrosze: 1450000,
          },
        ],
      },
    }),
  );
  await page.route('**' + auditBase + '/reports/day-summary?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    expect(params.get('withSteps')).toBe('1');
    return r.fulfill({
      json: {
        date: params.get('date'),
        scope: 'own',
        staff: [
          {
            id: 'staff',
            name: 'Anna',
            services: [{ id: 'cut', name: 'Cut', quantity: 1, amountGrosze: 8000 }],
            commissionPercent: 50,
            commissionGrosze: 68600,
            monthTopUpGrosze: 64600,
            productsQuantity: 0,
            productsGrosze: 0,
            productCommissionGrosze: 0,
            productCommissionPercent: 10,
            tipsGrosze: 0,
            totalGrosze: 8000,
            payoutGrosze: 68600,
          },
        ],
        payments: [],
        totalGrosze: 8000,
        ownerShareGrosze: null,
      },
    });
  });
  await page.goto(url());
  await openBusinessMenu(page, 'Mój profil');
  await expect(page.getByText(/Jeszcze 1\s?500 zł do 55%/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Z usług/ })).toHaveCount(0);
  await page.reload();
  await page.getByTestId('calendar-summary-action').click();
  const panel = page.getByTestId('day-money');
  // The whole amount, then what it is made of; steps have no single percent.
  await expect(panel).toContainText(/Dla specjalisty\s*686\s*zł/);
  await expect(panel).toContainText(/Z usług, 50%\s*40\s*zł/);
  await expect(panel).toContainText(/Dopłata za miesiąc\s*646\s*zł/);
  await expect(panel).not.toContainText('Napiwki');
  await expect(panel).not.toContainText(/salon/i);
});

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

test('the older commissions form keeps the steps and edits only the products percent', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const plan = {
    wholeMonth: false,
    steps: [
      { fromGrosze: 0, percent: 45 },
      { fromGrosze: 1600000, percent: 55 },
    ],
  };
  const person = (staffId: string, displayName: string, product: number) => ({
    staffId,
    displayName,
    active: true,
    commissionPercent: 45,
    productCommissionPercent: product,
  });
  let product = 10;
  let boStepped = false;
  await page.route('**' + auditBase + '/reports/rate-steps', (r) =>
    r.fulfill({
      json: {
        staff: [
          { ...person('anna', 'Anna', product), ratePlan: plan, monthServicesGrosze: 1600000 },
          { ...person('bo', 'Bo', 0), ...(boStepped ? { ratePlan: plan } : {}) },
        ],
      },
    }),
  );
  const writes: unknown[] = [];
  await page.route('**' + auditBase + '/reports/commissions/*', (r) => {
    expect(r.request().method()).toBe('PUT');
    writes.push(r.request().postDataJSON());
    if (r.request().url().endsWith('/bo')) {
      boStepped = true;
      return r.fulfill({
        status: 409,
        json: { error: { code: 'COMMISSION_STEPS_SET', message: 'Steps are set' } },
      });
    }
    product = 12.5;
    // The fixed-rate route does not mention the steps.
    return r.fulfill({ json: { staff: [person('anna', 'Anna', product), person('bo', 'Bo', 0)] } });
  });
  const payout = (staffId: string, name: string, percent: number | null, commission: number) => ({
    staffId,
    name,
    servicesCount: 1,
    revenueGrosze: 1600000,
    commissionPercent: percent,
    commissionGrosze: commission,
    productsGrosze: 0,
    productCommissionPercent: 0,
    productCommissionGrosze: 0,
    tipsGrosze: 0,
    payoutGrosze: commission,
  });
  await page.route('**' + auditBase + '/reports?*', (r) =>
    r.fulfill({
      json: {
        ...emptyReport(new URL(r.request().url())),
        series: [],
        servicesRanking: { best: [], worst: [], unsold: [] },
        ownerEarningsGrosze: 0,
        payouts: [payout('anna', 'Anna', null, 735000), payout('bo', 'Bo', null, 0)],
      },
    }),
  );
  await page.goto(url());
  await openBusinessMenu(page, 'Raporty');
  await page.getByTestId('report-open-team').click();

  // The amount stands alone when no single percent gives it.
  const row = (id: string) => page.getByTestId('report-payout-' + id);
  await row('anna').getByRole('button').click();
  await expect(row('anna')).toContainText(/Prowizja: 7\s?350,00\s?zł ·/);
  await row('bo').getByRole('button').click();
  await expect(row('bo')).toContainText('Prowizja: brak');

  const section = page.getByTestId('report-commissions');
  await section.getByRole('button', { name: 'Ustaw prowizje' }).click();
  await expect(section.getByText('45–55%', { exact: true })).toBeVisible();
  await expect(section.getByLabel('Usługi % — Anna')).toHaveCount(0);
  const products = section.getByLabel('Produkty % — Anna');
  await products.fill('12,5');
  const save = (name: string) => section.getByRole('button', { name: 'Zapisz prowizję — ' + name });
  await save('Anna').click();
  await expect(section.getByRole('status')).toHaveText('Zapisano.');
  await expect(section.getByText('45–55%', { exact: true })).toBeVisible();
  await expect(products).toHaveValue('12,5');

  // Steps set meanwhile on another device: the refusal is explained and the range replaces the field.
  await section.getByLabel('Usługi % — Bo').fill('50');
  await save('Bo').click();
  await expect(section.getByRole('alert')).toContainText('Zespół i grafik');
  await expect(section.getByLabel('Usługi % — Bo')).toHaveCount(0);
  await expect(section.getByText('45–55%', { exact: true })).toHaveCount(2);
  expect(writes).toEqual([{ productCommissionPercent: 12.5 }, { commissionPercent: 50 }]);
  await section.screenshot({ path: 'e2e/screenshots/rate-steps-commissions-320.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
