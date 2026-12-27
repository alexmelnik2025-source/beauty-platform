import { expect, test, type Locator } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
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
          },
        ],
      },
    }),
  );
});

async function fits(input: Locator, value: string) {
  await input.fill(value);
  await expect
    .poll(() =>
      input.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return (
          box.left >= 0 &&
          box.right <= innerWidth &&
          el.scrollWidth <= el.clientWidth + 1 &&
          el.scrollHeight <= el.clientHeight + 1
        );
      }),
    )
    .toBe(true);
}

test('team rates and thresholds fit at 200% on 320px', async ({ page }) => {
  for (const name of ['members', 'invitations'])
    await page.route('**/v1/organizations/org/' + name, (r) => r.fulfill({ json: [] }));
  await page.goto(url());
  await openBusinessMenu(page, 'Zespół i grafik');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Anna').click();
  const heading = page.getByText('Ile otrzymuje', { exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await expectAuditTextFits(button('Z kosmetyków 10%'));
  await button('Z usług 45%').click();
  await fits(page.getByLabel('Z usług %', { exact: true }), '45,5');
  await expectAuditTextFits(button('Według obrotu'));
  await button('Według obrotu').click();
  await fits(page.getByLabel('od zł 2'), '13000,50');
  await fits(page.getByLabel('Z usług % 2'), '55,5');
  await expectAuditTextFits(button('+ Dodaj próg'));
  await button('+ Dodaj próg').click();
  await button('Usuń próg 3').click();
  await expectAuditTextFits(button('Nowy procent naliczaj od całego obrotu'));
  await button('Nowy procent naliczaj od całego obrotu').click();
  await expectAuditTextFits(page.getByRole('radio', { name: /Tylko od nadwyżki/ }));
  await expectAuditTextFits(button('Zapisz'));
});

test('report commission fields fit at 200% on 320px', async ({ page }) => {
  await page.route('**' + auditBase + '/reports?*', (r) => {
    return r.fulfill({
      json: {
        ...emptyReport(new URL(r.request().url())),
        series: [],
        servicesRanking: { best: [], worst: [], unsold: [] },
        ownerEarningsGrosze: 0,
        payouts: [],
      },
    });
  });
  await page.goto(url());
  await openBusinessMenu(page, 'Raporty');
  await page.getByTestId('report-open-team').click();
  const section = page.getByTestId('report-commissions');
  await section.getByRole('button', { name: 'Ustaw prowizje' }).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await fits(section.getByLabel('Usługi % — Anna'), '45,5');
  await fits(section.getByLabel('Produkty % — Anna'), '12,5');
  await expectAuditTextFits(section.getByRole('button', { name: 'Zapisz prowizję — Anna' }));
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
