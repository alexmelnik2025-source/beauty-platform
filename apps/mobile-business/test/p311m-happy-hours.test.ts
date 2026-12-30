import { expect, it } from 'vitest';
import { mergePromotion, type Rule } from '../src/happyHours';

const lastMinute = {
  kind: 'lastMinute' as const,
  lastMinuteHours: 3,
  discountPercent: 20,
  staffIds: [],
  serviceIds: [],
};
const echo: Rule = {
  ...lastMinute,
  id: 'echo',
  weekdays: [],
  start: '00:00',
  end: '24:00',
};
const sunday: Rule = {
  ...echo,
  id: 'sun',
  kind: 'hours',
  lastMinuteHours: null,
  weekdays: [7],
  start: '23:55',
};

it('recognizes an all-day Last Minute retry even when the response echoes empty weekdays', () => {
  expect(mergePromotion([sunday, echo], { add: lastMinute })).toBeNull();
});

it('keeps an overlapping Last Minute rule valid when removing the final five minutes of Sunday', () => {
  const scoped = { ...echo, id: 'scoped', weekdays: [7], staffIds: ['anna'] };
  expect(mergePromotion([echo, sunday, scoped], { remove: sunday })).toEqual([
    { ...lastMinute, weekdays: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '24:00' },
    { ...lastMinute, weekdays: [7], start: '00:00', end: '24:00', staffIds: ['anna'] },
  ]);
});

it('does not infer midnight for a missing end of an ordinary rule during removal', () => {
  const incomplete = { ...sunday, id: 'reissued', end: undefined } as unknown as Rule;
  expect(mergePromotion([incomplete, echo], { remove: sunday })).toBeNull();
});
