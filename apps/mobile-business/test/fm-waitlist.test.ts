import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  removeWaitingEntry,
  waitlistOfDay,
  waitlistStatus,
  type WaitlistEntry,
} from '../src/waitlist';

const date = '2026-10-25';
const offered: WaitlistEntry = {
  id: 'offer',
  name: 'Łucja',
  email: 'lucja@example.org',
  phone: null,
  serviceId: 'cut',
  serviceName: 'Strzyżenie',
  staffId: null,
  staffName: null,
  date,
  status: 'offered',
  autoBook: false,
  windowFrom: null,
  windowTo: null,
  offerTime: null,
  offerExpiresAt: null,
  createdAt: '2026-10-24T21:59:00Z',
  notifiedAt: '2026-10-24T22:01:00Z',
};

describe('active offers in the salon waiting list', () => {
  it('keeps a held offer on its salon day after booking and excludes declined, missed and cancelled entries', () => {
    const items = (['booked', 'declined', 'missed', 'cancelled'] as const).map((status) => ({
      ...offered,
      id: status,
      status,
    }));
    expect(waitlistOfDay({ from: date, items }, date)).toEqual([items[0]]);
    expect(
      waitlistOfDay(
        { from: date, items: [...items, offered, { ...offered, date: '2026-10-26' }] },
        date,
      ),
    ).toEqual([items[0], offered]);
  });

  it.each([
    ['2026-10-24T21:59:00Z', '2026-10-24T22:01:00Z', '23:59', '00:01'],
    ['2026-10-25T00:55:00Z', '2026-10-25T01:05:00Z', '02:55', '02:05'],
    ['2026-03-29T00:55:00Z', '2026-03-29T01:05:00Z', '01:55', '03:05'],
  ])(
    'shows when the offer was sent across Warsaw midnight and clock changes (%s)',
    (createdAt, notifiedAt, joined, told) => {
      expect(
        waitlistStatus(
          { ...offered, createdAt, notifiedAt },
          'Europe/Warsaw',
          DICTIONARIES.en.waitlist,
        ),
      ).toBe(`Told ${told} · Joined ${joined}`);
    },
  );
});

describe('removing the selected entry', () => {
  it.each([undefined, { status: 'cancelled' }])(
    'accepts a completed removal (%j)',
    async (result) => {
      const api = { removeFromWaitlist: vi.fn().mockResolvedValue(result) };
      await expect(removeWaitingEntry(api, 'org', 'salon', offered.id)).resolves.toBe('removed');
    },
  );

  it('distinguishes a vanished or already booked entry from a successful removal', async () => {
    const api = {
      removeFromWaitlist: vi
        .fn()
        .mockResolvedValueOnce({ status: 'booked' })
        .mockRejectedValueOnce(new ApiError(404, 'Not found')),
    };
    for (let i = 0; i < 2; i++) {
      await expect(removeWaitingEntry(api, 'org', 'salon', offered.id)).resolves.toBe('gone');
    }
  });

  it('propagates connection and permission failures and retries the same selected entry', async () => {
    const offline = new TypeError('offline');
    const forbidden = new ApiError(403, 'Forbidden');
    const api = {
      removeFromWaitlist: vi
        .fn()
        .mockRejectedValueOnce(offline)
        .mockRejectedValueOnce(forbidden)
        .mockResolvedValueOnce({ status: 'cancelled' }),
    };
    const remove = () => removeWaitingEntry(api, 'org', 'salon', offered.id);
    await expect(remove()).rejects.toBe(offline);
    await expect(remove()).rejects.toBe(forbidden);
    await expect(remove()).resolves.toBe('removed');
    expect(api.removeFromWaitlist.mock.calls).toEqual(Array(3).fill(['org', 'salon', offered.id]));
  });
});
