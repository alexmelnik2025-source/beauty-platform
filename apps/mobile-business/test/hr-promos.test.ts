import { expect, it } from 'vitest';
import { newLastMinuteRule, newRule, rulesToSave, type Rule } from '../src/happyHours';

const form = { weekdays: [2], start: '11:00', end: '14:00', percent: '90', staffIds: [] };

it('keeps overlapping rules and their scopes independently editable', () => {
  const first: Omit<Rule, 'id'> = {
    kind: 'hours',
    lastMinuteHours: null,
    weekdays: [1, 2],
    start: '09:00',
    end: '12:00',
    discountPercent: 1,
    staffIds: ['anna'],
    serviceIds: ['cut'],
  };
  const original = { id: 'first', ...first };
  const checked = newRule(form);
  if (!checked.ok) throw new Error(checked.problem);
  const second = { ...original, ...checked.rule, id: 'second' };
  expect(rulesToSave([original], { add: checked.rule })).toEqual([
    first,
    {
      weekdays: [2],
      start: '11:00',
      end: '14:00',
      discountPercent: 90,
      staffIds: [],
      serviceIds: [],
    },
  ]);
  expect(rulesToSave([original, second], { remove: second.id })).toEqual([first]);
});

it.each(['-1', '0%', '91%', '9,5', '', '99999999999999999999'])(
  'identifies the discount field for %j in either promotion form',
  (percent) => {
    const invalid = { ok: false, problem: 'percent' };
    expect(newRule({ ...form, percent })).toEqual(invalid);
    expect(newLastMinuteRule({ hours: '24', staffIds: [], percent })).toEqual(invalid);
  },
);
