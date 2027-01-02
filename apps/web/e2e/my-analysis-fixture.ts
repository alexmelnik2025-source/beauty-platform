import type { Page } from '@playwright/test';
import type { MyAnalysis } from '../../mobile-business/src/api';
import { auditBase } from './audit-business';

type Earnings = MyAnalysis['current'];
const earned = (
  from: string,
  to: string,
  servicesGrosze: number,
  tipsGrosze: number,
  productsGrosze: number,
): Earnings => ({
  from,
  to,
  servicesGrosze,
  tipsGrosze,
  productsGrosze,
  totalGrosze: servicesGrosze + tipsGrosze + productsGrosze,
});

/** The numbers of the picture the owner approved. */
export const analysis: MyAnalysis = {
  today: '2026-12-27',
  currency: 'PLN',
  staffName: 'Anna',
  own: true,
  goal: { amountGrosze: null, version: 0 },
  current: earned('2026-12-01', '2026-12-27', 576_000, 54_000, 18_000),
  previousToDate: earned('2026-11-01', '2026-11-27', 540_000, 50_000, 15_000),
  previous: earned('2026-11-01', '2026-11-30', 630_000, 62_000, 20_000),
  returning: [
    { months: 3, clients: 200, returned: 148, percent: 74 },
    { months: 6, clients: 150, returned: 123, percent: 82 },
  ],
};

/** The salon's report with one specialist who had visits; the other one had none. */
export function teamReport(url: URL) {
  const none = { totalGrosze: 0, quantity: 0, items: [], staff: [] };
  return {
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    scope: 'location',
    location: { currency: 'PLN' },
    totals: {
      visits: 9,
      paid: 9,
      revenueGrosze: 90_000,
      averageTicketGrosze: 10_000,
      completed: 9,
      upcoming: 0,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
      clients: 9,
      newClients: 0,
      online: 0,
    },
    amounts: {
      turnoverGrosze: 90_000,
      commissionsGrosze: 36_000,
      tipsDueGrosze: 0,
      payoutGrosze: 36_000,
    },
    services: [],
    categories: [],
    staff: [
      {
        id: 'staff',
        displayName: 'Anna',
        completed: 9,
        noShow: 0,
        revenueGrosze: 90_000,
        paid: 9,
        cancelledByClient: 0,
        cancelledBySalon: 0,
        commissionPercent: 40,
        commissionGrosze: 36_000,
      },
    ],
    payouts: [
      {
        staffId: 'staff',
        name: 'Anna',
        servicesCount: 9,
        revenueGrosze: 90_000,
        commissionPercent: 40,
        commissionGrosze: 36_000,
        productsGrosze: 0,
        productCommissionPercent: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 0,
        payoutGrosze: 36_000,
      },
    ],
    weekdays: [],
    days: [],
    payments: [],
    busyHours: [],
    topClients: [],
    unbookedServices: [],
    tips: { totalGrosze: 0, staff: [] },
    products: none,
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

/** What the owner's reports need besides the session. */
export async function routeOwnerReports(page: Page, others: { id: string; name: string }[] = []) {
  await page.route('**' + auditBase + '/reports?*', (route) =>
    route.fulfill({ json: teamReport(new URL(route.request().url())) }),
  );
  await page.route('**' + auditBase + '/reports/commissions', (route) =>
    route.fulfill({ json: { staff: [] } }),
  );
  await page.route('**' + auditBase + '/my-statement?*', (route) =>
    route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'none' } } }),
  );
  await page.route('**' + auditBase + '/staff', (route) =>
    route.fulfill({
      json: [{ id: 'staff', name: 'Anna' }, ...others].map(({ id, name }, sortOrder) => ({
        id,
        locationId: 'loc',
        userId: null,
        displayName: name,
        active: true,
        languages: ['pl'],
        specialties: [],
        customSpecialty: null,
        serviceIds: [],
        bio: null,
        sortOrder,
        version: 1,
        photoUrl: null,
        createdAt: '2026-11-01T08:00:00Z',
        updatedAt: '2026-11-01T08:00:00Z',
      })),
    }),
  );
}
