import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { parseSteps } from '../src/commissions';
import { DICTIONARIES } from '../src/i18n';
import { RateProgress, RateSteps } from '../src/screens/RateSteps';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const first = { fromGrosze: 0, percent: 30 };
const next = { fromGrosze: 10000, percent: 40 };
function progress(steps: (typeof first)[]) {
  return renderToStaticMarkup(
    createElement(RateProgress, {
      locale: 'en',
      currency: 'PLN',
      person: {
        staffId: 'a',
        displayName: 'Anna',
        active: true,
        commissionPercent: 30,
        productCommissionPercent: 0,
        monthServicesGrosze: 5000,
        ratePlan: { wholeMonth: true, steps },
      },
    }),
  );
}

it.each([
  { reason: 'only one step', steps: [first] },
  { reason: 'no rate at zero', steps: [{ ...first, fromGrosze: 1 }, next] },
  { reason: 'fractional grosz', steps: [first, { ...next, fromGrosze: 10000.5 }] },
  { reason: 'threshold overflow', steps: [first, { ...next, fromGrosze: 2147483648 }] },
  { reason: 'excess precision', steps: [first, { ...next, percent: 40.01 }] },
  { reason: 'over 100%', steps: [first, { ...next, percent: 100.1 }] },
  { reason: 'decreasing future rate', steps: [first, next, { fromGrosze: 20000, percent: 39 }] },
])('hides the entire monthly projection for $reason', ({ steps }) => {
  expect(progress(steps)).toBe('');
});

it('restores the example after correcting an out-of-range percentage in the large editor', () => {
  const t = DICTIONARIES.en;
  function editor(percent: string) {
    const rows = [
      { from: '0', percent: '30' },
      { from: '100', percent },
    ];
    const { steps, error } = parseSteps(rows);
    return renderToStaticMarkup(
      createElement(RateSteps, {
        locale: 'en',
        currency: 'PLN',
        label: t.team.services,
        large: true,
        busy: false,
        whole: true,
        choose: jest.fn(),
        choosing: false,
        openChoice: jest.fn(),
        update: jest.fn(),
        rows,
        steps,
        error: error && {
          index: error.index,
          field: 'percent',
          message: t.reports.commissionInvalid,
        },
      }),
    );
  }
  const invalid = editor('100,1');
  expect(invalid).toContain(t.reports.commissionInvalid);
  expect(invalid).not.toContain('the specialist earns');
  const inputs = invalid.match(/<input\b[^>]*>/g) ?? [];
  expect(inputs.filter((input) => input.includes('aria-invalid="true"'))).toEqual([
    expect.stringContaining('aria-label="' + t.team.services + ' % 2"'),
  ]);
  const corrected = editor('40,5');
  expect(corrected).not.toContain('aria-invalid="true"');
  expect(corrected).not.toContain(t.reports.commissionInvalid);
  expect(corrected).toContain('the specialist earns');
  expect(corrected).toContain('40,50 zł');
});
