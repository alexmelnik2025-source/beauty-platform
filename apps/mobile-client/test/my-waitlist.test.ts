import { describe, expect, it } from 'vitest';
import type { ClientWaitlistEntry } from '../src/api';
import { savedWaitlistState } from '../src/waitlist';

const entry: ClientWaitlistEntry = {
  id: 'my',
  salon: { slug: 'studio', name: 'Studio', timezone: 'Europe/Warsaw' },
  serviceId: 'cut',
  serviceName: 'Cut',
  staffId: null,
  staffName: null,
  date: '2026-12-05',
  status: 'waiting',
  autoBook: false,
  windowFrom: null,
  windowTo: null,
  offer: null,
  notifiedAt: null,
  createdAt: '2026-12-05T05:55:00Z',
};
const read = (...entries: ClientWaitlistEntry[]) =>
  savedWaitlistState(entries, 'studio', 'cut', undefined, entry.date);

describe('repeat waitlist confirmation', () => {
  it.each(['offered', 'notified'] as const)('announces an available time for %s', (status) => {
    expect(read({ ...entry, status })).toBe('notified');
  });
  it('uses the current waiting preference ahead of a previous notification', () => {
    expect(read({ ...entry, status: 'notified' }, entry)).toBe('waiting');
    expect(read({ ...entry, autoBook: true })).toBe('automatic');
  });
  it('keeps the original join confirmation when the list has no matching entry', () => {
    expect(read()).toBe('waiting');
    expect(
      read(
        { ...entry, status: 'cancelled' },
        { ...entry, staffId: 'ola', status: 'offered' },
        { ...entry, salon: { ...entry.salon, slug: 'another' } },
        { ...entry, serviceId: 'colour', autoBook: true },
        { ...entry, date: '2026-12-06' },
      ),
    ).toBe('waiting');
  });
});
