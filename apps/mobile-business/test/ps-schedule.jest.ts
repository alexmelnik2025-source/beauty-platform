import { expect, test } from '@jest/globals';
import { groupScheduleDays } from '../src/screens/scheduleSummary';

function groups(hours: (string | null)[]) {
  return groupScheduleDays(hours.map((h, i) => ({ weekday: i + 1, name: '', hours: h })));
}
const shift = '09:00–18:00';
test('each distinct day keeps its own hours', () => {
  const hours = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00'].map(
    (start) => start + '–18:00',
  );
  expect(groups(hours)).toEqual(hours.map((h, i) => ({ first: i + 1, last: i + 1, hours: h })));
});
test('seven identical days form one range', () => {
  expect(groups(Array(7).fill(null))).toEqual([{ first: 1, last: 7, hours: null }]);
});
test('an interruption separates identical shifts on either side', () => {
  const split = '09:00–12:00, 13:00–18:00';
  expect(groups([shift, shift, split, shift, shift, null, null])).toEqual([
    { first: 1, last: 2, hours: shift },
    { first: 3, last: 3, hours: split },
    { first: 4, last: 5, hours: shift },
    { first: 6, last: 7, hours: null },
  ]);
});
