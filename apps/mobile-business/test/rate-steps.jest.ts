import { it, expect } from '@jest/globals';
import { parseSteps, serviceRateLabel, stepExample } from '../src/commissions';

it('updates the live example from the last threshold and the selected calculation', () => {
  const rows = [
    { from: '0', percent: '45' },
    { from: '13 000', percent: '50' },
    { from: '16000', percent: '55' },
  ];
  const { steps } = parseSteps(rows);
  expect(stepExample({ steps: steps!, wholeMonth: true })).toEqual({
    amount: 1600000,
    pay: 880000,
  });
  expect(stepExample({ steps: steps!, wholeMonth: false })).toEqual({
    amount: 1600000,
    pay: 735000,
  });
  expect(
    serviceRateLabel(
      {
        commissionPercent: 45,
        productCommissionPercent: 10,
        ratePlan: { steps: steps!, wholeMonth: true },
      },
      'ru',
    ),
  ).toBe('45–55%');
  expect(parseSteps([...rows, { from: '16000', percent: '56' }]).error).toEqual({
    index: 3,
    field: 'from',
  });
  expect(parseSteps([...rows, { from: '16000,01', percent: '55' }]).error).toEqual({
    index: 3,
    field: 'higher',
  });
  expect(parseSteps([...rows, { from: '16000,01', percent: '55,5' }]).steps?.[3]).toEqual({
    fromGrosze: 1600001,
    percent: 55.5,
  });
});
