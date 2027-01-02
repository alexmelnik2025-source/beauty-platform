import { afterEach, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import {
  canSendWaitlist,
  urgentWaitlistStart,
  waitlistDeadline,
} from '../src/waitlist/waitlist-rules';

describe('N30: waiting list delivery in salon time', () => {
  it.each([
    ['2027-03-27T19:59:59Z', 'Europe/Warsaw', true],
    ['2027-03-27T20:00:00Z', 'Europe/Warsaw', false],
    ['2027-03-28T05:59:59Z', 'Europe/Warsaw', false],
    ['2027-03-28T06:00:00Z', 'Europe/Warsaw', true],
    ['2027-03-28T06:00:00Z', 'America/New_York', false],
    ['2027-03-28T12:00:00Z', 'America/New_York', true],
    ['2027-10-31T00:30:00Z', 'Europe/Warsaw', false],
    ['2027-10-31T01:30:00Z', 'Europe/Warsaw', false],
    ['2027-10-31T06:59:59Z', 'Europe/Warsaw', false],
    ['2027-10-31T07:00:00Z', 'Europe/Warsaw', true],
  ] as const)('%s in %s', (instant, zone, allowed) => {
    expect(canSendWaitlist(Date.parse(instant), zone)).toBe(allowed);
  });

  it('a short night still waits until opening, only future starts under 12 hours get priority', () => {
    const night = Date.parse('2027-03-27T20:00:00Z');
    const start = Date.parse('2027-03-28T07:00:00Z');
    expect(urgentWaitlistStart(start, night)).toBe(true);
    expect(canSendWaitlist(night, 'Europe/Warsaw')).toBe(false);
    expect(urgentWaitlistStart(start, start)).toBe(false);
    expect(urgentWaitlistStart(start, night - 3_600_000)).toBe(false);
  });

  const minute = 60_000;
  const now = Date.parse('2027-03-28T06:07:00Z');
  const start = now + 60 * minute;
  const provisional = now + 23 * minute;

  it('starts the full response period on dispatch, once', () => {
    const deadline = waitlistDeadline(now, start, provisional, 30);
    expect(deadline).toBe(now + 30 * minute);
    expect(waitlistDeadline(now + minute, start, deadline!, null)).toBe(deadline);
  });

  it('cannot revive an expired reservation or send an elapsed start', () => {
    expect(waitlistDeadline(now, start, now, 30)).toBeNull();
    expect(waitlistDeadline(now, now, provisional, 30)).toBeNull();
    expect(waitlistDeadline(now, now - minute, provisional, 30)).toBeNull();
    expect(waitlistDeadline(now, now + minute, provisional, 30)).toBe(now + minute);
  });
});

describe('N30: waiting list outbox', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function queuedOffer(now: number, appointmentId = 'hold') {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const provisional = new Date(now + 23 * 60_000);
    const row = {
      id: 'notice',
      type: 'waitlist_offer',
      dedupe_key: 'waitlist_offer:entry:hold',
      payload: { entryId: 'entry', time: '09:00', holdMinutes: 30 },
    };
    const waitlistEntry = {
      findUnique: vi.fn().mockResolvedValue({
        id: 'entry',
        status: 'offered',
        offerAppointmentId: appointmentId,
        offerExpiresAt: provisional,
        offerTokenHash: null,
        email: 'client@example.com',
        locale: 'pl',
        date: new Date('2027-03-28'),
        windowFrom: null,
        windowTo: null,
        location: { name: 'Salon', timezone: 'Europe/Warsaw' },
        service: { name: 'Strzyżenie' },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const appointment = {
      findUnique: vi.fn().mockResolvedValue({
        startAt: new Date('2027-03-28T07:00:00Z'),
        holdExpiresAt: provisional,
        staff: { displayName: 'Ola' },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const $executeRaw = vi.fn().mockResolvedValue(1);
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValueOnce([row]).mockResolvedValue([]),
      $transaction: (fn: (tx: object) => Promise<unknown>) =>
        fn({ appointment, waitlistEntry, $executeRaw }),
      waitlistEntry,
      appointment,
      notificationOutbox: { update: vi.fn() },
    };
    const mail = { sendWithDeadline: vi.fn() };
    const push = { notify: vi.fn() };
    const worker = new OutboxService(
      prisma as never,
      mail as never,
      { APP_WEB_URL: 'https://example.com' } as never,
      push as never,
      {} as never,
    );
    Object.assign(worker, { guard: { canOfferWaitlist: () => Promise.resolve(true) } });
    return { worker, mail, push, appointment, waitlistEntry, $executeRaw };
  }

  it('releases an unsent hold at closing without a push or email', async () => {
    const { worker, mail, push, appointment, $executeRaw } = queuedOffer(
      Date.parse('2027-03-27T20:00:00Z'),
    );
    await worker.drain();
    expect(push.notify).not.toHaveBeenCalled();
    expect(mail.sendWithDeadline).not.toHaveBeenCalled();
    expect(appointment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'expired' } }),
    );
    // Back in line with the day's earlier notice, if any (the database test reads the row).
    expect($executeRaw).toHaveBeenCalledOnce();
    expect($executeRaw.mock.calls[0]?.slice(1)).toEqual(['entry', 'hold', null]);
  });

  it('keeps the same deadline in both records, the email and the push after a queue delay', async () => {
    const now = Date.parse('2027-03-28T06:07:00Z');
    const { worker, mail, push, appointment, waitlistEntry } = queuedOffer(now);
    await worker.drain();
    const expiresAt = new Date(now + 30 * 60_000);
    expect(appointment.updateMany.mock.calls[0]?.[0].data.holdExpiresAt).toEqual(expiresAt);
    expect(waitlistEntry.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      notifiedAt: new Date(now),
      offerExpiresAt: expiresAt,
    });
    expect(mail.sendWithDeadline.mock.calls[0]?.[0].text).toContain('przez 30 minut');
    expect(push.notify.mock.calls[0]?.[0].text('pl').body).toContain('30 min');
  });

  it('does not follow a slow push with a nighttime email', async () => {
    const { worker, mail, push } = queuedOffer(Date.parse('2027-03-27T19:59:59Z'));
    push.notify.mockImplementation(() =>
      vi.mocked(Date.now).mockReturnValue(Date.parse('2027-03-27T20:00:00Z')),
    );
    await worker.drain();
    expect(push.notify).toHaveBeenCalledOnce();
    expect(mail.sendWithDeadline).not.toHaveBeenCalled();
  });

  it('never sends an old notification for a replacement hold', async () => {
    const { worker, mail, push, appointment, waitlistEntry } = queuedOffer(
      Date.parse('2027-03-28T06:07:00Z'),
      'replacement',
    );
    await worker.drain();
    expect(push.notify).not.toHaveBeenCalled();
    expect(mail.sendWithDeadline).not.toHaveBeenCalled();
    expect(appointment.updateMany).not.toHaveBeenCalled();
    expect(waitlistEntry.updateMany).not.toHaveBeenCalled();
  });
});
