import { expect, it } from 'vitest';
import { mergePromotion, type Rule } from '../src/happyHours';
import { movementAppeared } from '../src/tillClose';

const rule: Rule = {
  id: 'first',
  weekdays: [1, 3],
  start: '10:00',
  end: '11:00',
  kind: 'hours',
  lastMinuteHours: null,
  discountPercent: 10,
  staffIds: ['a', 'b'],
  serviceIds: [],
};

it('removes just the requested rule after replacement changed every id', () => {
  const other = { ...rule, discountPercent: 20, serviceIds: ['haircut'] };
  const reissued = { ...rule, id: 'second', staffIds: ['b', 'a'], weekdays: [3, 1] };
  const result = mergePromotion([other, reissued], { remove: rule });
  expect(result).toHaveLength(1);
  expect(result?.[0]).toMatchObject({ discountPercent: 20, serviceIds: ['haircut'] });
  expect(result?.[0]).not.toHaveProperty('id');
  expect(mergePromotion([other], { remove: rule })).toBeNull();
  expect(mergePromotion([reissued], { add: { ...rule, kind: undefined } })).toBeNull();
});

it('recognizes the server defaults for a Last Minute retry without losing scoped rules', () => {
  const add = {
    kind: 'lastMinute' as const,
    lastMinuteHours: 12,
    discountPercent: 25,
    staffIds: [],
    serviceIds: [],
  };
  const saved = {
    ...add,
    id: 'saved',
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    start: '00:00',
    end: '24:00',
  };
  expect(mergePromotion([rule, saved], { add })).toBeNull();
  expect(mergePromotion([{ ...saved, serviceIds: ['cut'] }], { add })).toHaveLength(2);
});

it('requires a new manual movement with the same direction, amount and reason', () => {
  const movement = { kind: 'out' as const, amountGrosze: 250, note: 'Tea' };
  const pending = { ...movement, ids: ['old'] };
  const row = { ...movement, id: 'new', createdAt: '2026-12-01T10:00:00Z', createdByName: 'Anna' };
  expect(
    movementAppeared(
      [
        { ...row, id: 'old' },
        { ...row, tipAppointmentId: 'tip' },
        { ...row, kind: 'in' },
        { ...row, note: 'Coffee' },
        { ...row, amountGrosze: 251 },
      ],
      pending,
    ),
  ).toBe(false);
  expect(movementAppeared([row], pending)).toBe(true);
});
