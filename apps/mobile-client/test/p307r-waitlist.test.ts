import { afterEach, expect, it, vi } from 'vitest';
import type { ClientWaitlistEntry } from '../src/api';
import { savedWaitlistState } from '../src/waitlist';
import { minutesLeft } from '../src/waitlistOffer';

const date = '2026-10-25';
const offer = {
  date,
  time: '10:00',
  staffName: 'Anna',
  durationMinutes: 30,
  needsPhone: false,
  expiresAt: '2026-10-25T02:30:00+01:00',
};
const entry: ClientWaitlistEntry = {
  id: 'entry',
  salon: { slug: 'studio', name: 'Studio', timezone: 'Europe/Warsaw' },
  serviceId: 'cut',
  serviceName: 'Cut',
  staffId: null,
  staffName: null,
  date,
  status: 'offered',
  autoBook: false,
  windowFrom: null,
  windowTo: null,
  offer,
  notifiedAt: null,
  createdAt: '2026-10-24T23:00:00Z',
};
const read = (...items: ClientWaitlistEntry[]) =>
  savedWaitlistState(items, 'studio', 'cut', undefined, date);

afterEach(() => {
  vi.useRealTimers();
});

it('stops announcing a held time at the same deadline as the offer card', () => {
  const deadline = Date.parse('2026-10-25T01:30:00Z');
  vi.useFakeTimers();
  for (const [ms, minutes] of [
    [3600000, 60],
    [1, 1],
    [0, 0],
    [-1, 0],
  ] as const) {
    vi.setSystemTime(deadline - ms);
    expect(minutesLeft(offer.expiresAt)).toBe(minutes);
    expect(read(entry)).toBe(ms > 0 ? 'notified' : 'waiting');
  }
});

it('ignores an unusable deadline without hiding a later valid offer', () => {
  vi.useFakeTimers().setSystemTime(new Date('2026-10-25T01:00:00Z'));
  const invalid = { ...entry, offer: { ...offer, expiresAt: '' } };
  expect(read(invalid)).toBe('waiting');
  expect(read(invalid, entry)).toBe('notified');
});

it('keeps an expired offer on the waiting list ahead of an older notification', () => {
  vi.useFakeTimers().setSystemTime(new Date('2026-10-25T01:31:00Z'));
  expect(read({ ...entry, id: 'old', status: 'notified', offer: null }, entry)).toBe('waiting');
});
