import { expect, it } from 'vitest';
import { canAddPromotion, type Rule } from '../src/happyHours';

it('allows a new promotion only after loading and within the whole-list limit', () => {
  const rule: Rule = {
    id: 'existing',
    weekdays: [1],
    start: '10:00',
    end: '12:00',
    kind: 'hours',
    lastMinuteHours: null,
    discountPercent: 10,
    staffIds: [],
    serviceIds: [],
  };
  expect(canAddPromotion(null)).toBe(false);
  expect(canAddPromotion([])).toBe(true);
  expect(canAddPromotion(Array<Rule>(19).fill(rule))).toBe(true);
  expect(canAddPromotion(Array<Rule>(20).fill(rule))).toBe(false);
});
