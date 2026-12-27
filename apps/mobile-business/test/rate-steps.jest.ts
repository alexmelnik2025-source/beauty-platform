import { it, expect } from '@jest/globals';
import { ApiError } from '../src/api';
import {
  commissionChanges,
  formDraft,
  parseSteps,
  serviceRateLabel,
  stepExample,
} from '../src/commissions';
import { errorText } from '../src/errors';
import { DICTIONARIES } from '../src/i18n';
import { keepPlans } from '../src/rateStepsApi';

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

it('the older form never sends the services percent of a specialist with steps', () => {
  const ratePlan = {
    wholeMonth: true,
    steps: [
      { fromGrosze: 0, percent: 45 },
      { fromGrosze: 1600000, percent: 55 },
    ],
  };
  const anna = {
    staffId: 'a',
    displayName: 'Anna',
    active: true,
    commissionPercent: 45,
    productCommissionPercent: 10,
  };
  const stored = { ...anna, ratePlan };
  // A draft typed before the steps were set stays out of the save.
  const draft = { commissionPercent: '50', productCommissionPercent: '12' };
  expect(commissionChanges(stored, formDraft(stored, draft))).toEqual({
    change: { productCommissionPercent: 12 },
  });
  expect(formDraft(anna, draft)).toEqual(draft);

  // The fixed-rate route answers without the steps.
  const saved = { staff: [{ ...anna, productCommissionPercent: 12 }] };
  expect(keepPlans(saved, [stored])).toEqual({
    staff: [{ ...anna, productCommissionPercent: 12, ratePlan }],
  });
  const refused = new ApiError(409, 'Steps are set', 'COMMISSION_STEPS_SET');
  for (const t of Object.values(DICTIONARIES))
    expect(errorText(refused, t)).toBe(t.reports.commissionStepsSet);
});

it.each(['13\t000', '13\n000'])('does not merge pasted cells into a threshold: %j', (from) => {
  expect(
    parseSteps([
      { from: '0', percent: '45,5' },
      { from, percent: '50' },
    ]).error,
  ).toEqual({ index: 1, field: 'from' });
});

it.each(['13 000,50', '13\u00a0000.50', '13\u202f000,50'])(
  'keeps grouped threshold %s and fractional rates',
  (from) => {
    expect(
      parseSteps([
        { from: '0', percent: '45,5' },
        { from, percent: '50.5' },
      ]).steps,
    ).toEqual([
      { fromGrosze: 0, percent: 45.5 },
      { fromGrosze: 1300050, percent: 50.5 },
    ]);
  },
);
