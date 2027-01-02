import { expect, it, vi } from 'vitest';
import { BusinessApi, type SalonReport, type TillClose } from '../src/api';
import { changeSaleStaff } from '../src/orderSales';
import { toggleMethod, type PaymentMethod } from '../src/payment';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { tillOf } from '../src/till';
import { mayUseCoupons } from '../src/visitCoupons';

const date = '2027-01-01';
const report = {
  from: date,
  to: date,
  scope: 'location',
  location: { currency: 'PLN' },
  totals: { completed: 2, paid: 2, revenueGrosze: 101 },
  payments: [
    { method: 'cash', paid: 1, revenueGrosze: 100 },
    { method: 'unknown', paid: 1, revenueGrosze: 1 },
  ],
  tips: { totalGrosze: 9 },
} as SalonReport;

const close = {
  date,
  currency: 'PLN',
  visitsCashGrosze: 0,
  vouchersCashGrosze: 0,
  bonusesGrosze: 0,
  otherPayments: [{ method: 'card', totalGrosze: 99 }],
} as TillClose;

it('honours zero closing bonuses after reversal and counts the unclassified grosz once', () => {
  const bonusPayment = {
    method: 'bonusy',
    paid: 1,
    serviceGrosze: 100,
    productsGrosze: 0,
  } as const;
  expect(tillOf({ ...report, bonusPayment }, date, close)).toStrictEqual({
    revenueGrosze: 100,
    currency: 'PLN',
    own: false,
    unpaid: 0,
    tipsGrosze: 9,
    methods: [
      { method: 'card', revenueGrosze: 99 },
      { method: 'cash', revenueGrosze: 0 },
      { method: 'unknown', paid: 1, revenueGrosze: 1 },
    ],
  });
});

it.each([
  { method: 'card', totalGrosze: 0.5 },
  { method: 'unknown', totalGrosze: 1 },
  { method: 'wallet', totalGrosze: 99 },
])('discards the entire closing for an invalid terminal row %j', (row) => {
  const invalid = {
    ...close,
    visitsCashGrosze: 50,
    otherPayments: [...close.otherPayments, row],
  } as TillClose;
  expect(tillOf(report, date, invalid)).toMatchObject({
    revenueGrosze: 101,
    methods: report.payments,
    tipsGrosze: 9,
  });
});

it('rejects fractional payment rows even when their sum is a whole number of grosze', () => {
  const payments = report.payments.map((row) => ({ ...row, revenueGrosze: 50.5 }));
  expect(tillOf({ ...report, payments }, date, close)).toBeNull();
});

const owner: SalonChoice = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  orgName: 'Org',
  locationName: 'Salon',
  city: 'Warsaw',
  currency: 'PLN',
};
const path = 'https://api.test/v1/organizations/org/locations/loc/appointments/visit';

function server() {
  const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const api = new BusinessApi(
    'https://api.test',
    {
      get: async () => 'refresh-token-0123456789abc',
      set: async () => {},
    },
    (url, init) =>
      url.endsWith('/v1/auth/refresh')
        ? Promise.resolve(
            Response.json({
              accessToken: 'access',
              expiresIn: 900,
              refreshToken: 'refresh-token-0123456789new',
            }),
          )
        : request(url, init),
  );
  return { api, request };
}

it('reopens coupons after undoing an unknown payment and sends only the replacement method', async () => {
  const { api, request } = server();
  const visit = { customer: { id: 'client' }, status: 'completed', paidAt: null, version: 8 };
  request
    .mockResolvedValueOnce(Response.json(visit))
    .mockResolvedValueOnce(Response.json({ ...visit, version: 9, paidAt: '2027-01-01T10:00:00Z' }));
  const previous = 'wallet' as PaymentMethod;
  const undone = await api.setPaid('org', 'loc', 'visit', 7, false, previous, 99, 'old');
  expect(mayUseCoupons(undone, true)).toBe(true);
  const paid = await api.setPaid(
    'org',
    'loc',
    'visit',
    undone.version,
    true,
    toggleMethod(previous, 'blik'),
    0,
  );
  expect(mayUseCoupons(paid, true)).toBe(false);
  expect(
    request.mock.calls.map(([url, init]) => [url, init?.method, JSON.parse(String(init?.body))]),
  ).toStrictEqual([
    [path + '/payment', 'POST', { version: 7, paid: false }],
    [path + '/payment', 'POST', { version: 8, paid: true, method: 'blik' }],
  ]);
});

it('surfaces a stale seller edit after returning the last priced item without replaying the return', async () => {
  const { api, request } = server();
  const remaining = {
    sales: [
      {
        id: 'sample',
        productId: 'gel',
        name: 'Gel',
        quantity: 1,
        unitPriceGrosze: 0,
        totalGrosze: 0,
      },
    ],
    totalGrosze: 0,
  };
  request
    .mockResolvedValueOnce(Response.json(remaining))
    .mockResolvedValueOnce(
      Response.json({ error: { code: 'NOT_FOUND', message: 'Sale removed' } }, { status: 404 }),
    );
  await expect(api.removeProductSale('org', 'loc', 'visit', 'sale')).resolves.toStrictEqual(
    remaining,
  );
  await expect(changeSaleStaff(api, owner, 'visit', 'sale', null)).rejects.toMatchObject({
    status: 404,
    code: 'NOT_FOUND',
  });
  const sale = path + '/products/sale';
  expect(request.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toStrictEqual([
    [sale, 'DELETE', undefined],
    [sale, 'PATCH', JSON.stringify({ saleStaffId: null })],
  ]);
});
