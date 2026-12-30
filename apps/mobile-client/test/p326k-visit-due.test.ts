import { expect, it, vi } from 'vitest';
import { ClientApi, type ClientAppointment, type ClientPerson } from '../src/api';
import { visitDue } from '../src/visitDue';
import { saveSummaryPreference } from '../src/visitSummaryPreference';

it.each(['false', null, undefined, true])(
  'rejects an unconfirmed opt-out (%j) and allows retry',
  async (receiveVisitSummary) => {
    const api = new ClientApi('', { get: async () => null, set: async () => {} });
    const person = { id: 'one', email: 'one@example.test', locale: 'pl' } as const;
    vi.spyOn(api, 'setReceiveVisitSummary')
      .mockResolvedValueOnce({ ...person, receiveVisitSummary } as ClientPerson)
      .mockResolvedValueOnce({ ...person, receiveVisitSummary: false });
    const update = vi.fn();
    const disable = () => saveSummaryPreference(api, true, false, update);
    await expect(disable()).rejects.toMatchObject({ status: 502 });
    expect(update.mock.calls).toEqual([[false], [true]]);
    await disable();
    expect(update.mock.calls).toEqual([[false], [true], [false]]);
  },
);

it('keeps the balance in grosze across both midnights of leap day in Warsaw', () => {
  const visit = {
    service: { priceGrosze: 10001 } as ClientAppointment['service'],
    discountGrosze: 2000,
    reservedBonusGrosze: 5000,
    paidBonusGrosze: 3001,
  };
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2028-02-28T23:59:59+01:00'));
    expect(visitDue(visit, 99)).toBe(99);
    vi.advanceTimersByTime(1000);
    expect(visitDue(visit, 99)).toBe(99);
    vi.advanceTimersByTime(86400000);
    expect(visitDue(visit, 99)).toBe(99);
  } finally {
    vi.useRealTimers();
  }
});
