import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ClientWaitlistEntry } from '../src/api';
import { savedWaitlistState } from '../src/waitlist';
import { answerOffer } from '../src/waitlistOffer';

const date = '2027-01-15';
const offer = {
  date,
  time: '12:00',
  staffName: 'Anna',
  durationMinutes: 30,
  needsPhone: false,
  expiresAt: '2027-01-15T09:15:00Z',
};
const entry: ClientWaitlistEntry = {
  id: 'first',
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
  createdAt: '2027-01-14T09:00:00Z',
};
const state = (...items: ClientWaitlistEntry[]) =>
  savedWaitlistState(items, 'studio', 'cut', undefined, date);

function client() {
  const api = new ClientApi('', { get: async () => null, set: vi.fn() });
  return {
    api,
    respond: vi.spyOn(api, 'respondToOffer'),
    list: vi.spyOn(api, 'waitlist'),
    visits: vi.spyOn(api, 'appointments'),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('keeps an expired offer separate from a live offer for a specific specialist', () => {
  vi.useFakeTimers().setSystemTime(new Date(offer.expiresAt));
  const specific = {
    ...entry,
    id: 'specific',
    staffId: 'anna',
    staffName: 'Anna',
    offer: { ...offer, expiresAt: '2027-01-15T09:30:00Z' },
  };
  expect(state(specific, entry)).toBe('waiting');
  expect(savedWaitlistState([entry, specific], 'studio', 'cut', 'anna', date)).toBe('notified');
});

it.each([409, 410])(
  'only confirms the next client when the first client gets %i',
  async (status) => {
    const first = client();
    const second = client();
    const next = { ...entry, id: 'second', offer: { ...offer, expiresAt: '2027-01-15T09:30:00Z' } };
    first.respond.mockRejectedValueOnce(new ApiError(status, 'Unavailable', 'OFFER_GONE'));
    first.list.mockResolvedValueOnce({
      items: [
        { ...entry, id: 'older', status: 'booked', offer: null },
        { ...entry, status: 'waiting', offer: null },
      ],
    });
    second.respond.mockResolvedValueOnce({ ...next, status: 'booked', offer: null });

    await expect(
      Promise.all([
        answerOffer(first.api, entry, 'confirm', ''),
        answerOffer(second.api, next, 'confirm', ''),
      ]),
    ).resolves.toEqual(['offerGone', 'confirm']);
    expect(first.respond.mock.calls).toEqual([['first', 'confirm', undefined]]);
    expect(second.respond.mock.calls).toEqual([['second', 'confirm', undefined]]);
    expect(first.list).toHaveBeenCalledTimes(1);
    expect(first.visits).not.toHaveBeenCalled();
    expect(second.list).not.toHaveBeenCalled();
  },
);

it('accepts a repeated decline without sending a phone and allows a later offer on the same entry', async () => {
  vi.useFakeTimers().setSystemTime(new Date('2027-01-15T09:05:00Z'));
  const { api, respond, list } = client();
  const original = { ...entry, offer: { ...offer, needsPhone: true } };
  const waiting: ClientWaitlistEntry = { ...entry, status: 'waiting', offer: null };
  respond.mockResolvedValue(waiting);
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(answerOffer(api, original, 'decline', '123')).resolves.toBe('decline');
  }
  expect(respond.mock.calls).toEqual([
    ['first', 'decline', undefined],
    ['first', 'decline', undefined],
  ]);
  expect(list).not.toHaveBeenCalled();
  expect(state(waiting, original)).toBe('waiting');
  expect(state({ ...entry, offer: { ...offer, time: '14:00' } })).toBe('notified');
});

it('recovers a repeat confirmation by entry id after a conflict without another submission', async () => {
  const { api, respond, list, visits } = client();
  const booked: ClientWaitlistEntry = { ...entry, status: 'booked', offer: null };
  respond
    .mockResolvedValueOnce(booked)
    .mockRejectedValueOnce(new ApiError(409, 'Unavailable', 'OFFER_GONE'));
  list.mockResolvedValueOnce({ items: [{ ...entry, id: 'other' }, booked] });

  await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe('confirm');
  expect(list).not.toHaveBeenCalled();
  await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe('confirm');
  expect(respond).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenCalledTimes(1);
  expect(visits).not.toHaveBeenCalled();
});
