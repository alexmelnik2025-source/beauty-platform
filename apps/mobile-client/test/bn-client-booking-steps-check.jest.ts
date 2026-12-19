import { expect, jest, test } from '@jest/globals';
import { dayParts } from '../src/booking';
import { slotLabels } from '../src/screens/booking/SlotList';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

function slot(time: string, start: string) {
  return { time, start, date: '2027-10-31', staffIds: ['Ola'], discountPercent: null };
}

test('repeated Warsaw times identify the actual instant even for different ISO offsets', () => {
  const first = slot('02:30', '2027-10-31T02:30:00+02:00');
  const second = slot('02:30', '2027-10-31T01:30:00Z');
  expect(slotLabels([first, second])).toEqual(['02:30 · 00:30 UTC', '02:30 · 01:30 UTC']);
  expect(slotLabels([second])).toEqual(['02:30']);
});

test('salon midnight belongs to the morning even on the previous UTC date', () => {
  const slots = [
    slot('00:00', '2027-10-30T22:00:00Z'),
    slot('12:00', '2027-10-31T11:00:00Z'),
    slot('18:00', '2027-10-31T17:00:00Z'),
  ];
  expect(dayParts(slots).map(({ part, slots }) => [part, slotLabels(slots)])).toEqual([
    ['morning', ['00:00']],
    ['afternoon', ['12:00']],
    ['evening', ['18:00']],
  ]);
  expect(slotLabels([])).toEqual([]);
});
