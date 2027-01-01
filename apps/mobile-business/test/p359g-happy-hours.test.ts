import { expect, it } from 'vitest';
import { mergePromotion, newRule, type Rule } from '../src/happyHours';

const sunday = {
  kind: 'hours' as const,
  weekdays: [7],
  start: '23:30',
  end: '24:00',
  discountPercent: 20,
  lastMinuteHours: null,
  staffIds: ['staff'],
  serviceIds: [],
};

it('requires separate Sunday and Monday intervals for a promotion across midnight', () => {
  const form = { weekdays: [7], start: '23:30', end: '0:30', percent: '20', staffIds: ['staff'] };
  expect(newRule(form)).toEqual({ ok: false, problem: 'hours' });
  const before = newRule({ ...form, end: '24:00' });
  const after = newRule({ ...form, weekdays: [1], start: '0:00' });
  if (!before.ok || !after.ok) throw new Error('Both halves must be valid');
  expect(before.rule).toEqual({
    weekdays: [7],
    start: '23:30',
    end: '24:00',
    discountPercent: 20,
    staffIds: ['staff'],
    serviceIds: [],
  });
  expect(mergePromotion([{ ...sunday, id: 'sun' }], { add: after.rule })).toEqual([
    sunday,
    {
      weekdays: [1],
      start: '00:00',
      end: '00:30',
      discountPercent: 20,
      staffIds: ['staff'],
      serviceIds: [],
    },
  ]);
});

it('does not remove an unknown promotion kind that reused the old id and has the same schedule', () => {
  const original: Rule = { ...sunday, id: 'old' };
  // Simulate a newer server returning a kind outside the generated union.
  const unknown = { ...sunday, kind: 'seasonal' as Rule['kind'] };
  const replacement = { ...unknown, id: 'old' };
  expect(mergePromotion([replacement], { remove: original })).toBeNull();
  expect(mergePromotion([replacement, { ...sunday, id: 'new' }], { remove: original })).toEqual([
    unknown,
  ]);
});

it('keeps an overlapping service-specific offer when the general offer changes concurrently', () => {
  const original: Rule = { ...sunday, id: 'old' };
  const scoped = { ...sunday, id: 'scoped', serviceIds: ['cut'] };
  const edited = { ...sunday, id: 'edited', start: '23:25' };
  expect(mergePromotion([scoped, edited], { remove: original })).toBeNull();
});
