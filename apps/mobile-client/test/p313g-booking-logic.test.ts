import { expect, it } from 'vitest';
import type { PublicLocation, Slot } from '../src/api';
import { dayParts, priceRows } from '../src/booking';

function slot(time: string, start: string): Slot {
  return { time, start, date: '2026-10-25', staffIds: ['ola'], discountPercent: null };
}

it('skips invalid salon times while keeping midnight and both occurrences of a repeated hour', () => {
  const valid = [
    slot('00:00', '2026-10-24T22:00:00Z'),
    slot('02:30', '2026-10-25T00:30:00Z'),
    slot('02:30', '2026-10-25T01:30:00Z'),
  ];
  const invalid = ['', '12:60', '24:00', '09:15x'].map((time) =>
    slot(time, '2026-10-25T12:00:00Z'),
  );
  expect(dayParts([...invalid, ...valid])).toEqual([{ part: 'morning', slots: valid }]);
  expect(dayParts(invalid)).toEqual([]);
});

it('uses the service duration and price when a specialist has no prices field', () => {
  const service = { id: 'cut', priceGrosze: 9000, durationMinutes: 45 };
  const ola = { id: 'ola', serviceIds: ['cut'] };
  const jan = {
    id: 'jan',
    serviceIds: ['cut'],
    prices: [{ serviceId: 'cut', priceGrosze: 9000, durationMinutes: 60 }],
  };
  const salon = { services: [service], staff: [jan, ola] } as unknown as PublicLocation;
  expect(priceRows(salon, 'cut')).toEqual([
    { staff: [ola], priceGrosze: 9000, durationMinutes: 45 },
    { staff: [jan], priceGrosze: 9000, durationMinutes: 60 },
  ]);
});
