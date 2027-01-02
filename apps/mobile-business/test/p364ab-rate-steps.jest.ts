import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { RatePlan } from '../src/rateStepsApi';
import { RateProgress, RateSteps } from '../src/screens/RateSteps';
import { DICTIONARIES } from '../src/i18n';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const display = { locale: 'en', currency: 'PLN' } as const;
const first = { fromGrosze: 0, percent: 0 };
const middle = { fromGrosze: 10000, percent: 50 };
const last = { fromGrosze: 2147483647, percent: 100 };
const steps = [first, middle, last];

function progress(ratePlan: RatePlan, monthServicesGrosze?: number) {
  return renderToStaticMarkup(
    createElement(RateProgress, {
      ...display,
      person: {
        staffId: 'a',
        displayName: 'Anna',
        active: true,
        commissionPercent: 0,
        productCommissionPercent: 0,
        monthServicesGrosze,
        ratePlan,
      },
    }),
  );
}

function editor(plan: RatePlan) {
  return renderToStaticMarkup(
    createElement(RateSteps, {
      ...display,
      steps: plan.steps,
      whole: plan.wholeMonth,
      rows: plan.steps.map((step) => ({
        from: String(step.fromGrosze / 100),
        percent: String(step.percent),
      })),
      label: DICTIONARIES.en.team.services,
      large: false,
      busy: false,
      choosing: false,
      update: jest.fn(),
      choose: jest.fn(),
      openChoice: jest.fn(),
    }),
  );
}

it.each([
  { wholeMonth: true, pay: '21 474 836,47' },
  { wholeMonth: false, pay: '10 737 368,24' },
])(
  'rounds the example at the maximum threshold with wholeMonth=$wholeMonth',
  ({ wholeMonth, pay }) => {
    const html = editor({ wholeMonth, steps }).replace(/[\u00a0\u202f]/g, ' ');
    expect(html).toContain('At 21 474 836,47 zł the specialist earns');
    expect(html).toContain('>' + pay + ' zł<');
  },
);

it.each([
  { reason: 'duplicate threshold', steps: [first, middle, { ...last, fromGrosze: 10000 }] },
  { reason: 'overlapping final step', steps: [first, middle, { ...last, fromGrosze: 9999 }] },
  { reason: 'unbounded rate', steps: [first, middle, { ...last, percent: 1e30 }] },
])('hides both projections for $reason even before reaching the second step', ({ steps }) => {
  const plan = { steps, wholeMonth: false };
  expect(progress(plan, 0)).toBe('');
  expect(editor(plan)).not.toContain('the specialist earns');
});

it.each(['false', 1, null, undefined])('does not infer a method from %j', (wholeMonth) => {
  const plan = { wholeMonth, steps } as unknown as RatePlan;
  expect(progress(plan, 10000)).toBe('');
  const html = editor(plan);
  expect(html).not.toContain('the specialist earns');
  expect(html.match(/aria-checked="false"/g)).toHaveLength(2);
});

it('distinguishes missing monthly revenue from zero and keeps the last grosz visible', () => {
  const plan = { wholeMonth: true, steps };
  expect(progress(plan)).toBe('');
  expect(progress(plan, 0)).toContain('>0%<');
  const before = progress(plan, last.fromGrosze - 1);
  expect(before).toContain('>50%<');
  expect(before).toContain('0,01 zł');
  expect(before).toContain('aria-valuenow="99"');
  expect(progress(plan, last.fromGrosze)).toContain('>100%<');
});
