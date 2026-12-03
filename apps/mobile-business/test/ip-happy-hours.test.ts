import { expect, it } from 'vitest';
import { newLastMinuteRule, newRule, parseClock } from '../src/happyHours';

const form = { weekdays: [7], start: '0:00', end: '24:00', percent: '15', staffIds: [] };

it('allows a full local Sunday promotion and identifies midnight at the wrong end', () => {
  expect(newRule(form)).toMatchObject({
    ok: true,
    rule: { weekdays: [7], start: '00:00', end: '24:00' },
  });
  expect(parseClock('24.00', 'start')).toBeNull();
  expect(newRule({ ...form, start: '24.00' })).toEqual({ ok: false, problem: 'clock' });
});

it.each(['0%', '100%', '1,5%', '89.5%'])(
  'rejects %s at the discount field for both kinds',
  (percent) => {
    const error = { ok: false, problem: 'percent' };
    expect(newRule({ ...form, percent })).toEqual(error);
    expect(newLastMinuteRule({ hours: '12', percent, staffIds: [] })).toEqual(error);
  },
);
