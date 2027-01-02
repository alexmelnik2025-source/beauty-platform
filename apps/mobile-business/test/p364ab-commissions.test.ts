import { expect, it, vi } from 'vitest';
import { requireSavedRate } from '../src/screens/CommissionsSection';
import type { TeamRatesData } from '../src/rateStepsApi';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const row = {
  staffId: 'a',
  displayName: 'Anna',
  active: true,
  commissionPercent: 0,
  productCommissionPercent: 0,
};
const ratePlan = {
  wholeMonth: false,
  steps: [
    { fromGrosze: 0, percent: 0 },
    { fromGrosze: 2147483647, percent: 100 },
  ],
};

it('accepts both zero rates only on the requested staff row', () => {
  const change = { commissionPercent: 0, productCommissionPercent: 0 };
  const other = { ...row, staffId: 'b' };
  expect(requireSavedRate({ staff: [other, row] }, 'a', change)).toBe(row);
  expect(() => requireSavedRate({ staff: [other] }, 'a', change)).toThrow(
    'Incomplete commission response',
  );
});

it.each([
  { commissionPercent: undefined },
  { productCommissionPercent: undefined },
  { productCommissionPercent: '0' },
  { productCommissionPercent: null },
])('requires explicit numeric product confirmation for a joint reset: %j', (partial) => {
  const data = { staff: [{ ...row, ...partial }] } as unknown as TeamRatesData;
  expect(() =>
    requireSavedRate(data, 'a', { commissionPercent: 0, productCommissionPercent: 0 }),
  ).toThrow('Incomplete commission response');
});

it('distinguishes a partial plan write from a competing fixed zero on verification', () => {
  const change = { ratePlan };
  const fixed = { staff: [row] };
  expect(() => requireSavedRate(fixed, 'a', change)).toThrow('Incomplete commission response');
  expect(requireSavedRate(fixed, 'a', change, 'read')).toBe(row);
  const stepped = { ...row, ratePlan };
  expect(requireSavedRate({ staff: [stepped] }, 'a', change)).toBe(stepped);
});
