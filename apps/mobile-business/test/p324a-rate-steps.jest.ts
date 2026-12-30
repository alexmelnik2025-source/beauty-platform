import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { readRates, saveRates, shareRate } from '../src/rateStepsApi';
import { RateProgress } from '../src/screens/RateSteps';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const salon = { orgId: 'org', locationId: 'loc', role: 'owner' };
const first = { fromGrosze: 0, percent: 0 };
const last = { fromGrosze: 10000, percent: 100 };
const ratePlan = { wholeMonth: false, steps: [first, last] };
const person = {
  staffId: 'a',
  displayName: 'Anna',
  active: true,
  commissionPercent: 0,
  productCommissionPercent: 0,
  ratePlan,
};
function returning(data: unknown) {
  return { authed: async () => data } as unknown as BusinessApi;
}
function progress(monthServicesGrosze: number, steps = ratePlan.steps) {
  return renderToStaticMarkup(
    createElement(RateProgress, {
      locale: 'en',
      currency: 'PLN',
      person: { ...person, monthServicesGrosze, ratePlan: { ...ratePlan, steps } },
    }),
  );
}

it.each([
  [0, 0, 0],
  [9999, 0, 99],
  [10000, 100, 100],
])('shows the reached rate at %i grosze', async (amount, rate, value) => {
  const data = { staff: [{ ...person, monthServicesGrosze: amount }] };
  await expect(readRates(returning(data), salon)).resolves.toEqual(data);
  const html = progress(amount);
  expect(html).toContain('>' + rate + '%<');
  expect(html).toContain('aria-valuenow="' + value + '"');
});

it.each([
  { steps: [] },
  { steps: [first, { ...last, fromGrosze: 0 }] },
  { steps: [first, last, { ...last, fromGrosze: 20000 }] },
])('rejects invalid steps and omits misleading progress: $steps', async ({ steps }) => {
  await expect(
    readRates(returning({ staff: [{ ...person, ratePlan: { ...ratePlan, steps } }] }), salon),
  ).rejects.toMatchObject({ status: 502 });
  expect(progress(0, steps)).toBe('');
});

it.each([-1, NaN, Infinity, 1.5])('hides progress for invalid revenue %s', (amount) => {
  expect(progress(amount)).toBe('');
});

it.each([
  null,
  {},
  { ...person, commissionPercent: undefined },
  { ...person, ratePlan: null },
  { ...person, staffId: '' },
])('rejects incomplete staff row %j', async (row) => {
  await expect(readRates(returning({ staff: [row] }), salon)).rejects.toMatchObject({
    status: 502,
  });
});

it('allows an empty team on read but requires every changed plan in save responses', async () => {
  const empty = returning({ staff: [] });
  await expect(readRates(empty, salon)).resolves.toEqual({ staff: [] });
  await expect(saveRates(empty, salon, 'a', { ratePlan }, false)).rejects.toMatchObject({
    status: 502,
  });
  await expect(
    saveRates(
      returning({ staff: [{ ...person, ratePlan: undefined }] }),
      salon,
      'a',
      { ratePlan },
      true,
    ),
  ).rejects.toMatchObject({ status: 502 });
  await expect(
    shareRate(
      returning({ staff: [person] }),
      salon,
      { ratePlan },
      ['a', 'b'].map((staffId) => ({ staffId, before: { commissionPercent: 0 } })),
    ),
  ).rejects.toMatchObject({ status: 502 });
});
