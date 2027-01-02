import { OfflineError } from '../src/network';
import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { ApiError, BusinessApi, type StaffStatement } from '../src/api';
import { INTL_LOCALE } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { statementLabels } from '../src/screens/myStatementLabels';
import { pl } from '../src/locales/pl';
import { adjacentMonth, StatementResult } from '../src/screens/MyStatementSection';
import { ReportStatement } from '../src/screens/ReportsScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/ClientsScreen', () => ({}));

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const row: StaffStatement = {
  month: '2026-12',
  staffName: 'Anna',
  currency: 'EUR',
  visits: 7,
  revenueGrosze: 10000,
  commissionPercent: 40,
  commissionGrosze: 4000,
  productsGrosze: 2500,
  productCommissionPercent: 10,
  productCommissionGrosze: 250,
  tipsGrosze: 500,
  payoutGrosze: 4750,
};
const emptyMonth: StaffStatement = {
  ...row,
  visits: 0,
  revenueGrosze: 0,
  commissionGrosze: 0,
  productsGrosze: 0,
  productCommissionPercent: 0,
  productCommissionGrosze: 0,
  tipsGrosze: 0,
  payoutGrosze: 0,
};
const store = { get: async () => null, set: async () => {} };
function renderResult(row: StaffStatement | null, error: Error | null = null) {
  return renderToStaticMarkup(
    createElement(StatementResult, { row, error, locale: 'pl', t: pl, retry: jest.fn() }),
  );
}

it('reads the signed-in specialist’s statement for each selected month and shows the returned amounts', async () => {
  const request = jest
    .fn(async (_url: string, _init?: RequestInit) => Response.json(row))
    .mockResolvedValueOnce(Response.json({ accessToken: 'test' }));
  const api = new BusinessApi('https://api.test', store, request);
  await api.verifyCode({ email: 'a@example.com' }, '123456', 'pl');
  const month = adjacentMonth('2027-01', -1);
  const html = renderResult(await api.myStatement('org', 'loc', month));
  for (const text of [
    'Do wypłaty · 47,50',
    '€',
    '>7<',
    '100,00',
    'Prowizja (40%)',
    '40,00',
    '25,00',
    'Prowizja od produktów (10%)',
    '2,50',
    '5,00',
  ])
    expect(html).toContain(text);
  request.mockResolvedValueOnce(Response.json({}, { status: 403 }));
  const next = api.myStatement('org', 'loc', adjacentMonth(month, 1));
  await expect(next).rejects.toBeInstanceOf(ApiError);
  const denied = await next.catch((err: Error) => renderResult(null, err));
  expect(denied).toContain('Brak dostępu do rozliczenia.');
  expect(denied).toContain('Spróbuj ponownie');
  expect(request.mock.calls.slice(1).map(([url]) => url)).toEqual(
    ['2026-12', '2027-01'].map(
      (m) => 'https://api.test/v1/organizations/org/locations/loc/my-statement?month=' + m,
    ),
  );
  expect(request.mock.calls[1]?.[1]).toMatchObject({
    method: 'GET',
    headers: { authorization: 'Bearer test' },
  });
});

it('says when the percent is counted without VAT, and no percent when the month has both', () => {
  const net = renderResult({ ...row, commissionBase: 'net', productCommissionBase: 'net' });
  expect(net).toContain('Prowizja (40% od ceny bez VAT)');
  expect(net).toContain('Prowizja od produktów (10% od ceny bez VAT)');
  const mixed = renderResult({ ...row, commissionBase: 'mixed', productCommissionBase: 'mixed' });
  expect(mixed).toContain('>Prowizja<');
  expect(mixed).toContain('>Prowizja od produktów<');
});

it('shows a product sale credited without visits even when the seller earns no commission', () => {
  const html = renderResult({ ...emptyMonth, productsGrosze: 2599 });
  expect(html).toContain('Sprzedane produkty · 25,99');
  expect(html).toContain('Prowizja od produktów (0%) · 0,00');
  expect(html).toContain('Do wypłaty · 0,00');
  expect(html).not.toContain(statementLabels.pl.empty);
});

it('shows only the empty message for a month with no visits, sales or payout', () => {
  const html = renderResult(emptyMonth);
  expect(html).toContain('Brak wizyt w tym miesiącu');
  expect(html).not.toContain('Do wypłaty');
});

it.each(['staff', 'owner', 'manager'] as const)(
  'shows the previous month only for staff in reports (%s)',
  (role) => {
    const html = renderToStaticMarkup(
      createElement(ReportStatement, {
        api: new BusinessApi('', store),
        t: pl,
        locale: 'pl',
        today: '2027-01-30',
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          city: '',
          currency: 'PLN',
          role,
        },
      }),
    );
    expect(html.includes('Moje rozliczenie')).toBe(role === 'staff');
    expect(html.includes('grudzień 2026')).toBe(role === 'staff');
  },
);

it.each(LOCALES)('formats the statement in %s and announces an empty month', (locale) => {
  const render = (value: StaffStatement) =>
    renderToStaticMarkup(
      createElement(StatementResult, {
        row: value,
        error: null,
        locale,
        t: DICTIONARIES[locale],
        retry: jest.fn(),
      }),
    );
  const labels = statementLabels[locale];
  const amount = new Intl.NumberFormat(INTL_LOCALE[locale], {
    style: 'currency',
    currency: 'EUR',
  }).format(1234567.89);
  expect(render({ ...row, payoutGrosze: 123456789 })).toContain(labels.payout + ' · ' + amount);
  const empty = render(emptyMonth);
  expect(empty).toContain('role="status"');
  expect(empty).toContain(labels.empty);
});

it('explains an offline statement and identifies its retry among report actions', () => {
  const html = renderResult(null, new OfflineError());
  expect(html).toContain(pl.error.network);
  expect(html).toContain(`aria-label="${statementLabels.pl.title}, ${pl.retry}"`);
});
