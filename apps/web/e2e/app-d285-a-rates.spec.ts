import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
const t = DICTIONARIES.pl;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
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
    products: { totalGrosze: 0, quantity: 0, items: [], suppliers: [] },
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

for (const failure of ['timeout', '502']) {
  test(
    'owner retries a commission after ' + failure + ' without repeating an applied write',
    async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.clock.install();
      const reports = '**' + auditBase + '/reports';
      await page.route(reports + '?*', (route) =>
        route.fulfill({ json: emptyReport(new URL(route.request().url())) }),
      );
      const person = {
        staffId: 'staff',
        displayName: 'Anna',
        active: true,
        commissionPercent: 25,
        productCommissionPercent: 10,
      };
      let reads = 0;
      await page.route(reports + '/rate-steps', (route) => {
        reads++;
        return route.fulfill({ json: { staff: [person] } });
      });
      let writes = 0;
      await page.route(reports + '/commissions/staff', async (route) => {
        writes++;
        expect(route.request().postDataJSON()).toEqual({ commissionPercent: 32.5 });
        if (failure === 'timeout' && writes === 1) return;
        person.commissionPercent = 32.5;
        if (writes === 1) return route.fulfill({ status: 502, json: { code: 'BAD_GATEWAY' } });
        await route.fulfill({ json: { staff: [person] } });
      });
      await page.goto(preview());
      await openBusinessMenu(page, t.reports.open);
      await page.getByTestId('report-open-team').click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const section = page.getByTestId('report-commissions');
      await section.getByRole('button', { name: t.reports.commissionsSet }).click();
      const input = section.getByLabel(t.reports.commissionServices + ' % — Anna');
      await input.fill('32,5');
      const save = section.getByRole('button', {
        name: fill(t.reports.commissionSaveFor, { name: 'Anna' }),
      });
      await save.click();
      await expect.poll(() => writes).toBe(1);
      if (failure === 'timeout') await page.clock.fastForward(31000);
      await expect(input).toBeEditable({ timeout: 3000 });
      await expect(input).toHaveValue('32,5');
      await save.click();
      await expect(section.getByText(t.reports.commissionSaved)).toBeVisible();
      expect(writes).toBe(failure === 'timeout' ? 2 : 1);
      expect(reads).toBe(2);
      await expectAuditTextFits(section);
    },
  );
}
