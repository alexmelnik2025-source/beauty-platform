import { expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type DayReport } from '../src/api';
import { readDayReport, type ReportPerson } from '../src/dayReport';
import { countWord, payParts, servedText } from '../src/screens/dayReportWords';

const salon = { orgId: 'org', locationId: 'salon', currency: 'PLN', role: 'owner' };
const empty: DayReport = {
  date: '2026-10-25',
  currency: 'PLN',
  scope: 'location',
  settles: false,
  clients: 0,
  services: 0,
  revenueGrosze: 0,
  servicesGrosze: 0,
  productsGrosze: 0,
  commissionGrosze: 0,
  payments: [],
  staff: [],
  net: null,
  sale: null,
};
const read = (authed: ReturnType<typeof vi.fn>) =>
  readDayReport({ authed } as unknown as BusinessApi, salon, empty.date);

it('accepts a real zero day and keeps both zero counts', async () => {
  expect(await read(vi.fn().mockResolvedValue(empty))).toEqual(empty);
  expect(servedText(empty, 'en')).toBe('0\u00a0clients · 0\u00a0services');
});

it.each([
  null,
  {},
  { ...empty, staff: null },
  { ...empty, payments: null },
  { ...empty, revenueGrosze: undefined },
  { ...empty, date: '2026-10-24' },
  { ...empty, staff: [null] },
  { ...empty, sale: { revenueGrosze: 500 } },
])('rejects unusable reports without requesting older endpoints (%#)', async (data) => {
  const request = vi.fn().mockResolvedValue(data);
  await expect(read(request)).rejects.toBeInstanceOf(ApiError);
  expect(request).toHaveBeenCalledTimes(1);
});

it('does not combine an older summary with the net of another day', async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(404, 'missing'))
    .mockResolvedValueOnce({ ...empty, totalGrosze: 0, ownerShareGrosze: 0 })
    .mockResolvedValueOnce({ ...empty, date: '2026-10-24', netGrosze: 500 });
  await expect(read(request)).rejects.toBeInstanceOf(ApiError);
});

it('omits an unknown client count', () => {
  expect(servedText({ services: 2 } as ReportPerson, 'en')).toBe('2\u00a0services');
});

it('omits missing rates without hiding the commissions', () => {
  const person = {
    services: 2,
    serviceCommissionGrosze: 400,
    productCommissionGrosze: 100,
    monthTopUpGrosze: 0,
  } as ReportPerson;
  expect(payParts(person, 'Top-up', 'en')).toEqual({
    percent: null,
    parts: [
      { label: 'From services', amount: 400, percent: null },
      { label: 'From products', amount: 100, percent: null },
    ],
  });
});

it('uses the unknown count on the salon tile if clients are omitted', async () => {
  const request = vi.fn().mockResolvedValue({ ...empty, clients: undefined });
  expect((await read(request)).clients).toBeNull();
});

it('keeps the legacy zero day without asking for the owner net as a manager', async () => {
  const authed = vi.fn().mockRejectedValueOnce(new ApiError(501, 'missing')).mockResolvedValueOnce({
    date: empty.date,
    scope: 'location',
    staff: [],
    payments: [],
    totalGrosze: 0,
    ownerShareGrosze: 0,
  });
  expect(
    await readDayReport(
      { authed } as unknown as BusinessApi,
      { ...salon, role: 'manager' },
      empty.date,
    ),
  ).toEqual({ ...empty, clients: null });
  expect(authed).toHaveBeenCalledTimes(2);
});

it.each([
  ['en', 'clients client clients clients clients clients clients clients clients'],
  ['pl', 'klientów klient klientów klientów klientów klientów klientów klientów klientów'],
  ['uk', 'клієнтів клієнт клієнти клієнтів клієнтів клієнтів клієнтів клієнтів клієнти'],
  ['ru', 'клиентов клиент клиента клиентов клиентов клиентов клиентов клиентов клиента'],
] as const)('counts clients in %s', (locale, forms) => {
  expect(
    [0, 1, 2, 5, 11, 12, 13, 14, 22].map((n) => countWord(n, 'clientForms', locale)).join(' '),
  ).toBe(forms);
});
